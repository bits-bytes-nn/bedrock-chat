import json
import time
import os
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import boto3
import jwt
import pytest
import requests
from botocore.exceptions import ClientError
from strands.types.exceptions import (
    ContextWindowOverflowException,
    ModelThrottledException,
)
from moto import mock_aws

sys.path.insert(0, ".")
os.environ.setdefault("WEBSOCKET_SESSION_TABLE_NAME", "test-websocket-session")

from app import auth, websocket
from app.metrics import emit_chat_cost, emit_metric
from app.usecases.chat import ConversationTooLargeError, MessageTooLargeError
from app.websocket import NotificationSender, process_chat_input


class _GoneException(Exception):
    pass


class _ForbiddenException(Exception):
    pass


class FakeGatewayApi:
    def __init__(self, fail_with: Exception | None = None) -> None:
        self.exceptions = SimpleNamespace(
            GoneException=_GoneException,
            ForbiddenException=_ForbiddenException,
        )
        self.sent: list[dict] = []
        self.fail_with = fail_with

    def post_to_connection(self, ConnectionId: str, Data: bytes) -> None:
        if self.fail_with is not None:
            raise self.fail_with
        self.sent.append(json.loads(Data))


def run_sender(sender: NotificationSender, gatewayapi: FakeGatewayApi) -> None:
    sender.finish()
    with patch.object(websocket.boto3, "client", return_value=gatewayapi):
        sender.run()


class TestNotificationSender(unittest.TestCase):
    def setUp(self) -> None:
        self.sender = NotificationSender(
            endpoint_url="https://example.com/dev", connection_id="connection"
        )

    def test_merges_queued_completions_and_keeps_order(self):
        self.sender.on_reasoning("think ")
        self.sender.on_reasoning("more")
        self.sender.on_stream("Hello")
        self.sender.on_stream(", ")
        self.sender.on_stream("world")
        self.sender.notify(json.dumps({"status": "AGENT_THINKING"}).encode())
        self.sender.on_stream("!")

        gatewayapi = FakeGatewayApi()
        run_sender(self.sender, gatewayapi)

        self.assertEqual(
            gatewayapi.sent,
            [
                {"status": "REASONING", "completion": "think more"},
                {"status": "STREAMING", "completion": "Hello, world"},
                {"status": "AGENT_THINKING"},
                {"status": "STREAMING", "completion": "!"},
            ],
        )

    def test_limits_merged_completion_size(self):
        token = "a" * 1024
        token_count = websocket.MAX_MERGED_COMPLETION_CHARS // len(token) + 1
        for _ in range(token_count):
            self.sender.on_stream(token)

        gatewayapi = FakeGatewayApi()
        run_sender(self.sender, gatewayapi)

        completions = [message["completion"] for message in gatewayapi.sent]
        self.assertEqual(len(completions), 2)
        self.assertEqual("".join(completions), token * token_count)

    def test_stops_when_connection_is_gone(self):
        self.sender.on_stream("lost")
        gatewayapi = FakeGatewayApi(fail_with=_GoneException())

        run_sender(self.sender, gatewayapi)

        self.assertEqual(gatewayapi.sent, [])

    def test_error_is_not_sent_after_stream_end(self):
        self.sender.on_stop(
            {
                "message": None,  # type: ignore[typeddict-item]
                "stop_reason": "end_turn",
                "input_token_count": 1,
                "output_token_count": 1,
                "cache_read_input_count": 0,
                "cache_write_input_count": 0,
                "price": 0.0,
            }
        )
        self.sender.on_error("failed after the response", "generation_failed")

        gatewayapi = FakeGatewayApi()
        run_sender(self.sender, gatewayapi)

        self.assertEqual(
            [message["status"] for message in gatewayapi.sent], ["STREAMING_END"]
        )


class TestProcessChatInput(unittest.TestCase):
    def test_pushes_error_to_connection(self):
        sender = NotificationSender(
            endpoint_url="https://example.com/dev", connection_id="connection"
        )
        chat_input = SimpleNamespace(
            conversation_id="conversation",
            bot_id=None,
            message=SimpleNamespace(model="claude-v4.7-opus"),
        )

        with patch.object(websocket, "chat", side_effect=RuntimeError("boom")):
            response = process_chat_input(
                user=None,  # type: ignore[arg-type]
                chat_input=chat_input,  # type: ignore[arg-type]
                notificator=sender,
            )

        gatewayapi = FakeGatewayApi()
        run_sender(sender, gatewayapi)

        self.assertEqual(response["statusCode"], 500)
        self.assertEqual(
            gatewayapi.sent,
            [
                {
                    "status": "ERROR",
                    "reason": "Failed to generate the answer.",
                    "code": "generation_failed",
                }
            ],
        )

    def bedrock_error(self, code: str, message: str) -> dict:
        return self.error_frame(
            ClientError({"Error": {"Code": code, "Message": message}}, "ConverseStream")
        )

    def error_frame(self, error: Exception) -> dict:
        sender = NotificationSender(
            endpoint_url="https://example.com/dev", connection_id="connection"
        )
        chat_input = SimpleNamespace(
            conversation_id="conversation",
            bot_id=None,
            message=SimpleNamespace(model="claude-v4.7-opus"),
        )

        with patch.object(websocket, "chat", side_effect=error):
            process_chat_input(
                user=None,  # type: ignore[arg-type]
                chat_input=chat_input,  # type: ignore[arg-type]
                notificator=sender,
            )

        gatewayapi = FakeGatewayApi()
        run_sender(sender, gatewayapi)
        return gatewayapi.sent[0]

    def test_passes_through_bedrock_model_errors(self):
        frame = self.bedrock_error("ValidationException", "Input is too long")
        self.assertEqual(frame["reason"], "Input is too long")
        self.assertEqual(frame["code"], "model_error")

    def test_counts_validation_errors_for_the_alarm(self):
        # A misconfigured model id is reported as a validation error.
        with self.assertLogs(websocket.logger, "WARNING") as logs:
            self.bedrock_error("ValidationException", "The model id is invalid")
        self.assertEqual([r.levelname for r in logs.records], ["ERROR"])
        self.assertIn("Bedrock request failed", logs.output[0])
        self.assertIn("ValidationException", logs.output[0])

    def test_reports_a_conversation_that_is_too_large(self):
        frame = self.error_frame(ConversationTooLargeError("too large"))
        self.assertEqual(frame["code"], "conversation_too_large")

    def test_reports_a_message_that_is_too_large(self):
        frame = self.error_frame(MessageTooLargeError("too large"))
        self.assertEqual(frame["code"], "message_too_large")

    def test_logs_model_failures_for_the_alarm(self):
        with self.assertLogs(websocket.logger, "WARNING") as logs:
            frame = self.bedrock_error("ModelErrorException", "The model failed")
        self.assertEqual([r.levelname for r in logs.records], ["ERROR"])
        self.assertIn("Bedrock request failed", logs.output[0])
        self.assertEqual(frame["code"], "model_error")

    def test_reports_context_window_overflow(self):
        with self.assertLogs(websocket.logger, "WARNING") as logs:
            frame = self.error_frame(ContextWindowOverflowException("too long"))
        self.assertEqual([r.levelname for r in logs.records], ["WARNING"])
        self.assertEqual(frame["code"], "input_too_long")

    def test_reports_throttling(self):
        frame = self.error_frame(ModelThrottledException("Too many requests"))
        self.assertIn("busy", frame["reason"])
        self.assertEqual(frame["code"], "throttled")

    def test_hides_access_denied_details(self):
        frame = self.bedrock_error(
            "AccessDeniedException",
            "User: arn:aws:sts::123456789012:assumed-role/x is not authorized",
        )
        self.assertNotIn("arn:aws", frame["reason"])
        self.assertEqual(frame["code"], "model_unavailable")


@pytest.fixture
def session_table():
    with mock_aws():
        boto3.client("dynamodb", region_name="us-east-1").create_table(
            TableName=os.environ["WEBSOCKET_SESSION_TABLE_NAME"],
            BillingMode="PAY_PER_REQUEST",
            AttributeDefinitions=[
                {"AttributeName": "ConnectionId", "AttributeType": "S"},
                {"AttributeName": "MessagePartId", "AttributeType": "N"},
            ],
            KeySchema=[
                {"AttributeName": "ConnectionId", "KeyType": "HASH"},
                {"AttributeName": "MessagePartId", "KeyType": "RANGE"},
            ],
        )
        session_table = boto3.resource("dynamodb", region_name="us-east-1").Table(
            os.environ["WEBSOCKET_SESSION_TABLE_NAME"]
        )
        with patch.object(websocket, "table", session_table):
            yield


def frame(body: dict, connection_id: str = "connection") -> dict:
    return {
        "requestContext": {
            "routeKey": "$default",
            "connectionId": connection_id,
            "domainName": "example.com",
            "stage": "dev",
        },
        "body": json.dumps(body),
    }


CHAT_INPUT = {
    "conversationId": "conversation",
    "message": {
        "role": "user",
        "content": [{"contentType": "text", "body": "hello"}],
        "model": "claude-v5.5-haiku",
        "parentMessageId": None,
    },
    "botId": None,
}
TOKEN = {"sub": "user", "cognito:username": "user", "email": "user@example.com"}


@pytest.mark.usefixtures("session_table")
class TestHandler:
    def start(self, sub: str = "user"):
        with patch.object(
            websocket, "verify_token", return_value={**TOKEN, "sub": sub}
        ):
            return websocket.handler(frame({"step": "START", "token": "t"}), None)

    def end(self, sub: str = "user"):
        with (
            patch.object(websocket, "verify_token", return_value={**TOKEN, "sub": sub}),
            patch.object(
                websocket, "_process_with_sender", return_value={"statusCode": 200}
            ) as process,
        ):
            response = websocket.handler(frame({"step": "END", "token": "t"}), None)
        return response, process

    def test_reassembles_parts_in_order(self):
        payload = json.dumps(CHAT_INPUT)
        self.start()
        for index, part in reversed(list(enumerate([payload[:20], payload[20:]]))):
            response = websocket.handler(
                frame({"step": "BODY", "index": index, "part": part}), None
            )
            assert response["statusCode"] == 200

        response, process = self.end()

        assert response["statusCode"] == 200
        chat_input = process.call_args.args[4]
        assert chat_input.message.content[0].body == "hello"

    def stop(self, sub: str = "user"):
        with patch.object(
            websocket, "verify_token", return_value={**TOKEN, "sub": sub}
        ):
            return websocket.handler(frame({"step": "STOP", "token": "t"}), None)

    def test_stop_reaches_the_running_answer_of_the_session(self):
        self.start()
        should_stop = websocket._stop_requested_checker("connection")
        assert should_stop() is False

        assert self.stop()["body"] == "Stop requested."

        assert should_stop() is True
        # Another connection's answer goes on.
        assert websocket._stop_requested_checker("other")() is False

    def test_only_the_user_of_the_session_can_stop_it(self):
        self.start()
        # Not an ERROR frame, which would end the answer on the page.
        assert self.stop(sub="someone-else")["body"] == "Stop failed."
        assert websocket._stop_requested_checker("connection")() is False

    def test_stop_without_a_session_creates_no_item(self):
        assert self.stop()["body"] == "Stop failed."
        assert "Item" not in websocket.table.get_item(
            Key={"ConnectionId": "connection", "MessagePartId": 0}
        )

    def test_the_session_outlives_the_answer(self):
        self.start()
        self.end()
        item = websocket.table.get_item(
            Key={"ConnectionId": "connection", "MessagePartId": 0}
        )["Item"]
        assert int(item["expire"]) - time.time() > 15 * 60

    def test_rejects_parts_without_a_session(self):
        response = websocket.handler(
            frame({"step": "BODY", "index": 0, "part": "x"}), None
        )
        assert response["statusCode"] == 400
        body = json.loads(response["body"])
        assert body["code"] == "invalid_request"
        assert "START" in body["reason"]

    def test_rejects_end_without_a_session(self):
        response, process = self.end()
        assert response["statusCode"] == 400
        assert json.loads(response["body"])["code"] == "invalid_request"
        process.assert_not_called()

    def test_rejects_an_invalid_token(self):
        with patch.object(
            websocket, "verify_token", side_effect=jwt.InvalidTokenError("bad")
        ):
            response = websocket.handler(frame({"step": "START", "token": "t"}), None)
        assert response["statusCode"] == 403
        assert json.loads(response["body"])["code"] == "unauthorized"

    def test_rejects_an_empty_token(self):
        with patch.object(auth, "CLIENT_ID", "client"):
            response = websocket.handler(frame({"step": "START", "token": ""}), None)
        assert response["statusCode"] == 403
        assert json.loads(response["body"])["code"] == "unauthorized"

    def test_a_failed_key_fetch_is_a_server_error(self):
        with patch.object(
            websocket, "verify_token", side_effect=requests.ConnectionError("down")
        ):
            response = websocket.handler(frame({"step": "START", "token": "t"}), None)
        assert response["statusCode"] == 500
        assert json.loads(response["body"])["code"] == "generation_failed"

    def test_unexpected_errors_carry_a_code(self):
        with patch.object(websocket, "_session_user_id", side_effect=RuntimeError):
            response = websocket.handler(
                frame({"step": "BODY", "index": 0, "part": "x"}), None
            )
        assert response["statusCode"] == 500
        assert json.loads(response["body"])["code"] == "generation_failed"

    @pytest.mark.parametrize(
        "body",
        [
            {"step": "BODY", "index": -1, "part": "x"},
            {"step": "BODY", "index": websocket.MAX_MESSAGE_PARTS, "part": "x"},
            {"step": "BODY", "index": "0", "part": "x"},
            {
                "step": "BODY",
                "index": 0,
                "part": "x" * (websocket.MAX_MESSAGE_PART_CHARS + 1),
            },
        ],
    )
    def test_rejects_invalid_parts(self, body):
        self.start()
        response = websocket.handler(frame(body), None)
        assert response["statusCode"] == 400
        assert json.loads(response["body"])["code"] == "invalid_request"

    def test_rejects_end_from_another_user(self):
        self.start(sub="user")
        response, process = self.end(sub="someone-else")

        assert response["statusCode"] == 403
        assert json.loads(response["body"])["code"] == "unauthorized"
        process.assert_not_called()

    def send_parts(self, parts: dict[int, str]) -> None:
        for index, part in parts.items():
            response = websocket.handler(
                frame({"step": "BODY", "index": index, "part": part}), None
            )
            assert response["statusCode"] == 200

    MALFORMED_MESSAGES = [
        pytest.param(
            {0: json.dumps(CHAT_INPUT)[:20], 2: json.dumps(CHAT_INPUT)[40:]},
            id="gap-in-part-indexes",
        ),
        pytest.param({}, id="no-parts"),
        pytest.param({0: "{not json"}, id="invalid-json"),
        pytest.param({0: json.dumps({"message": "hi"})}, id="not-a-chat-input"),
    ]

    @pytest.mark.parametrize("parts", MALFORMED_MESSAGES)
    def test_malformed_message_is_rejected(self, parts):
        self.start()
        self.send_parts(parts)

        response, process = self.end()

        assert response["statusCode"] == 400
        body = json.loads(response["body"])
        assert body["status"] == "ERROR"
        assert body["code"] == "invalid_request"
        process.assert_not_called()


class TestChatCostMetric(unittest.TestCase):
    # app.metrics, used by the chat and published API handlers.
    def test_emits_the_price_in_embedded_metric_format(self):
        import io
        from contextlib import redirect_stdout

        out = io.StringIO()
        with redirect_stdout(out):
            emit_chat_cost(0.25)
        line = json.loads(out.getvalue())
        metric = line["_aws"]["CloudWatchMetrics"][0]
        self.assertEqual(metric["Namespace"], "BedrockChat")
        self.assertEqual(metric["Metrics"][0]["Name"], "ChatCost")
        self.assertEqual(line["ChatCost"], 0.25)

    def test_emits_dimensions(self):
        import io
        from contextlib import redirect_stdout

        out = io.StringIO()
        with redirect_stdout(out):
            emit_metric("FailedAnswers", 1, {"PublishedApiId": "bot"})
        line = json.loads(out.getvalue())
        metric = line["_aws"]["CloudWatchMetrics"][0]
        self.assertEqual(metric["Dimensions"], [["PublishedApiId"]])
        self.assertEqual(metric["Metrics"][0]["Name"], "FailedAnswers")
        self.assertEqual(line["PublishedApiId"], "bot")
        self.assertEqual(line["FailedAnswers"], 1)


if __name__ == "__main__":
    unittest.main()


def test_an_invocation_starts_without_the_last_answers_run_id():
    from app.metrics import current_run_id

    current_run_id.set("last-answer")
    seen: list[str] = []
    with patch.object(
        websocket.logger,
        "info",
        side_effect=lambda *a: seen.append(current_run_id.get()),
    ):
        websocket.handler({"requestContext": {"routeKey": "$connect"}}, None)

    assert seen == [""]

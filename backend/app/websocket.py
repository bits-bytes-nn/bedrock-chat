import json
import logging
import os
from datetime import datetime
from decimal import Decimal as decimal
from queue import Empty, SimpleQueue
from threading import Thread
from typing import Callable, Literal, TypedDict

import boto3
import jwt
from app.metrics import current_run_id
from app.stream import ToolRunResult
from app.auth import verify_token
from app.repositories.conversation import RecordNotFoundError
from app.routes.schemas.conversation import ChatInput
from app.stream import OnStopInput, OnThinking
from app.usecases.chat import ConversationTooLargeError, MessageTooLargeError, chat
from app.user import User
from boto3.dynamodb.conditions import Key
from botocore.config import Config
from botocore.exceptions import ClientError
from strands.types.exceptions import (
    ContextWindowOverflowException,
    ModelThrottledException,
)

WEBSOCKET_SESSION_TABLE_NAME = os.environ["WEBSOCKET_SESSION_TABLE_NAME"]

# Consecutive tokens are merged into one frame while the sender is busy, which keeps
# the number of post_to_connection calls bounded for fast models. JSON escapes
# non-ASCII text, so 8K Korean characters take about 48 KB; post_to_connection accepts
# up to 128 KB and API Gateway splits a message into frames.
MAX_MERGED_COMPLETION_CHARS = 8 * 1024

# Time reserved for Lambda to return after the sender has drained.
SENDER_DRAIN_MARGIN_SECONDS = 5

# Request payloads arrive in parts of up to 8K characters (frontend CHUNK_SIZE), so
# that each frame stays within API Gateway's 32 KB frame quota in UTF-8. The part
# count leaves room for the largest attachments the frontend allows.
MAX_MESSAGE_PART_CHARS = 8 * 1024
MAX_MESSAGE_PARTS = 1600
SESSION_NOT_STARTED = "The session has not started. Send START first."
USER_FACING_MODEL_ERRORS = frozenset(
    {
        "ValidationException",
        "ServiceQuotaExceededException",
        "ModelTimeoutException",
        "ModelNotReadyException",
        "ModelErrorException",
        "ServiceUnavailableException",
        "ResourceNotFoundException",
    }
)

dynamodb_client = boto3.resource("dynamodb")
table = dynamodb_client.Table(WEBSOCKET_SESSION_TABLE_NAME)

logger = logging.getLogger(__name__)


# Lets the frontend show a translated message; `reason` stays for other clients.
type_error_code = Literal[
    "throttled",
    "model_unavailable",
    "model_error",
    "bot_not_found",
    "invalid_request",
    "generation_failed",
    "input_too_long",
    "message_too_large",
    "conversation_too_large",
    "unauthorized",
]


class _NotifyCommand(TypedDict):
    type: Literal["notify"]
    payload: bytes


class _CompletionCommand(TypedDict):
    type: Literal["completion"]
    status: Literal["STREAMING", "REASONING"]
    completion: str


class _FinishCommand(TypedDict):
    type: Literal["finish"]


_Command = _NotifyCommand | _CompletionCommand | _FinishCommand


class NotificationSender:
    def __init__(self, endpoint_url: str, connection_id: str) -> None:
        self.commands = SimpleQueue[_Command]()
        self.endpoint_url = endpoint_url
        self.connection_id = connection_id
        self.stream_ended = False

    def run(self):
        gatewayapi = boto3.client(
            "apigatewaymanagementapi",
            endpoint_url=self.endpoint_url,
            config=Config(
                connect_timeout=5,
                read_timeout=10,
                retries={"mode": "standard", "max_attempts": 5},
            ),
        )

        pending: _Command | None = None
        while True:
            command = pending if pending is not None else self.commands.get()
            pending = None

            if command["type"] == "finish":
                break

            if command["type"] == "completion":
                payload, pending = self._merge_completions(command)
            else:
                payload = command["payload"]

            try:
                gatewayapi.post_to_connection(
                    ConnectionId=self.connection_id,
                    Data=payload,
                )

            except (
                gatewayapi.exceptions.GoneException,
                gatewayapi.exceptions.ForbiddenException,
            ):
                logger.warning(
                    "Connection %s is closed. Stop sending notifications.",
                    self.connection_id,
                )
                break

            except Exception:
                logger.exception(
                    "Failed to send a notification of %d bytes", len(payload)
                )

    def _merge_completions(
        self, first: _CompletionCommand
    ) -> tuple[bytes, _Command | None]:
        """Merge queued completions of the same status into one payload.

        Returns:
            The encoded payload and the first queued command that was not merged.
        """
        completion = first["completion"]
        pending: _Command | None = None
        while len(completion) < MAX_MERGED_COMPLETION_CHARS:
            try:
                command = self.commands.get_nowait()
            except Empty:
                break

            if command["type"] == "completion" and command["status"] == first["status"]:
                completion += command["completion"]
            else:
                pending = command
                break

        payload = json.dumps(
            dict(status=first["status"], completion=completion)
        ).encode("utf-8")
        return payload, pending

    def finish(self):
        self.commands.put({"type": "finish"})

    def notify(self, payload: bytes):
        self.commands.put({"type": "notify", "payload": payload})

    def on_stream(self, token: str):
        self.commands.put(
            {"type": "completion", "status": "STREAMING", "completion": token}
        )

    def on_stop(self, arg: OnStopInput):
        payload = json.dumps(
            dict(
                status="STREAMING_END",
                completion="",
                stop_reason=arg["stop_reason"],
                token_count=dict(
                    input=arg["input_token_count"],
                    output=arg["output_token_count"],
                    cache_read_input=arg["cache_read_input_count"],
                    cache_write_input=arg["cache_write_input_count"],
                ),
                price=arg["price"],
            )
        ).encode("utf-8")

        self.stream_ended = True
        self.notify(payload=payload)

    def on_agent_thinking(self, tool_use: OnThinking):
        payload = json.dumps(
            dict(
                status="AGENT_THINKING",
                log={
                    tool_use["tool_use_id"]: {
                        "name": tool_use["name"],
                        "input": tool_use["input"],
                    },
                },
            )
        ).encode("utf-8")

        self.notify(payload=payload)

    def on_agent_tool_result(self, run_result: ToolRunResult):
        self.notify(
            payload=json.dumps(
                dict(
                    status="AGENT_TOOL_RESULT",
                    result={
                        "toolUseId": run_result["tool_use_id"],
                        "status": run_result["status"],
                    },
                )
            ).encode("utf-8")
        )

        for related_document in run_result["related_documents"]:
            self.notify(
                payload=json.dumps(
                    dict(
                        status="AGENT_RELATED_DOCUMENT",
                        result={
                            "toolUseId": run_result["tool_use_id"],
                            "relatedDocument": related_document.to_schema().model_dump(
                                by_alias=True
                            ),
                        },
                    )
                ).encode("utf-8")
            )

    def on_reasoning(self, token: str):
        self.commands.put(
            {"type": "completion", "status": "REASONING", "completion": token}
        )

    def on_error(self, reason: str, code: type_error_code):
        """Send an error to the client unless the stream has already ended.

        The route response cannot carry errors after the API Gateway integration
        timeout (29 seconds), so errors are also pushed over the connection.
        """
        if self.stream_ended:
            return

        self.notify(
            payload=json.dumps(dict(status="ERROR", reason=reason, code=code)).encode(
                "utf-8"
            )
        )


def process_chat_input(
    user: User,
    chat_input: ChatInput,
    notificator: NotificationSender,
    should_stop: Callable[[], bool] | None = None,
) -> dict:
    """Process chat input and send the message to the client."""
    logger.info(
        "Received chat input: conversation_id=%s, bot_id=%s, model=%s",
        chat_input.conversation_id,
        chat_input.bot_id,
        chat_input.message.model,
    )

    def error_response(status_code: int, reason: str, code: type_error_code) -> dict:
        notificator.on_error(reason, code)
        return {
            "statusCode": status_code,
            "body": json.dumps(dict(status="ERROR", reason=reason, code=code)),
        }

    try:
        chat(
            user=user,
            chat_input=chat_input,
            on_stream=lambda token: notificator.on_stream(
                token=token,
            ),
            on_stop=lambda arg: notificator.on_stop(arg=arg),
            on_thinking=lambda tool_use: notificator.on_agent_thinking(
                tool_use=tool_use,
            ),
            on_tool_result=lambda run_result: notificator.on_agent_tool_result(
                run_result=run_result
            ),
            on_reasoning=lambda token: notificator.on_reasoning(
                token=token,
            ),
            should_stop=should_stop,
        )

        return {"statusCode": 200, "body": "Message sent."}

    except RecordNotFoundError:
        if chat_input.bot_id:
            return error_response(
                404, f"bot {chat_input.bot_id} not found.", "bot_not_found"
            )
        else:
            return error_response(400, "Invalid request.", "invalid_request")

    except MessageTooLargeError as e:
        logger.warning("Rejected chat input: %s", e)
        return error_response(400, str(e), "message_too_large")

    except ConversationTooLargeError as e:
        logger.warning("Rejected chat input: %s", e)
        return error_response(400, str(e), "conversation_too_large")

    except (PermissionError, ValueError) as e:
        logger.exception("Rejected chat input")
        return error_response(400, str(e), "invalid_request")

    except ModelThrottledException:
        logger.exception("Bedrock throttled the request")
        return error_response(
            502, "The model is busy. Please try again shortly.", "throttled"
        )

    except ContextWindowOverflowException:
        logger.warning("Bedrock rejected the request: the input is too long")
        return error_response(
            400, "The conversation is too long for the model.", "input_too_long"
        )

    except ClientError as e:
        code = e.response["Error"]["Code"]
        is_model_call = e.operation_name in ("Converse", "ConverseStream")
        # Validation errors are counted too: a misconfigured model id causes them.
        # The traceback names the error code.
        logger.exception("Bedrock request failed")
        if is_model_call:
            # These messages describe the request or the model, not the account.
            if code in USER_FACING_MODEL_ERRORS:
                return error_response(
                    502, e.response["Error"]["Message"], "model_error"
                )
            if code == "AccessDeniedException":
                # IAM denials name the role, so keep them out of the response.
                return error_response(
                    502, "The model is not available.", "model_unavailable"
                )
        return error_response(
            500, "Failed to generate the answer.", "generation_failed"
        )

    except Exception:
        # Unexpected errors may contain resource names and account details.
        logger.exception("Failed to run stream handler")
        return error_response(
            500, "Failed to generate the answer.", "generation_failed"
        )


def handler(event, context):
    # A warm Lambda keeps the last answer's run id; this invocation has its own.
    current_run_id.set("")
    route_key = event["requestContext"]["routeKey"]
    logger.info(
        "Received event: route_key=%s, connection_id=%s",
        route_key,
        event["requestContext"].get("connectionId"),
    )

    if route_key == "$connect":
        return {"statusCode": 200, "body": "Connected."}
    elif route_key == "$disconnect":
        return {"statusCode": 200, "body": "Disconnected."}

    connection_id = event["requestContext"]["connectionId"]

    now = datetime.now()
    expire = int(now.timestamp()) + 60 * 2  # 2 minute from now
    body = json.loads(event["body"])
    step = body.get("step")
    token = body.get("token")

    try:
        # API Gateway (websocket) has hard limit of 32KB per message, so if the message is larger than that,
        # need to concatenate chunks and send as a single full message.
        # To do that, we store the chunks in DynamoDB and process the message once it is complete.
        # The life cycle of the message is as follows:
        # 1. Client sends `START` message to the WebSocket API.
        # 2. This handler receives the `Session started` message.
        # 3. Client sends message parts to the WebSocket API.
        # 4. This handler receives the message parts and appends them to the item in DynamoDB with index.
        # 5. Client sends `END` message to the WebSocket API.
        # 6. This handler receives the `END` message, concatenates the parts and sends the message to Bedrock.
        if step == "START":
            try:
                # Verify JWT token
                decoded = verify_token(token)
            except jwt.PyJWTError:
                # Other errors, such as a failed key fetch, are server errors.
                logger.exception("Invalid token")
                return _error(403, "Invalid token.", "unauthorized")

            user_id = decoded["sub"]

            # Store user id
            response = table.put_item(
                Item={
                    "ConnectionId": connection_id,
                    # Store as zero
                    "MessagePartId": decimal(0),
                    "UserId": user_id,
                    "expire": expire,
                }
            )
            return {"statusCode": 200, "body": "Session started."}
        elif step == "STOP":
            # Ends the answer of this session early; it keeps what was written. A
            # failure is not an ERROR frame, which would end the streamed answer.
            try:
                user_id = verify_token(token)["sub"]
                table.update_item(
                    Key={"ConnectionId": connection_id, "MessagePartId": decimal(0)},
                    UpdateExpression="SET StopRequested = :stop",
                    ConditionExpression="UserId = :user",
                    ExpressionAttributeValues={":stop": True, ":user": user_id},
                )
            except Exception:
                logger.warning("Stop request rejected", exc_info=True)
                return {"statusCode": 200, "body": "Stop failed."}
            return {"statusCode": 200, "body": "Stop requested."}
        elif step == "END":
            try:
                decoded = verify_token(token)
            except jwt.PyJWTError:
                logger.exception("Invalid token")
                return _error(403, "Invalid token.", "unauthorized")
            user = User.from_decoded_token(decoded)

            # The request must come from the user who started the session.
            session_user_id = _session_user_id(connection_id)
            if session_user_id is None:
                return _error(400, SESSION_NOT_STARTED, "invalid_request")
            if session_user_id != user.id:
                return _error(
                    403, "The session belongs to another user.", "unauthorized"
                )

            # STOP reads the session while the answer is written, which can take
            # longer than the minutes that the parts need.
            table.update_item(
                Key={"ConnectionId": connection_id, "MessagePartId": decimal(0)},
                UpdateExpression="SET expire = :expire",
                ExpressionAttributeValues={
                    ":expire": int(now.timestamp()) + ANSWER_SESSION_SECONDS
                },
            )

            # Concatenate the message parts
            message_parts = []
            last_evaluated_key = None

            while True:
                response = table.query(
                    KeyConditionExpression=Key("ConnectionId").eq(connection_id)
                    # Zero is reserved for user id, so start from 1
                    & Key("MessagePartId").gte(1),
                    # END follows the last part immediately, so read the latest writes.
                    ConsistentRead=True,
                    **(
                        {"ExclusiveStartKey": last_evaluated_key}
                        if last_evaluated_key
                        else {}
                    ),
                )

                message_parts.extend(response["Items"])

                if "LastEvaluatedKey" in response:
                    last_evaluated_key = response["LastEvaluatedKey"]
                else:
                    break

            logger.info("Number of message chunks: %d", len(message_parts))
            message_parts.sort(key=lambda x: x["MessagePartId"])
            part_ids = [int(item["MessagePartId"]) for item in message_parts]
            if part_ids != list(range(1, len(part_ids) + 1)):
                return _error(400, "Message parts are missing.", "invalid_request")
            full_message = "".join(item["MessagePart"] for item in message_parts)

            # JSON and pydantic validation errors are both ValueErrors.
            try:
                chat_input = ChatInput(**json.loads(full_message))
            except (ValueError, TypeError):
                return _error(400, "Invalid message.", "invalid_request")
            return _process_with_sender(event, context, connection_id, user, chat_input)

        else:
            # Parts are accepted only within a started session and within limits,
            # because they are stored before the token is checked at END.
            index = body.get("index")
            message_part = body.get("part")
            if (
                not isinstance(index, int)
                or not 0 <= index < MAX_MESSAGE_PARTS
                or not isinstance(message_part, str)
                or len(message_part) > MAX_MESSAGE_PART_CHARS
            ):
                return _error(400, "Invalid message part.", "invalid_request")
            if _session_user_id(connection_id) is None:
                return _error(400, SESSION_NOT_STARTED, "invalid_request")

            # Zero is reserved for user id, so start from 1
            part_index = index + 1

            # Store the message part with its index
            table.put_item(
                Item={
                    "ConnectionId": connection_id,
                    "MessagePartId": decimal(part_index),
                    "MessagePart": message_part,
                    "expire": expire,
                }
            )
            return {"statusCode": 200, "body": "Message part received."}

    except Exception:
        # Unexpected errors may contain resource names and account details.
        logger.exception("Operation failed")
        return _error(500, "Failed to process the request.", "generation_failed")


def _error(status_code: int, reason: str, code: type_error_code) -> dict:
    return {
        "statusCode": status_code,
        "body": json.dumps(dict(status="ERROR", reason=reason, code=code)),
    }


# Longer than the handler's timeout, so that STOP finds the session of an answer.
ANSWER_SESSION_SECONDS = 16 * 60


def _stop_requested_checker(connection_id: str) -> Callable[[], bool]:
    """Whether the user sent STOP on this connection. The answer runs in another
    invocation than STOP, so the request is read from the session item; the chat
    asks about once a second. A closed connection does not stop it: a reload shows
    the answer once it is stored."""
    failed = False

    def should_stop() -> bool:
        nonlocal failed
        try:
            item = table.get_item(
                Key={"ConnectionId": connection_id, "MessagePartId": decimal(0)},
                ConsistentRead=True,
                ProjectionExpression="StopRequested",
            ).get("Item")
        except Exception:
            # The answer goes on; the next check may succeed. Logged once.
            if not failed:
                logger.exception("Reading the stop request failed")
            failed = True
            return False
        return bool(item and item.get("StopRequested"))

    return should_stop


def _session_user_id(connection_id: str) -> str | None:
    """Return the user who sent START on this connection, if any."""
    # Parts can arrive right after START, so read the latest write.
    item = table.get_item(
        Key={"ConnectionId": connection_id, "MessagePartId": decimal(0)},
        ConsistentRead=True,
    ).get("Item")
    return item.get("UserId") if item else None


def _process_with_sender(
    event, context, connection_id: str, user: User, chat_input: ChatInput
):
    """Run the chat with a background sender that streams to the connection."""
    request_context = event["requestContext"]
    notificator = NotificationSender(
        endpoint_url=f"https://{request_context['domainName']}/{request_context['stage']}",
        connection_id=connection_id,
    )
    notification_thread = Thread(target=notificator.run, daemon=True)
    notification_thread.start()
    try:
        return process_chat_input(
            user=user,
            chat_input=chat_input,
            notificator=notificator,
            should_stop=_stop_requested_checker(connection_id),
        )
    finally:
        notificator.finish()
        # Wait until every queued notification is delivered. Returning earlier freezes
        # the sender thread and drops the tail of the response, including STREAMING_END.
        drain_timeout = (
            context.get_remaining_time_in_millis() / 1000 - SENDER_DRAIN_MARGIN_SECONDS
        )
        notification_thread.join(timeout=max(drain_timeout, 0))
        if notification_thread.is_alive():
            logger.error("Notification sender did not drain before the deadline")

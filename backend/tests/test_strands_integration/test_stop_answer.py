"""Stopping an answer keeps the text that was streamed."""

import asyncio
import json
import threading
from unittest.mock import MagicMock, patch

import pytest
from botocore.exceptions import EventStreamError

from app.strands_integration import chat_strands
from strands import Agent
from strands.agent import NullConversationManager
from strands.models.model import Model


class StreamingModel(Model):
    """Streams the words one by one."""

    def __init__(self, words: list[str], first_delay: float = 0.0):
        self.words = words
        self.first_delay = first_delay

    def update_config(self, **model_config):
        pass

    def get_config(self):
        return {}

    def structured_output(self, *args, **kwargs):
        raise NotImplementedError

    async def stream(self, messages, tool_specs=None, system_prompt=None, **kwargs):
        yield {"messageStart": {"role": "assistant"}}
        # Time to the first token.
        await asyncio.sleep(self.first_delay)
        yield {"contentBlockStart": {"start": {}}}
        for word in self.words:
            # Slow enough for the stop watcher to look in between.
            await asyncio.sleep(0.02)
            yield {"contentBlockDelta": {"delta": {"text": word}}}
        yield {"contentBlockStop": {}}
        yield {"messageStop": {"stopReason": "end_turn"}}
        yield {
            "metadata": {
                "usage": {"inputTokens": 5, "outputTokens": 9, "totalTokens": 14},
                "metrics": {"latencyMs": 1},
            }
        }


def answer(
    words: list[str],
    should_stop=None,
    first_delay: float = 0.0,
    model: str = "claude-v5.5-haiku",
    reasoned: list[str] | None = None,
):
    agent = Agent(
        model=StreamingModel(words, first_delay),
        callback_handler=None,
        conversation_manager=NullConversationManager(),
    )
    chat_input = MagicMock()
    chat_input.message.model = model
    streamed: list[str] = []
    with (
        patch.object(chat_strands, "STOP_CHECK_INTERVAL_SECONDS", 0.01),
        patch.object(chat_strands, "create_strands_agent", return_value=agent),
        patch.object(
            chat_strands,
            "simple_message_models_to_strands_messages",
            return_value=[{"role": "user", "content": [{"text": "write"}]}],
        ),
    ):
        return (
            chat_strands.converse_with_strands(
                bot=None,
                chat_input=chat_input,
                instructions=[],
                generation_params=None,
                guardrail=None,
                display_citation=False,
                messages=[],
                search_results=[],
                on_stream=streamed.append,
                on_reasoning=reasoned.append if reasoned is not None else None,
                should_stop=should_stop,
            ),
            streamed,
        )


def test_a_stopped_answer_keeps_the_streamed_text():
    words = [f"w{i} " for i in range(40)]
    asked = threading.Event()
    # The user asks to stop while the words stream.
    threading.Timer(0.15, asked.set).start()

    result, streamed = answer(words, asked.is_set)

    assert result["stop_reason"] == "cancelled"
    body = result["message"].content[0].body
    # The stored answer is the text that the user saw.
    assert body == "".join(streamed) and body.startswith("w0 ")
    assert 0 < len(streamed) < len(words)


def test_an_answer_stopped_before_any_text_says_so():
    result, streamed = answer(["late"], lambda: True, first_delay=0.5)

    assert result["stop_reason"] == "cancelled"
    assert streamed == []
    assert result["message"].content[0].body == chat_strands.STOPPED_BEFORE_TEXT


def test_an_answer_without_a_stop_request_is_whole():
    result, _ = answer(["One ", "two"], lambda: False)

    assert result["stop_reason"] == "end_turn"
    assert result["message"].content[0].body == "One two"


def test_the_bedrock_stream_sees_the_stop_signal():
    # Strands clears its own cancel signal when a stopped answer ends, so a stream
    # that only had that one was read and billed to the end.
    import threading

    from app.strands_integration.agent.factory import StoppableBedrockModel
    from strands.models import BedrockModel

    seen: list = []

    async def fake_stream(self, *args, cancel_signal=None, **kwargs):
        seen.append(cancel_signal)
        yield {"messageStart": {"role": "assistant"}}

    model = StoppableBedrockModel.__new__(StoppableBedrockModel)
    model.stop_signal = threading.Event()
    agents_own = threading.Event()
    with patch.object(BedrockModel, "stream", fake_stream):

        async def consume():
            async for _ in model.stream([], cancel_signal=agents_own):
                pass

        asyncio.run(consume())

    assert seen == [model.stop_signal]


def test_tagged_reasoning_streams_and_stores_as_reasoning():
    reasoned: list[str] = []
    result, streamed = answer(
        ["<thin", "king>No tool", " needed.</thi", "nking>\n\n", "51"],
        model="amazon-nova-pro",
        reasoned=reasoned,
    )

    assert "".join(reasoned) == "No tool needed."
    assert "".join(streamed).strip() == "51"
    assert [c.content_type for c in result["message"].content] == ["reasoning", "text"]
    assert result["message"].content[-1].body == "51"


def test_tagged_reasoning_streams_the_held_end_of_the_answer():
    result, streamed = answer(["Use x <"], model="amazon-nova-pro", reasoned=[])

    assert "".join(streamed) == "Use x <"
    assert result["message"].content[-1].body == "Use x <"


def test_unclosed_tagged_reasoning_keeps_the_answer_text():
    reasoned: list[str] = []
    result, streamed = answer(
        ["<thinking>cut off"], model="amazon-nova-pro", reasoned=reasoned
    )

    assert "".join(reasoned) == "cut off"
    assert result["message"].content[-1].body == "<thinking>cut off"


def test_an_answer_records_its_usage_once(capsys):
    from app import metrics

    with patch.object(metrics, "emit_chat_cost") as emit:
        answer(["Hello", " world"])

    emit.assert_called_once()
    events = [
        json.loads(line)
        for line in capsys.readouterr().out.splitlines()
        if line.startswith('{"event":"usage"')
    ]
    assert len(events) == 1
    assert events[0]["component"] == "answer"
    assert events[0]["model"] == "anthropic.claude-haiku-5-5"
    assert (events[0]["input"], events[0]["output"]) == (5, 9)
    assert isinstance(events[0]["usd_micros"], int)


def _stream_error(code: str):
    return EventStreamError({"Error": {"Code": code, "Message": "x"}}, "ConverseStream")


def _run_stream(attempts):
    """Run StoppableBedrockModel.stream over fake Bedrock streams, one per attempt."""
    import threading

    from app.strands_integration.agent import factory
    from strands.models import BedrockModel

    calls = iter(attempts)

    async def fake_stream(self, *args, cancel_signal=None, **kwargs):
        for item in next(calls):
            if isinstance(item, Exception):
                raise item
            yield item

    model = factory.StoppableBedrockModel.__new__(factory.StoppableBedrockModel)
    model.stop_signal = threading.Event()
    events: list = []
    with (
        patch.object(BedrockModel, "stream", fake_stream),
        patch.object(factory, "STREAM_RETRY_DELAY_SECONDS", 0),
    ):

        async def consume():
            async for event in model.stream([]):
                events.append(event)

        asyncio.run(consume())
    return events


START = {"messageStart": {"role": "assistant"}}
DELTA = {"contentBlockDelta": {"delta": {"text": "61"}}}


def test_a_server_error_before_any_content_is_retried_once_seen():
    events = _run_stream(
        [[START, _stream_error("internalServerException")], [START, DELTA]]
    )

    # The retry's events only: nothing of the failed attempt reached the user.
    assert events == [START, DELTA]


def test_an_error_after_content_is_not_retried():
    with pytest.raises(EventStreamError, match="internalServerException"):
        _run_stream([[START, DELTA, _stream_error("internalServerException")]])


def test_other_errors_and_exhausted_retries_pass_through():
    with pytest.raises(EventStreamError, match="ValidationException"):
        _run_stream([[_stream_error("ValidationException")]])
    with pytest.raises(EventStreamError, match="internalServerException"):
        _run_stream([[_stream_error("internalServerException")]] * 3)


def test_a_stop_during_the_wait_sends_no_new_request():
    from app.strands_integration.agent import factory
    from strands.models import BedrockModel

    requests = []

    async def fake_stream(self, *args, cancel_signal=None, **kwargs):
        requests.append(1)
        raise _stream_error("internalServerException")
        yield  # pragma: no cover

    model = factory.StoppableBedrockModel.__new__(factory.StoppableBedrockModel)
    model.stop_signal = threading.Event()

    async def stop_and_sleep(_delay):
        model.stop_signal.set()

    with (
        patch.object(BedrockModel, "stream", fake_stream),
        patch.object(factory.asyncio, "sleep", stop_and_sleep),
    ):

        async def consume():
            return [event async for event in model.stream([])]

        assert asyncio.run(consume()) == []
    assert requests == [1]


def test_strands_passes_a_stream_server_error_through_to_the_retry():
    """Through the real Strands stream: the client's event stream fails once."""
    from app.strands_integration.agent import factory

    attempts = []

    def converse_stream(**request):
        attempts.append(1)

        def events():
            yield {"messageStart": {"role": "assistant"}}
            if len(attempts) == 1:
                raise _stream_error("internalServerException")
            yield {
                "contentBlockDelta": {"delta": {"text": "61"}, "contentBlockIndex": 0}
            }
            yield {"contentBlockStop": {"contentBlockIndex": 0}}
            yield {"messageStop": {"stopReason": "end_turn"}}

        return {"stream": events()}

    model = factory.StoppableBedrockModel(
        model_id="test-model", region_name="us-east-1"
    )
    model.stop_signal = threading.Event()
    with (
        patch.object(model.client, "converse_stream", side_effect=converse_stream),
        patch.object(factory, "STREAM_RETRY_DELAY_SECONDS", 0),
    ):

        async def consume():
            return [
                event
                async for event in model.stream(
                    [{"role": "user", "content": [{"text": "x"}]}]
                )
            ]

        events = asyncio.run(consume())
    assert len(attempts) == 2
    assert any("contentBlockDelta" in e for e in events)

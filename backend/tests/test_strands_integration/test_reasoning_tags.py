import pytest
from app.strands_integration.reasoning_tags import (
    ReasoningTagSplitter,
    has_answer_text,
    split_reasoning_tags,
)

TEXT = "<thinking> I can answer directly. </thinking>\n\n51 < 52"


def stream(chunks: list[str]) -> list[tuple[bool, str]]:
    splitter = ReasoningTagSplitter("thinking")
    parts = [part for chunk in chunks for part in splitter.feed(chunk)]
    parts += splitter.flush()
    merged: list[tuple[bool, str]] = []
    for is_reasoning, text in parts:
        if merged and merged[-1][0] == is_reasoning:
            merged[-1] = (is_reasoning, merged[-1][1] + text)
        else:
            merged.append((is_reasoning, text))
    return merged


@pytest.mark.parametrize("size", [1, 2, 3, 7, len(TEXT)])
def test_splits_reasoning_whatever_the_chunks(size: int):
    chunks = [TEXT[i : i + size] for i in range(0, len(TEXT), size)]

    assert stream(chunks) == [
        (True, " I can answer directly. "),
        (False, "\n\n51 < 52"),
    ]


def test_text_without_tags_is_the_answer():
    assert stream(["a <b> c", " <thin", "k"]) == [(False, "a <b> c <think")]


def test_stored_message_gets_a_reasoning_block():
    message = split_reasoning_tags(
        {"role": "assistant", "content": [{"text": TEXT}, {"toolUse": {}}]},  # type: ignore[typeddict-item]
        "thinking",
    )

    assert message["content"] == [
        {"reasoningContent": {"reasoningText": {"text": "I can answer directly."}}},
        {"text": "51 < 52"},
        {"toolUse": {}},
    ]


@pytest.mark.parametrize("text", ["<thinking>x</thinking>", "<thinking>cut off"])
def test_reasoning_alone_stays_the_text(text: str):
    # Nova's reasoning is not sent back, and an answer must keep a text block.
    message = split_reasoning_tags(
        {"role": "assistant", "content": [{"text": text}]}, "thinking"
    )

    assert message["content"] == [{"text": text}]


def test_reasoning_before_a_tool_call_is_reasoning_only():
    # The tool call is the content; tags in the stored thought would show.
    message = split_reasoning_tags(
        {
            "role": "assistant",
            "content": [{"text": "<thinking>Search.</thinking>\n"}, {"toolUse": {}}],  # type: ignore[typeddict-item]
        },
        "thinking",
    )

    assert message["content"] == [
        {"reasoningContent": {"reasoningText": {"text": "Search."}}},
        {"toolUse": {}},
    ]


@pytest.mark.parametrize("size", [1, 4, 100])
def test_a_tag_after_answer_text_is_answer_text(size: int):
    text = "Use <thinking> tags like this </thinking> for that."
    chunks = [text[i : i + size] for i in range(0, len(text), size)]

    assert stream(chunks) == [(False, text)]


def test_has_answer_text():
    assert not has_answer_text("<thinking>cut off", "thinking")
    assert has_answer_text("<thinking>x</thinking> 51", "thinking")
    assert has_answer_text("51", None)


@pytest.mark.parametrize(
    "text", ["<thi <thinking>x</thinking> y", "<\n<thinking>x</thinking>"]
)
def test_text_that_only_looks_like_a_tag_start_is_answer_text(text: str):
    assert stream([text]) == [(False, text)]

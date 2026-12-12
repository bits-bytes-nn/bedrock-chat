import pytest
from app.strands_integration.reasoning_tags import (
    ReasoningTagSplitter,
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


def test_reasoning_alone_keeps_no_empty_text():
    message = split_reasoning_tags(
        {"role": "assistant", "content": [{"text": "<thinking>x</thinking>"}]},
        "thinking",
    )

    assert message["content"] == [
        {"reasoningContent": {"reasoningText": {"text": "x"}}}
    ]

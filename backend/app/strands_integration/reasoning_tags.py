"""Reasoning that a model writes into its text between tags, such as Nova's
<thinking>...</thinking> before a tool call, split from the answer."""

from strands.types.content import ContentBlock, Message


class ReasoningTagSplitter:
    """Splits streamed text into reasoning and answer parts, chunk by chunk.

    A chunk can end inside a tag, so the end of the text that could start the
    next tag is held back until the following chunk shows what it is.
    """

    def __init__(self, tag: str):
        self._open = f"<{tag}>"
        self._close = f"</{tag}>"
        self._pending = ""
        self._inside = False

    def feed(self, chunk: str) -> list[tuple[bool, str]]:
        """Return the parts of the text that are certain, as (is_reasoning, text)."""
        self._pending += chunk
        parts: list[tuple[bool, str]] = []
        while True:
            marker = self._close if self._inside else self._open
            index = self._pending.find(marker)
            if index < 0:
                break
            if index:
                parts.append((self._inside, self._pending[:index]))
            self._pending = self._pending[index + len(marker) :]
            self._inside = not self._inside
        held = _partial_marker_length(self._pending, marker)
        certain = self._pending[: len(self._pending) - held]
        if certain:
            parts.append((self._inside, certain))
        self._pending = self._pending[len(certain) :]
        return parts

    def flush(self) -> list[tuple[bool, str]]:
        """Return the text that was held back, at the end of the stream."""
        parts = [(self._inside, self._pending)] if self._pending else []
        self._pending = ""
        return parts


def _partial_marker_length(text: str, marker: str) -> int:
    """The length of the longest end of the text that starts the marker."""
    for length in range(min(len(text), len(marker) - 1), 0, -1):
        if marker.startswith(text[-length:]):
            return length
    return 0


def split_reasoning_tags(message: Message, tag: str) -> Message:
    """Move the tagged reasoning of the text blocks into reasoning blocks."""
    content: list[ContentBlock] = []
    for block in message["content"]:
        if "text" not in block:
            content.append(block)
            continue
        splitter = ReasoningTagSplitter(tag)
        parts = splitter.feed(block["text"]) + splitter.flush()
        reasoning = "".join(text for is_reasoning, text in parts if is_reasoning)
        answer = "".join(text for is_reasoning, text in parts if not is_reasoning)
        if not answer.strip():
            # Reasoning alone, for example cut off by the token limit: kept as
            # the text, since the reasoning is not sent back and an answer
            # without text would break the next turn.
            content.append(block)
            continue
        if reasoning.strip():
            content.append(
                {"reasoningContent": {"reasoningText": {"text": reasoning.strip()}}}
            )
        content.append({"text": answer.lstrip() if reasoning else answer})
    return {**message, "content": content}

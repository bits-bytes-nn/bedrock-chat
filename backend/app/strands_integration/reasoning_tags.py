"""Reasoning that a model writes into its text between tags, such as Nova's
<thinking>...</thinking> before its answer or a tool call, split from the answer.

Only a tag before any answer text counts: a tag in the middle of an answer, for
example when the answer explains the tags, is answer text.
"""

from strands.types.content import ContentBlock, Message


class ReasoningTagSplitter:
    """Splits streamed text into reasoning and answer parts, chunk by chunk.

    A chunk can end inside a tag, so the end of the text that could start the
    next tag is held back until the following chunk shows what it is.
    """

    def __init__(self, tag: str):
        self._open = f"<{tag}>"
        self._close = f"</{tag}>"
        self.reset()

    def reset(self) -> None:
        """Start over, for the text of the next model call."""
        self._pending = ""
        self._inside = False
        self._answered = False

    def feed(self, chunk: str) -> list[tuple[bool, str]]:
        """Return the parts of the text that are certain, as (is_reasoning, text)."""
        self._pending += chunk
        parts: list[tuple[bool, str]] = []
        while not self._answered:
            marker = self._close if self._inside else self._open
            index = self._pending.find(marker)
            if not self._inside:
                # Answer text before an opening tag means no tag can follow.
                # Leading whitespace may come before a tag; anything else ends it.
                before = (
                    self._pending if index < 0 else self._pending[:index]
                ).lstrip()
                if before and not (index < 0 and marker.startswith(before)):
                    self._answered = True
                    break
            if index < 0:
                held = _partial_marker_length(self._pending, marker)
                certain = self._pending[: len(self._pending) - held]
                if certain:
                    parts.append((self._inside, certain))
                self._pending = self._pending[len(certain) :]
                return parts
            if index:
                parts.append((self._inside, self._pending[:index]))
            self._pending = self._pending[index + len(marker) :]
            self._inside = not self._inside
        if self._pending:
            parts.append((False, self._pending))
            self._pending = ""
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


def _split(text: str, tag: str) -> tuple[str, str]:
    """The reasoning and the answer of a text."""
    splitter = ReasoningTagSplitter(tag)
    parts = splitter.feed(text) + splitter.flush()
    reasoning = "\n".join(part for is_reasoning, part in parts if is_reasoning)
    answer = "".join(part for is_reasoning, part in parts if not is_reasoning)
    return reasoning.strip(), answer


def has_answer_text(text: str, tag: str | None) -> bool:
    """Whether the text has answer text besides its tagged reasoning."""
    return bool((_split(text, tag)[1] if tag else text).strip())


def split_reasoning_tags(message: Message, tag: str) -> Message:
    """Move the tagged reasoning of the text blocks into reasoning blocks.

    A final answer of reasoning alone, for example cut off by the token limit,
    keeps its text: the reasoning is not sent back, and an answer without text
    would break the next turn. Before a tool call, the call is the content.
    """
    alone = len(message["content"]) == 1
    content: list[ContentBlock] = []
    for block in message["content"]:
        if "text" not in block:
            content.append(block)
            continue
        reasoning, answer = _split(block["text"], tag)
        if not answer.strip() and alone:
            content.append(block)
            continue
        if reasoning:
            content.append({"reasoningContent": {"reasoningText": {"text": reasoning}}})
        if answer.strip():
            content.append({"text": answer.lstrip() if reasoning else answer})
    return {**message, "content": content}

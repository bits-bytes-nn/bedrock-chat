from __future__ import annotations

import hashlib
import logging
import re
from pathlib import Path
from typing import Annotated, Any, Literal, Self, TypeGuard
from urllib.parse import urlparse, unquote

from app.repositories.models.common import Base64EncodedBytes
from app.routes.schemas.conversation import (
    AttachmentContent,
    Content,
    DocumentToolResult,
    ImageContent,
    ImageToolResult,
    JsonToolResult,
    MessageInput,
    ReasoningContent,
    RelatedDocument,
    SimpleMessage,
    TextContent,
    TextToolResult,
    ToolResult,
    ToolResultContent,
    ToolResultContentBody,
    ToolUseContent,
    ToolUseContentBody,
)
from app.model_registry import type_model_name
from app.utils import generate_presigned_url
from mypy_boto3_bedrock_runtime.literals import DocumentFormatType, ImageFormatType
from pydantic import (
    BaseModel,
    Discriminator,
    Field,
    JsonValue,
    PrivateAttr,
    field_validator,
    model_validator,
)

logger = logging.getLogger(__name__)


class TextContentModel(BaseModel):
    content_type: Literal["text"]
    body: str = Field(
        ...,
        description="Text string.",
    )

    @classmethod
    def from_text_content(cls, content: TextContent) -> Self:
        return cls(
            content_type="text",
            body=content.body,
        )

    def to_content(self) -> Content:
        return TextContent(
            content_type="text",
            body=self.body,
        )


def _is_converse_supported_image_format(format: str) -> TypeGuard[ImageFormatType]:
    return format in {"gif", "jpeg", "png", "webp"}


class ImageContentModel(BaseModel):
    content_type: Literal["image"]
    media_type: str
    body: Base64EncodedBytes = Field(
        ...,
        description="Image bytes.",
    )

    @classmethod
    def from_image_content(cls, content: ImageContent) -> Self:
        return cls(
            content_type="image",
            media_type=content.media_type,
            body=content.body,
        )

    def to_content(self) -> Content:
        return ImageContent(
            content_type="image",
            media_type=self.media_type,
            body=self.body,
        )

    @property
    def format(self) -> ImageFormatType | None:
        # e.g. "image/png" -> "png"
        format = self.media_type.split("/")[1] if self.media_type else "unknown"
        return format if _is_converse_supported_image_format(format) else None


def _is_converse_supported_document_format(ext: str) -> TypeGuard[DocumentFormatType]:
    supported_formats = {
        "pdf",
        "csv",
        "doc",
        "docx",
        "xls",
        "xlsx",
        "html",
        "txt",
        "md",
    }
    return ext in supported_formats


def _convert_to_valid_file_name(file_name: str) -> str:
    # Note: The document file name can only contain alphanumeric characters,
    # whitespace characters, hyphens, parentheses, and square brackets.
    # The name can't contain more than one consecutive whitespace character.
    file_name = re.sub(r"[^a-zA-Z0-9\s\-\(\)\[\]]", "", file_name)
    file_name = re.sub(r"\s+", " ", file_name)
    file_name = file_name.strip()

    return file_name


class AttachmentContentModel(BaseModel):
    content_type: Literal["attachment"]
    body: Base64EncodedBytes = Field(
        ...,
        description="Attachment file bytes.",
    )
    file_name: str

    @classmethod
    def from_attachment_content(cls, content: AttachmentContent) -> Self:
        return cls(
            content_type="attachment",
            body=content.body,
            file_name=content.file_name,
        )

    def to_content(self) -> Content:
        return AttachmentContent(
            content_type="attachment",
            body=self.body,
            file_name=self.file_name,
        )

    @property
    def format_and_name(self) -> tuple[DocumentFormatType | None, str]:
        # Use decoded filename for format detection
        try:
            path = Path(unquote(self.file_name))

        except:
            path = Path(self.file_name)

        # e.g. "document.txt" -> "txt"
        format = path.suffix[1:]

        # e.g. "document.txt" -> "document"
        name = _convert_to_valid_file_name(path.stem)
        if name != path.stem:
            # Converse rejects empty and duplicate names, so names that lost
            # characters (e.g. Korean names) get a suffix from the original name.
            digest = hashlib.sha256(path.stem.encode()).hexdigest()[:8]
            name = f"{name} {digest}".strip()

        return (
            format if _is_converse_supported_document_format(format) else None,
            name,
        )


class FeedbackModel(BaseModel):
    thumbs_up: bool
    category: str
    comment: str


class ChunkModel(BaseModel):
    content: str
    content_type: str = Field(default="s3")
    source: str
    rank: int


class ToolUseContentModelBody(BaseModel):
    tool_use_id: str
    name: str
    input: dict[str, JsonValue]

    @classmethod
    def from_tool_use_content_body(cls, body: ToolUseContentBody) -> Self:
        return cls(
            tool_use_id=body.tool_use_id,
            name=body.name,
            input=body.input,
        )

    def to_tool_use_content_body(self) -> ToolUseContentBody:
        return ToolUseContentBody(
            tool_use_id=self.tool_use_id,
            name=self.name,
            input=self.input,
        )


class ToolUseContentModel(BaseModel):
    content_type: Literal["toolUse"] = Field(..., description="Content type.")
    body: ToolUseContentModelBody

    @classmethod
    def from_tool_use_content(cls, content: ToolUseContent) -> Self:
        return cls(
            content_type="toolUse",
            body=ToolUseContentModelBody.from_tool_use_content_body(body=content.body),
        )

    def to_content(self) -> Content:
        return ToolUseContent(
            content_type="toolUse",
            body=self.body.to_tool_use_content_body(),
        )


class TextToolResultModel(BaseModel):
    text: str

    @classmethod
    def from_text_tool_result(cls, tool_result: TextToolResult) -> Self:
        return cls(
            text=tool_result.text,
        )

    def to_tool_result(self) -> ToolResult:
        return TextToolResult(
            text=self.text,
        )


class JsonToolResultModel(BaseModel):
    json_: dict[str, JsonValue] = Field(
        alias="json"
    )  # `json` is a reserved keyword on pydantic

    @classmethod
    def from_json_tool_result(cls, tool_result: JsonToolResult) -> Self:
        return cls(
            json=tool_result.json_,
        )

    def to_tool_result(self) -> ToolResult:
        return JsonToolResult(
            json=self.json_,
        )


class ImageToolResultModel(BaseModel):
    format: ImageFormatType
    image: Base64EncodedBytes

    @classmethod
    def from_image_tool_result(cls, tool_result: ImageToolResult) -> Self:
        return cls(
            format=tool_result.format,
            image=tool_result.image,
        )

    def to_tool_result(self) -> ToolResult:
        return ImageToolResult(
            format=self.format,
            image=self.image,
        )


class DocumentToolResultModel(BaseModel):
    format: DocumentFormatType
    name: str
    document: Base64EncodedBytes

    @classmethod
    def from_document_tool_result(cls, tool_result: DocumentToolResult) -> Self:
        return cls(
            format=tool_result.format,
            name=tool_result.name,
            document=tool_result.document,
        )

    def to_tool_result(self) -> ToolResult:
        return DocumentToolResult(
            format=self.format,
            name=self.name,
            document=self.document,
        )


ToolResultModel = (
    TextToolResultModel
    | JsonToolResultModel
    | ImageToolResultModel
    | DocumentToolResultModel
)


def tool_result_model_from_tool_result(tool_result: ToolResult) -> ToolResultModel:
    if isinstance(tool_result, TextToolResult):
        return TextToolResultModel.from_text_tool_result(tool_result=tool_result)

    elif isinstance(tool_result, JsonToolResult):
        return JsonToolResultModel.from_json_tool_result(tool_result=tool_result)

    elif isinstance(tool_result, ImageToolResult):
        return ImageToolResultModel.from_image_tool_result(tool_result=tool_result)

    elif isinstance(tool_result, DocumentToolResult):
        return DocumentToolResultModel.from_document_tool_result(
            tool_result=tool_result
        )

    else:
        raise ValueError(f"Unknown tool result type")


class ToolResultContentModelBody(BaseModel):
    tool_use_id: str
    content: list[ToolResultModel]
    status: Literal["error", "success"]

    @field_validator("content", mode="before")
    @classmethod
    def validate_content(cls, v: Any) -> list:
        if type(v) == list:
            return v

        else:
            # For backward compatibility
            return [v]

    @classmethod
    def from_tool_result_content_body(cls, body: ToolResultContentBody) -> Self:
        return cls(
            tool_use_id=body.tool_use_id,
            content=[
                tool_result_model_from_tool_result(tool_result=tool_result)
                for tool_result in body.content
            ],
            status=body.status,
        )

    def to_tool_result_content_body(self) -> ToolResultContentBody:
        return ToolResultContentBody(
            tool_use_id=self.tool_use_id,
            content=[content.to_tool_result() for content in self.content],
            status=self.status,
        )


class ToolResultContentModel(BaseModel):
    content_type: Literal["toolResult"] = Field(..., description="Content type.")
    body: ToolResultContentModelBody

    @classmethod
    def from_tool_result_content(cls, content: ToolResultContent) -> Self:
        return cls(
            content_type="toolResult",
            body=ToolResultContentModelBody.from_tool_result_content_body(content.body),
        )

    def to_content(self) -> Content:
        return ToolResultContent(
            content_type="toolResult",
            body=self.body.to_tool_result_content_body(),
        )


class ReasoningContentModel(BaseModel):
    content_type: Literal["reasoning"]
    text: str
    signature: str
    redacted_content: Base64EncodedBytes

    def to_content(self) -> Content:
        return ReasoningContent(
            content_type="reasoning",
            text=self.text,
            signature=self.signature,
            redacted_content=self.redacted_content,
        )


ContentModel = Annotated[
    TextContentModel
    | ImageContentModel
    | AttachmentContentModel
    | ToolUseContentModel
    | ToolResultContentModel
    | ReasoningContentModel,
    Discriminator("content_type"),
]


# A word that the output limit may have cut: the trailing characters after a
# space, in a script that separates words with spaces. Chinese and Japanese text
# has no such boundary and is left as it is.
_PARTIAL_WORD = re.compile(
    r"(?<=\s)[^\s\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]+\Z"
)


def drop_partial_word(content: list[ContentModel]) -> list[ContentModel]:
    """The content of a cut-off answer without its last, possibly cut, word.

    Asked to continue, models start a new word: they neither finish a cut word
    nor keep the space before the next one. The dropped word is written again.
    """
    if not content or not isinstance(content[-1], TextContentModel):
        return content
    body = _PARTIAL_WORD.sub("", content[-1].body)
    if not body.strip():
        # Models reject a text block without text, and nothing would be left.
        return content
    return [*content[:-1], TextContentModel(content_type="text", body=body)]


def join_continuation(
    previous: list[ContentModel], continuation: list[ContentModel]
) -> list[ContentModel]:
    """The content of an answer that was cut off, followed by its continuation.

    The continuation's reasoning is dropped: it is not part of the answer, and
    reasoning after text cannot be sent back to the model. Text that ends the
    previous part and text that starts the continuation become one block, with
    one space between words.
    """
    rest = [c for c in continuation if not isinstance(c, ReasoningContentModel)]
    if (
        previous
        and rest
        and isinstance(previous[-1], TextContentModel)
        and isinstance(rest[0], TextContentModel)
    ):
        head, tail = previous[-1].body, rest[0].body
        if head.endswith((" ", "\t")):
            tail = tail.lstrip(" \t")
        joined = TextContentModel(content_type="text", body=head + tail)
        return [*previous[:-1], joined, *rest[1:]]
    return [*previous, *rest]


def content_model_from_content(content: Content) -> ContentModel:

    if isinstance(content, TextContent):
        return TextContentModel.from_text_content(content=content)

    elif isinstance(content, ImageContent):
        return ImageContentModel.from_image_content(content=content)

    elif isinstance(content, AttachmentContent):
        return AttachmentContentModel.from_attachment_content(content=content)

    elif isinstance(content, ToolUseContent):
        return ToolUseContentModel.from_tool_use_content(content=content)

    elif isinstance(content, ToolResultContent):
        return ToolResultContentModel.from_tool_result_content(content=content)
    else:
        raise ValueError(f"Unknown content type")


class SimpleMessageModel(BaseModel):
    role: str
    content: list[ContentModel]

    @classmethod
    def from_message_model(cls, message: MessageModel):
        return SimpleMessageModel(
            role=message.role,
            content=message.content,
        )

    def to_schema(self) -> SimpleMessage:
        return SimpleMessage(
            role=self.role,
            content=[content.to_content() for content in self.content],
        )


class MessageModel(BaseModel):
    role: str
    content: list[ContentModel]
    model: type_model_name
    children: list[str]
    parent: str | None
    create_time: float
    feedback: FeedbackModel | None = None
    used_chunks: list[ChunkModel] | None = None
    thinking_log: list[SimpleMessageModel] | None = Field(
        default=None, description="Only available for agent."
    )

    @field_validator("thinking_log", mode="before")
    @classmethod
    def validate_thinking_log(cls, v: Any) -> list | None:
        if type(v) == list:
            return v

        else:
            # For backward compatibility
            return None

    @field_validator("content", mode="before")
    @classmethod
    def validate_content(cls, v: Any) -> list:
        if type(v) == list:
            return v

        else:
            # For backward compatibility
            return [v]

    @classmethod
    def from_message_input(cls, message_input: MessageInput):
        return MessageModel(
            role=message_input.role,
            content=[
                content_model_from_content(content=content)
                for content in message_input.content
            ],
            model=message_input.model,
            children=[],
            parent=message_input.parent_message_id,
            create_time=0,
            feedback=None,
            used_chunks=None,
            thinking_log=None,
        )

    @model_validator(mode="after")
    def check_duplicated_reasoning_content(self) -> Self:
        """
        There is a possibility that duplicate `ReasoningContentModel` is recorded in DynamoDB.
        So delete `ReasoningContentModel`s in `content` that has the same one in `thinking_log`.
        """
        if self.thinking_log:
            self.content = [
                content
                for content in self.content
                if not (
                    isinstance(content, ReasoningContentModel)
                    and any(
                        isinstance(log_content, ReasoningContentModel)
                        and log_content.text == content.text
                        for log in self.thinking_log
                        for log_content in log.content
                    )
                )
            ]

        return self


class ConversationModel(BaseModel):
    id: str
    create_time: float
    title: str
    total_price: float
    message_map: dict[str, MessageModel]
    last_message_id: str
    bot_id: str | None
    should_continue: bool
    # The user's custom instructions when the conversation started; a change of
    # them applies to later conversations, which keeps the prompt cache.
    user_instructions: str = ""
    # Incremented by every write, for optimistic locking.
    version: int = 0
    # The conversation as last read from or written to the store. Used to merge
    # this copy with a concurrent write.
    _stored: ConversationModel | None = PrivateAttr(default=None)

    def mark_stored(self) -> None:
        # Drop the old snapshot first so that it is not copied into the new one.
        self._stored = None
        self._stored = self.model_copy(deep=True)


def _merge_children(base: list[str], mine: list[str], theirs: list[str]) -> list[str]:
    removed = set(base) - set(mine)
    added = [child for child in mine if child not in base and child not in theirs]
    return [child for child in theirs if child not in removed] + added


def _repair_tree(message_map: dict[str, MessageModel]) -> None:
    """Make parents and children agree after a merge.

    A removal by one writer wins over children that the other added below it, so
    those are removed too. A message that one writer edited after the other removed
    it is linked from its parent again.
    """
    orphaned = True
    while orphaned:
        orphaned = False
        for message_id, message in list(message_map.items()):
            if message.parent is not None and message.parent not in message_map:
                del message_map[message_id]
                orphaned = True
    for message_id, message in message_map.items():
        message.children = [c for c in message.children if c in message_map]
    for message_id, message in message_map.items():
        if message.parent is not None:
            siblings = message_map[message.parent].children
            if message_id not in siblings:
                siblings.append(message_id)


def merge_conversations(
    base: ConversationModel | None,
    mine: ConversationModel,
    theirs: ConversationModel,
) -> ConversationModel:
    """Apply the changes from `base` to `mine` on top of `theirs`.

    Messages are tree nodes with unique ids, so changes by different writers merge
    by node and by field. Where both changed the same field, `mine` wins.
    """
    base_messages = base.message_map if base else {}
    merged = theirs.model_copy(deep=True)
    message_map = merged.message_map

    for message_id in set(base_messages) - set(mine.message_map):
        message_map.pop(message_id, None)

    for message_id, message in mine.message_map.items():
        base_message = base_messages.get(message_id)
        if base_message is not None and message == base_message:
            continue
        target = message_map.get(message_id)
        if target is None or base_message is None:
            # Added by this writer, or removed by the other one.
            target = message.model_copy(deep=True)
            if message_id in theirs.message_map:
                target.children = _merge_children(
                    [], message.children, theirs.message_map[message_id].children
                )
            message_map[message_id] = target
            continue
        for field in MessageModel.model_fields:
            if field == "children":
                target.children = _merge_children(
                    base_message.children, message.children, target.children
                )
            elif getattr(message, field) != getattr(base_message, field):
                setattr(target, field, getattr(message, field))

    _repair_tree(message_map)

    if base is None:
        merged.total_price = theirs.total_price + mine.total_price
    else:
        merged.total_price = theirs.total_price + mine.total_price - base.total_price
    if base is None or mine.title != base.title:
        merged.title = mine.title
    # should_continue describes the last answer, so the two move together.
    if (
        base is None
        or mine.last_message_id != base.last_message_id
        or mine.should_continue != base.should_continue
    ):
        merged.last_message_id = mine.last_message_id
        merged.should_continue = mine.should_continue
    if merged.last_message_id not in message_map:
        # Removed by the repair: show the latest branch instead.
        if theirs.last_message_id in message_map:
            merged.last_message_id = theirs.last_message_id
            merged.should_continue = theirs.should_continue
        elif "system" in message_map:
            leaf = "system"
            while message_map[leaf].children:
                leaf = message_map[leaf].children[-1]
            merged.last_message_id = leaf
            merged.should_continue = False
    merged.version = theirs.version
    return merged


class ConversationMeta(BaseModel):
    id: str
    title: str
    create_time: float
    bot_id: str | None


class RelatedDocumentModel(BaseModel):
    content: ToolResultModel
    source_id: str
    source_name: str | None = None
    source_link: str | None = None
    page_number: int | None = None

    def to_tool_result_model(self, display_citation: bool) -> ToolResultModel:
        if isinstance(self.content, TextToolResultModel):
            if display_citation:
                return JsonToolResultModel(
                    json={
                        "source_id": self.source_id,
                        "content": self.content.text,
                    },
                )

            else:
                return self.content

        elif isinstance(self.content, JsonToolResultModel):
            if display_citation:
                return JsonToolResultModel(
                    json={
                        "source_id": self.source_id,
                        "content": self.content.json_,
                    },
                )

            else:
                return self.content

        else:
            return self.content

    def get_source_link_for_schema(self) -> str | None:
        if self.source_link is None:
            return None

        url = urlparse(url=self.source_link)
        if url.scheme == "s3":
            source_link = generate_presigned_url(
                bucket=url.netloc,
                key=url.path.removeprefix("/"),
                client_method="get_object",
            )
            return source_link

        else:
            # Return the source as is for knowledge base references
            return self.source_link

    def to_schema(self) -> RelatedDocument:
        return RelatedDocument(
            content=self.content.to_tool_result(),
            source_id=self.source_id,
            source_name=self.source_name,
            source_link=self.get_source_link_for_schema(),
            page_number=self.page_number,
        )

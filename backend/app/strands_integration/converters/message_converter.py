"""
Message conversion utilities for Strands integration.
"""

import logging
from typing import TypeGuard

from app.bedrock import (
    is_document_supported,
    is_image_supported,
    is_prompt_caching_automatic,
    is_prompt_caching_supported,
    is_unsigned_reasoning_content_supported,
)
from app.repositories.models.conversation import (
    ContentModel,
    MessageModel,
    SimpleMessageModel,
)
from app.model_registry import type_model_name
from app.repositories.models.custom_bot_guardrails import BedrockGuardrailsModel
from app.vector_search import SearchResult

from strands.types.content import (
    ContentBlock,
    GuardContent,
    Message,
    Messages,
    Role,
)

from app.strands_integration.converters.content_converter import (
    attachment_content_model_to_text_blocks,
    content_model_to_strands_content_blocks,
    strands_content_block_to_content_model,
)

logger = logging.getLogger(__name__)

NO_ANSWER_TEXT: ContentBlock = {"text": "(The answer ended before any text.)"}
IMAGE_NOT_READABLE: ContentBlock = {
    "text": "[An image is attached, but this model cannot read images. "
    "Another model can.]"
}


def _is_conversation_role(role: str) -> TypeGuard[Role]:
    return role in ["user", "assistant"]


def _to_guardrails_grounding_source(
    search_results: list[SearchResult],
) -> GuardContent | None:
    """Convert search results to Guardrails Grounding source format."""
    return (
        {
            "text": {
                "text": "\n\n".join(x["content"] for x in search_results),
                "qualifiers": ["grounding_source"],
            }
        }
        if len(search_results) > 0
        else None
    )


def _is_tool_step(message: SimpleMessageModel) -> bool:
    """Whether a message is a tool call or a tool result of the thinking log."""
    return any(c.content_type in ("toolUse", "toolResult") for c in message.content)


def simple_message_models_to_strands_messages(
    simple_messages: list[SimpleMessageModel],
    model: type_model_name,
    guardrail: BedrockGuardrailsModel | None = None,
    search_results: list[SearchResult] | None = None,
    prompt_caching_enabled: bool = True,
    has_tools: bool = True,
) -> Messages:
    """Convert SimpleMessageModel list to Strands Messages format.

    Without tools, the tool steps of earlier answers are left out: Bedrock rejects
    tool blocks without a tool configuration, which happens when the search was
    turned off or the chat moved to a model without tool use.
    """

    # The contextual grounding check compares the answer with the search results
    # and the question of this turn, so only the last user message carries them.
    grounding_source = None
    if (
        search_results
        and guardrail
        and guardrail.is_guardrail_enabled
        and (guardrail.grounding_threshold > 0 or guardrail.relevance_threshold > 0)
    ):
        grounding_source = _to_guardrails_grounding_source(search_results)
    last_user = max(
        (i for i, m in enumerate(simple_messages) if m.role == "user"), default=None
    )

    def process_content(
        c: ContentModel, role: str, is_last_user: bool
    ) -> list[ContentBlock]:
        # Drop unsigned reasoning blocks for models that reject them. A redacted
        # block is signed by its encrypted content.
        if (
            not is_unsigned_reasoning_content_supported(model)
            and c.content_type == "reasoning"
            and not getattr(c, "signature", None)
            and not getattr(c, "redacted_content", None)
        ):
            return []

        if c.content_type == "attachment" and not is_document_supported(model):
            return attachment_content_model_to_text_blocks(c)

        # An image of an earlier message, after the chat moved to a model
        # without images, which Bedrock would reject.
        if c.content_type == "image" and not is_image_supported(model):
            return [IMAGE_NOT_READABLE]

        if c.content_type == "text":
            if is_last_user and grounding_source:
                return [
                    {"guardContent": grounding_source},
                    {
                        "guardContent": {
                            "text": {"text": c.body, "qualifiers": ["query"]}
                        }
                    },
                ]

        return content_model_to_strands_content_blocks(c)

    messages: Messages = [
        {
            "role": message.role,
            "content": [
                block
                for c in message.content
                for block in process_content(c, message.role, i == last_user)
            ]
            # An answer cut off while reasoning has nothing left once its
            # reasoning is dropped, and Bedrock rejects an empty message.
            or ([NO_ANSWER_TEXT] if message.role == "assistant" else []),
        }
        for i, message in enumerate(simple_messages)
        if _is_conversation_role(message.role)
        and (has_tools or not _is_tool_step(message))
    ]

    # Add message cache points, unless Strands places them. They go after the
    # messages that the user wrote: Nova rejects a cache point next to a tool result.
    if (
        prompt_caching_enabled
        and not is_prompt_caching_automatic(model)
        and is_prompt_caching_supported(model, target="message")
    ):
        written_by_user = (
            m
            for m in reversed(messages)
            if m["role"] == "user"
            and not any("toolResult" in block for block in m["content"])
        )
        for order, message in enumerate(written_by_user):
            if order >= 2:
                break

            message["content"] = [
                *(message["content"]),
                {
                    "cachePoint": {"type": "default"},
                },
            ]
            logger.debug("Added a message cache point to the last user message")

    return messages


def strands_message_to_simple_message_model(message: Message) -> SimpleMessageModel:
    return SimpleMessageModel(
        role=message["role"],
        content=[
            strands_content_block_to_content_model(content)
            for content in message["content"]
        ],
    )


def strands_message_to_message_model(
    message: Message,
    model_name: type_model_name,
    create_time: float,
    thinking_log: list[SimpleMessageModel] | None,
) -> MessageModel:
    """Convert Strands Message to MessageModel."""

    return MessageModel(
        role=message["role"],
        content=[
            strands_content_block_to_content_model(content)
            for content in message["content"]
        ],
        model=model_name,
        children=[],
        parent=None,  # Will be set later
        create_time=create_time,
        feedback=None,
        used_chunks=None,
        thinking_log=thinking_log,
    )

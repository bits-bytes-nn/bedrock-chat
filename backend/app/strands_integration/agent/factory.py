"""
Agent factory for Strands integration.
"""

import asyncio
import logging
import os
import random
import threading
from typing import Any, AsyncGenerator

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

from app.model_registry import type_model_name
from app.repositories.models.custom_bot import BotModel, GenerationParamsModel
from app.repositories.models.custom_bot_guardrails import BedrockGuardrailsModel
from app.strands_integration.utils import get_strands_tools
from strands import Agent
from strands.agent import NullConversationManager
from strands.hooks import HookCallback, HookProvider
from strands.models import BedrockModel

from app.strands_integration.agent.config import (
    get_bedrock_model_config,
    get_system_prompt,
)

logger = logging.getLogger(__name__)


# Server errors that a Bedrock stream can report before any content, and that
# a new request may not meet (seen with xai.grok-4.7, about one follow-up in six).
RETRIED_STREAM_ERRORS = frozenset(
    {"internalServerException", "serviceUnavailableException"}
)
STREAM_RETRIES = 2
STREAM_RETRY_DELAY_SECONDS = 0.5


def _is_content(event: Any) -> bool:
    """Whether a Strands stream event carries content that the user sees."""
    return isinstance(event, dict) and (
        "contentBlockStart" in event or "contentBlockDelta" in event
    )


class StoppableBedrockModel(BedrockModel):
    """Closes its Bedrock stream when `stop_signal` is set.

    Strands passes the agent's own cancel signal to the stream, and clears it when
    the cancelled invocation ends; a stream that has not looked at it by then is
    read, generated and billed to the end (strands-agents 1.59). The caller's
    signal stays set.
    """

    stop_signal: threading.Event | None = None

    async def stream(  # type: ignore[override]
        self, *args: Any, cancel_signal: threading.Event | None = None, **kwargs: Any
    ) -> AsyncGenerator[Any, None]:
        # A server error that a stream reports before its first content is
        # retried: nothing has reached the user, so the request is sent again
        # as it was. Events before the content (messageStart) are held so that
        # a retry does not repeat them. After the first content, errors pass.
        for attempt in range(STREAM_RETRIES + 1):
            held: list[Any] = []
            started = False
            try:
                async for event in super().stream(
                    *args, cancel_signal=self.stop_signal or cancel_signal, **kwargs
                ):
                    if not started and not _is_content(event):
                        held.append(event)
                        continue
                    if not started:
                        started = True
                        for early in held:
                            yield early
                    yield event
                for early in held if not started else []:
                    yield early
                return
            except ClientError as error:
                code = error.response.get("Error", {}).get("Code", "")
                if (
                    started
                    or code not in RETRIED_STREAM_ERRORS
                    or attempt == STREAM_RETRIES
                ):
                    raise
                delay = (
                    STREAM_RETRY_DELAY_SECONDS * (2**attempt) * (0.5 + random.random())
                )
                logger.warning(
                    "Retrying a Bedrock stream after %s before its first content "
                    "(retry %d of %d, in %.1f s)",
                    code,
                    attempt + 1,
                    STREAM_RETRIES,
                    delay,
                )
                await asyncio.sleep(delay)
                # A stop during the wait ends the answer; no new request is sent.
                if self.stop_signal is not None and self.stop_signal.is_set():
                    return


BEDROCK_REGION = os.environ.get("BEDROCK_REGION", "us-east-1")
# botocore retries throttling and transient errors before the stream starts. The
# Strands retry is disabled because it also retries a stream that was cut off midway,
# which would send the tokens that the user already received again.
BEDROCK_CLIENT_CONFIG = Config(
    connect_timeout=5,
    read_timeout=120,
    retries={"mode": "standard", "max_attempts": 3},
)
# One session per Lambda container: creating one costs tens of milliseconds a chat.
BEDROCK_SESSION = boto3.Session(region_name=BEDROCK_REGION)


def create_strands_agent(
    bot: BotModel | None,
    instructions: list[str],
    model_name: type_model_name,
    generation_params: GenerationParamsModel | None = None,
    guardrail: BedrockGuardrailsModel | None = None,
    enable_reasoning: bool = False,
    prompt_caching_enabled: bool = False,
    hooks: list[HookProvider] | None = None,
) -> Agent:
    tools = get_strands_tools(bot, model_name)
    model_config = get_bedrock_model_config(
        model_name=model_name,
        generation_params=generation_params,
        guardrail=guardrail,
        enable_reasoning=enable_reasoning,
        prompt_caching_enabled=prompt_caching_enabled,
    )
    logger.debug(f"[AGENT_FACTORY] Model config: {model_config}")
    model = StoppableBedrockModel(
        boto_session=BEDROCK_SESSION,
        boto_client_config=BEDROCK_CLIENT_CONFIG,
        **model_config,
    )

    system_prompt = get_system_prompt(
        instructions, model_name, prompt_caching_enabled, has_tools=bool(tools)
    )

    agent_hooks: list[HookProvider | HookCallback] = list(hooks or [])
    agent = Agent(
        model=model,
        tools=tools,  # type: ignore
        hooks=agent_hooks,
        system_prompt=system_prompt,
        retry_strategy=None,
        # The default manager drops the oldest messages when the context overflows,
        # which silently loses context; the error is reported as input_too_long.
        # This also gives up its truncation of oversized tool results on overflow.
        conversation_manager=NullConversationManager(),
    )
    return agent

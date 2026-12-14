"""Single source of truth for the models offered by the application.

Each entry describes how to call the model through the Bedrock Converse API and
what the chat page offers for it; the frontend reads the list from
/config/global. Parameter support was verified with Converse calls. Prices come
from the AWS Price List API or the Bedrock model cards and are per 1,000 tokens
for global cross-Region inference. The order is the order of the model picker.
"""

from dataclasses import dataclass, field, replace
from typing import Annotated, Literal

from pydantic import AfterValidator, WithJsonSchema

from app.config import (
    DEFAULT_GENERATION_CONFIG,
    DEFAULT_MISTRAL_GENERATION_CONFIG,
    DEFAULT_NOVA_GENERATION_CONFIG,
    GenerationParams,
)

Provider = Literal["anthropic", "amazon", "openai", "xai", "mistral"]
PROVIDER_LABELS: dict[Provider, str] = {
    "anthropic": "Anthropic",
    "openai": "OpenAI",
    "xai": "xAI",
    "amazon": "Amazon",
    "mistral": "Mistral AI",
}
CachingTarget = Literal["system", "message", "tool"]


@dataclass(frozen=True)
class ModelPrice:
    """USD per 1,000 tokens."""

    input: float
    output: float
    cache_read_input: float | None = None
    cache_write_input: float | None = None


@dataclass(frozen=True)
class ModelSpec:
    bedrock_id: str
    provider: Provider
    # The name in the model picker.
    label: str
    price: ModelPrice
    defaults: GenerationParams = field(
        default_factory=lambda: DEFAULT_GENERATION_CONFIG
    )
    # Used when no generation parameters are given, for example outside of a bot.
    default_max_tokens: int = 4096
    # The output limit that Converse states for the model (from a request over
    # it), or None where it could not be checked. Requests are capped at it.
    max_output_tokens: int | None = None
    # "budget" and "adaptive" are Claude extended thinking modes that the user can
    # toggle. "always" models return reasoning on every request.
    reasoning: Literal["none", "budget", "adaptive", "always"] = "none"
    supports_temperature: bool = True
    supports_top_p: bool = True
    # Claude 4.1+ models reject requests that set both temperature and top_p.
    exclusive_temperature_top_p: bool = False
    # Where top_k goes in additionalModelRequestFields, if supported.
    top_k_field: Literal["claude", "nova"] | None = None
    supports_stop_sequences: bool = True
    supports_tool_use: bool = True
    # Image attachments (JPEG, PNG, GIF and WebP).
    supports_images: bool = True
    # Converse document blocks. Attachments are sent as text to models without them.
    supports_documents: bool = True
    prompt_caching: frozenset[CachingTarget] = frozenset()
    # Strands places the cache points itself (its "anthropic" strategy): after the
    # system prompt, after the tools and on the last user message, moving it
    # forward as the agent loop adds tool results. Otherwise the application
    # places them where prompt_caching allows.
    cache_points_by_strands: bool = False
    # Citation examples in the prompt: some models copy the bad examples.
    good_citation_examples_only: bool = False
    # Whether reasoning blocks without a signature can be sent back (verified
    # with Converse calls; Claude rejects them: "signature: Field required").
    accepts_unsigned_reasoning: bool = False
    # Whether the reasoning of earlier turns goes back with the conversation.
    # Grok's ConverseStream fails with internalServerException for some
    # follow-ups that carry it (3 of 36 probes, 0 of 20 without; 2026-12-14),
    # and Bedrock does not need it across turns.
    replays_reasoning: bool = True
    # The tag that wraps reasoning written into the answer text, such as Nova's
    # <thinking> before a tool call. It is shown and stored as reasoning.
    reasoning_tag: str | None = None


_ALL_CACHING: frozenset[CachingTarget] = frozenset({"system", "message", "tool"})

# How long Claude cache points live. Writes cost more for an hour (2x the input
# price) than for 5 minutes (1.25x), and reads 0.1x either way, so an hour pays off
# when enough follow-up messages come 5-60 minutes later
# (https://docs.aws.amazon.com/bedrock/latest/userguide/prompt-caching.html).
CLAUDE_CACHE_TTL: Literal["5m", "1h"] = "1h"
_CACHE_WRITE_PRICE_FACTOR = {"5m": 1.25, "1h": 2.0}


def _claude(
    bedrock_id: str,
    label: str,
    price: ModelPrice,
    reasoning: Literal["budget", "adaptive"],
    *,
    modern: bool = False,
) -> ModelSpec:
    """Claude 4.5 and later. Modern models (Opus 4.7 and later) reject sampling
    parameters.

    Cache points live for CLAUDE_CACHE_TTL, whose write price follows from the
    input price, so the price passes the input, output and read rates only.
    """
    assert price.cache_write_input is None, "derived from CLAUDE_CACHE_TTL"
    return ModelSpec(
        bedrock_id=bedrock_id,
        provider="anthropic",
        label=label,
        price=replace(
            price,
            cache_write_input=price.input * _CACHE_WRITE_PRICE_FACTOR[CLAUDE_CACHE_TTL],
        ),
        default_max_tokens=16384,
        reasoning=reasoning,
        supports_temperature=not modern,
        supports_top_p=not modern,
        exclusive_temperature_top_p=not modern,
        top_k_field=None if modern else "claude",
        prompt_caching=_ALL_CACHING,
        cache_points_by_strands=True,
    )


def _gpt(bedrock_id: str, label: str, price: ModelPrice) -> ModelSpec:
    """OpenAI GPT-5.5 and later. Converse rejects temperature, topP, stopSequences,
    cache points and document blocks for these models."""
    return ModelSpec(
        bedrock_id=bedrock_id,
        provider="openai",
        label=label,
        price=price,
        default_max_tokens=16384,
        reasoning="always",
        supports_temperature=False,
        supports_top_p=False,
        supports_stop_sequences=False,
        supports_documents=False,
    )


def _nova(
    bedrock_id: str, label: str, price: ModelPrice, *, supports_images: bool = True
) -> ModelSpec:
    """Amazon Nova. Its tagged reasoning has no signature, so it is not sent back."""
    return ModelSpec(
        bedrock_id=bedrock_id,
        provider="amazon",
        label=label,
        price=price,
        supports_images=supports_images,
        defaults=DEFAULT_NOVA_GENERATION_CONFIG,
        top_k_field="nova",
        prompt_caching=frozenset({"system", "message"}),
        reasoning_tag="thinking",
        good_citation_examples_only=True,
    )


def _grok(bedrock_id: str, label: str, price: ModelPrice) -> ModelSpec:
    """xAI Grok. Like GPT, Converse rejects sampling parameters, stop sequences,
    cache points and document blocks; Bedrock caches the prompt by itself."""
    return ModelSpec(
        bedrock_id=bedrock_id,
        provider="xai",
        label=label,
        price=price,
        default_max_tokens=16384,
        reasoning="always",
        supports_temperature=False,
        supports_top_p=False,
        supports_stop_sequences=False,
        supports_documents=False,
        # Grok takes its reasoning back without the signature, too.
        accepts_unsigned_reasoning=True,
        replays_reasoning=False,
    )


def _mistral(bedrock_id: str, label: str, price: ModelPrice) -> ModelSpec:
    return ModelSpec(
        bedrock_id=bedrock_id,
        provider="mistral",
        label=label,
        price=price,
        supports_images=False,
        defaults=DEFAULT_MISTRAL_GENERATION_CONFIG,
    )


def _gpt_oss(bedrock_id: str, label: str, price: ModelPrice) -> ModelSpec:
    return ModelSpec(
        bedrock_id=bedrock_id,
        provider="openai",
        label=label,
        price=price,
        supports_images=False,
        default_max_tokens=8192,
        reasoning="always",
        supports_stop_sequences=False,
    )


# The date of the prices below and of the other prices of the app, for the
# usage events (price_version).
PRICE_VERSION = "2026-12-13"

_OPUS_4_5_PRICE = ModelPrice(0.005, 0.025, 0.0005)
_SONNET_4_PRICE = ModelPrice(0.003, 0.015, 0.0003)

MODELS: dict[str, ModelSpec] = {
    "claude-v5.5-opus": _claude(
        "anthropic.claude-opus-5-5",
        "Claude 5.5 (Opus)",
        ModelPrice(0.004, 0.02, 0.0002),
        "adaptive",
        modern=True,
    ),
    "claude-v5.5-sonnet": _claude(
        "anthropic.claude-sonnet-5-5",
        "Claude 5.5 (Sonnet)",
        ModelPrice(0.002, 0.01, 0.0001),
        "adaptive",
        modern=True,
    ),
    "claude-v5.5-haiku": _claude(
        "anthropic.claude-haiku-5-5",
        "Claude 5.5 (Haiku)",
        ModelPrice(0.0001, 0.0005, 0.00001),
        "adaptive",
        modern=True,
    ),
    "claude-v5-opus": _claude(
        "anthropic.claude-opus-5",
        "Claude 5 (Opus)",
        _OPUS_4_5_PRICE,
        "adaptive",
        modern=True,
    ),
    "claude-v5-sonnet": _claude(
        "anthropic.claude-sonnet-5",
        "Claude 5 (Sonnet)",
        ModelPrice(0.002, 0.01, 0.0002),
        "adaptive",
        modern=True,
    ),
    "claude-v4.8-opus": _claude(
        "anthropic.claude-opus-4-8",
        "Claude 4.8 (Opus)",
        _OPUS_4_5_PRICE,
        "adaptive",
        modern=True,
    ),
    "claude-v4.7-opus": _claude(
        "anthropic.claude-opus-4-7",
        "Claude 4.7 (Opus)",
        _OPUS_4_5_PRICE,
        "adaptive",
        modern=True,
    ),
    "claude-v4.6-opus": _claude(
        "anthropic.claude-opus-4-6-v1", "Claude 4.6 (Opus)", _OPUS_4_5_PRICE, "adaptive"
    ),
    "claude-v4.6-sonnet": _claude(
        "anthropic.claude-sonnet-4-6",
        "Claude 4.6 (Sonnet)",
        _SONNET_4_PRICE,
        "adaptive",
    ),
    "claude-v4.5-opus": _claude(
        "anthropic.claude-opus-4-5-20251101-v1:0",
        "Claude 4.5 (Opus)",
        _OPUS_4_5_PRICE,
        "budget",
    ),
    "claude-v4.5-sonnet": _claude(
        "anthropic.claude-sonnet-4-5-20250929-v1:0",
        "Claude 4.5 (Sonnet)",
        _SONNET_4_PRICE,
        "budget",
    ),
    "claude-v4.5-haiku": _claude(
        "anthropic.claude-haiku-4-5-20251001-v1:0",
        "Claude 4.5 (Haiku)",
        ModelPrice(0.001, 0.005, 0.0001),
        "budget",
    ),
    "gpt-6.2-astra": _gpt(
        "openai.gpt-6.2-astra", "GPT-6.2 Astra", ModelPrice(0.008, 0.04, 0.0004, 0.01)
    ),
    "gpt-6.2-sol": _gpt(
        "openai.gpt-6.2-sol", "GPT-6.2 Sol", ModelPrice(0.002, 0.01, 0.0001, 0.0025)
    ),
    "gpt-6.1-sol": _gpt(
        "openai.gpt-6.1-sol", "GPT-6.1 Sol", ModelPrice(0.002, 0.01, 0.0001, 0.0025)
    ),
    "gpt-6.1-terra": _gpt(
        "openai.gpt-6.1-terra",
        "GPT-6.1 Terra",
        ModelPrice(0.001, 0.005, 0.00005, 0.00125),
    ),
    "gpt-6-astra": _gpt(
        "openai.gpt-6-astra", "GPT-6 Astra", ModelPrice(0.01, 0.05, 0.001, 0.0125)
    ),
    "gpt-6-sol": _gpt(
        "openai.gpt-6-sol", "GPT-6 Sol", ModelPrice(0.002, 0.01, 0.0002, 0.0025)
    ),
    "gpt-6-luna": _gpt(
        "openai.gpt-6-luna",
        "GPT-6 Luna",
        ModelPrice(0.0001, 0.0005, 0.00001, 0.000125),
    ),
    "gpt-5.6-terra": _gpt(
        "openai.gpt-5.6-terra",
        "GPT-5.6 Terra",
        ModelPrice(0.002, 0.012, 0.0002, 0.0025),
    ),
    "gpt-5.6-sol": _gpt(
        "openai.gpt-5.6-sol", "GPT-5.6 Sol", ModelPrice(0.004, 0.02, 0.0004, 0.005)
    ),
    "gpt-5.6-luna": _gpt(
        "openai.gpt-5.6-luna",
        "GPT-5.6 Luna",
        ModelPrice(0.0002, 0.0012, 0.00002, 0.00025),
    ),
    # GPT-5.5 has no global cross-Region price; this is the In-Region price.
    "gpt-5.5": _gpt("openai.gpt-5.5", "GPT-5.5", ModelPrice(0.0055, 0.033, 0.00055)),
    "gpt-oss-120b": _gpt_oss(
        "openai.gpt-oss-120b-1:0", "GPT-OSS 120B", ModelPrice(0.0003, 0.0006)
    ),
    "gpt-oss-20b": _gpt_oss(
        "openai.gpt-oss-20b-1:0", "GPT-OSS 20B", ModelPrice(0.00015, 0.0003)
    ),
    # Grok has no cache write price (AWS Price List API).
    "grok-4.7": _grok("xai.grok-4.7", "Grok 4.7", ModelPrice(0.002, 0.006, 0.0005)),
    # Amazon Nova does not charge for cache writes (AWS Price List API).
    "amazon-nova-2-lite": _nova(
        "amazon.nova-2-lite-v1:0",
        "Amazon Nova 2 Lite",
        ModelPrice(0.0003, 0.0025, 0.000075, 0.0),
    ),
    "amazon-nova-pro": _nova(
        "amazon.nova-pro-v1:0",
        "Amazon Nova Pro",
        ModelPrice(0.0008, 0.0032, 0.0002, 0.0),
    ),
    "amazon-nova-lite": _nova(
        "amazon.nova-lite-v1:0",
        "Amazon Nova Lite",
        ModelPrice(0.00006, 0.00024, 0.000015, 0.0),
    ),
    "amazon-nova-micro": _nova(
        "amazon.nova-micro-v1:0",
        "Amazon Nova Micro",
        ModelPrice(0.000035, 0.00014, 0.00000875, 0.0),
        supports_images=False,
    ),
    "mistral-large-2": _mistral(
        "mistral.mistral-large-2407-v1:0", "Mistral Large 2", ModelPrice(0.002, 0.006)
    ),
    "mistral-large": _mistral(
        "mistral.mistral-large-2402-v1:0", "Mistral Large", ModelPrice(0.004, 0.012)
    ),
}

# Output limits that Converse stated for each model (2026-12-13, ap-northeast-2);
# models not offered there are unchecked.
_MAX_OUTPUT_TOKENS: dict[str, int] = {
    "claude-v5.5-opus": 128000,
    "claude-v5.5-sonnet": 128000,
    "claude-v5.5-haiku": 128000,
    "claude-v5-opus": 128000,
    "claude-v5-sonnet": 128000,
    "claude-v4.8-opus": 128000,
    "claude-v4.7-opus": 128000,
    "claude-v4.6-opus": 128000,
    "claude-v4.6-sonnet": 128000,
    "claude-v4.5-opus": 64000,
    "claude-v4.5-sonnet": 64000,
    "claude-v4.5-haiku": 64000,
    "gpt-6.2-astra": 128000,
    "gpt-6.2-sol": 128000,
    "gpt-6.1-sol": 131072,
    "gpt-6.1-terra": 128000,
    "gpt-6-astra": 131072,
    "gpt-6-sol": 131072,
    "gpt-6-luna": 131072,
    "gpt-5.6-terra": 131072,
    "gpt-5.6-sol": 131072,
    "gpt-5.6-luna": 131072,
    "gpt-5.5": 131072,
    "grok-4.7": 524288,
    "amazon-nova-2-lite": 65535,
    "amazon-nova-pro": 10000,
    "amazon-nova-lite": 10000,
    "amazon-nova-micro": 10000,
}
MODELS = {
    name: replace(spec, max_output_tokens=_MAX_OUTPUT_TOKENS.get(name))
    for name, spec in MODELS.items()
}

# Models that Bedrock no longer offers, with their names for the chat page.
# Their IDs stay valid so that existing conversations and bots can be read,
# but they cannot be used for new messages.
RETIRED_MODEL_LABELS: dict[str, str] = {
    "claude-v3-haiku": "Claude 3 (Haiku)",
    "claude-v3-opus": "Claude 3 (Opus)",
    "claude-v3.5-haiku": "Claude 3.5 (Haiku)",
    "claude-v3.5-sonnet": "Claude 3.5 (Sonnet)",
    "claude-v3.5-sonnet-v2": "Claude 3.5 v2 (Sonnet)",
    "claude-v3.7-sonnet": "Claude 3.7 (Sonnet)",
    "claude-v4-opus": "Claude 4 (Opus)",
    "claude-v4-sonnet": "Claude 4 (Sonnet)",
    "claude-v4.1-opus": "Claude 4.1 (Opus)",
    "deepseek-r1": "DeepSeek R1",
    "llama3-3-70b-instruct": "Llama 3.3 70B Instruct",
    "mistral-7b-instruct": "Mistral 7B Instruct",
    "mixtral-8x7b-instruct": "Mixtral 8x7B Instruct",
    "llama3-2-1b-instruct": "Llama 3.2 1B Instruct",
    "llama3-2-3b-instruct": "Llama 3.2 3B Instruct",
    "llama3-2-11b-instruct": "Llama 3.2 11B Instruct",
    "llama3-2-90b-instruct": "Llama 3.2 90B Instruct",
}
RETIRED_MODELS: frozenset[str] = frozenset(RETIRED_MODEL_LABELS)


MODEL_NAMES: tuple[str, ...] = (*MODELS, *sorted(RETIRED_MODELS))

# Used when the deployment configures none.
DEFAULT_MODEL = "claude-v5.5-sonnet"
DEFAULT_TITLE_MODEL = "claude-v5.5-haiku"


def _known_model_name(model: str) -> str:
    if model not in MODELS and model not in RETIRED_MODELS:
        raise ValueError(f"Unknown model: {model}")
    return model


# A model name that the application knows, retired ones included so that old
# conversations and bots can still be read.
type_model_name = Annotated[
    str,
    AfterValidator(_known_model_name),
    WithJsonSchema({"type": "string", "enum": list(MODEL_NAMES)}),
]


def active_model_field_name(model: str) -> str:
    """Name of the model's field in the active models of a bot."""
    return model.replace("-", "_").replace(".", "_")


def get_model_spec(model: str) -> ModelSpec:
    """Return the specification of an available model.

    Raises:
        ValueError: If the model is retired or unknown.
    """
    if model in RETIRED_MODELS:
        raise ValueError(
            f"Model {model} has been retired from Amazon Bedrock. Choose another model."
        )
    try:
        return MODELS[model]
    except KeyError:
        raise ValueError(f"Unsupported model: {model}") from None

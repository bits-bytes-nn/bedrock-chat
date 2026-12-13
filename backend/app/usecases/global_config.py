import json
import logging
import os
from typing import get_args

from app.bedrock import filter_available_models
from app.routes.schemas.bot import type_search_engine
from app.model_registry import (
    DEFAULT_MODEL as REGISTRY_DEFAULT_MODEL,
    DEFAULT_TITLE_MODEL,
    MODELS,
    type_model_name,
)

logger = logging.getLogger(__name__)

GLOBAL_AVAILABLE_MODELS = os.environ.get("GLOBAL_AVAILABLE_MODELS")
DEFAULT_MODEL = os.environ.get("DEFAULT_MODEL")
TITLE_MODEL = os.environ.get("TITLE_MODEL")
LOGO_PATH = os.environ.get("LOGO_PATH", "")
DEFAULT_CHAT_SEARCH_ENGINE = os.environ.get("DEFAULT_CHAT_SEARCH_ENGINE", "")
DEFAULT_CHAT_SEARCH_API_KEY_SECRET_ARN = os.environ.get(
    "DEFAULT_CHAT_SEARCH_API_KEY_SECRET_ARN", ""
)


def get_global_available_models() -> list[str]:
    """
    Get the list of globally available models from environment variable.
    Returns empty list if not configured or if an empty array is provided,
    which means all models are available.

    Raises:
        RuntimeError: If the value is not a JSON array. The list restricts models, so
            a broken value must not silently allow all of them.
    """
    if not GLOBAL_AVAILABLE_MODELS:
        return []

    try:
        models = json.loads(GLOBAL_AVAILABLE_MODELS)
    except json.JSONDecodeError as e:
        raise RuntimeError("GLOBAL_AVAILABLE_MODELS must be a JSON array") from e
    if not isinstance(models, list):
        raise RuntimeError("GLOBAL_AVAILABLE_MODELS must be a JSON array")
    return [model for model in models if model and isinstance(model, str)]


def get_selectable_models() -> list[str]:
    """The models that users can choose, in the order of the registry: the
    configured models, or every model when none are configured, without those
    that Bedrock does not offer in the region.

    When no candidate is offered, the candidates are returned unfiltered, so that
    the page still offers them and their use reports the error.
    """
    configured = set(get_global_available_models())
    for model in configured - set(MODELS):
        logger.warning("Ignoring configured model %s: it is retired or unknown", model)
    candidates = [m for m in MODELS if not configured or m in configured]
    if not candidates:
        logger.error(
            "GLOBAL_AVAILABLE_MODELS lists no model of the registry: %s",
            sorted(configured),
        )
    models = filter_available_models(candidates)
    if not models:
        logger.warning("None of the models %s is offered in the region", candidates)
        return candidates
    return models


def _first_available_model(*candidates: str | None) -> str | None:
    for candidate in candidates:
        model = (candidate or "").strip()
        if not model:
            continue
        if model in MODELS:
            return model
        logger.warning("Ignoring configured model %s: it is retired or unknown", model)
    return None


def get_default_model() -> type_model_name:
    """Return the configured default model, or the registry's default."""
    return _first_available_model(DEFAULT_MODEL) or REGISTRY_DEFAULT_MODEL


def get_title_model() -> type_model_name:
    """Return the model for title generation: TITLE_MODEL, then DEFAULT_MODEL,
    then the registry's title model."""
    return _first_available_model(TITLE_MODEL, DEFAULT_MODEL) or DEFAULT_TITLE_MODEL


def get_logo_path() -> str:
    """Return the configured drawer logo path."""
    return LOGO_PATH


def get_default_chat_search_engine() -> type_search_engine | None:
    """Return the internet search engine of chats without a bot.

    Returns:
        The engine, or None when chats without a bot have no internet search.

    Raises:
        RuntimeError: If the configured engine is unknown.
    """
    if not DEFAULT_CHAT_SEARCH_ENGINE:
        return None
    if DEFAULT_CHAT_SEARCH_ENGINE not in get_args(type_search_engine):
        raise RuntimeError(
            f"Unknown DEFAULT_CHAT_SEARCH_ENGINE: {DEFAULT_CHAT_SEARCH_ENGINE}"
        )
    return DEFAULT_CHAT_SEARCH_ENGINE  # type: ignore[return-value]


def get_default_chat_search_api_key_secret_arn() -> str:
    """Return the secret with the API key of the default chat search engine."""
    return DEFAULT_CHAT_SEARCH_API_KEY_SECRET_ARN

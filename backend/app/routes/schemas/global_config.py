from typing import Literal

from app.routes.schemas.base import BaseSchema


class ModelOutput(BaseSchema):
    """A model that users can choose, with what the chat page offers for it."""

    model_id: str
    label: str
    provider: str
    supports_images: bool
    supports_documents: bool
    # "toggle": the user turns reasoning on or off; "always": it is always on.
    reasoning: Literal["none", "toggle", "always"]


class GlobalConfigOutput(BaseSchema):
    models: list[ModelOutput]
    # Every model of the registry, retired ones included, for conversations on
    # models not offered here.
    model_labels: dict[str, str]
    # Models that Bedrock no longer offers; old conversations name them.
    retired_models: list[str]
    default_model: str
    # Whether bots and conversations can be searched (the bot store is on).
    search_enabled: bool
    logo_path: str

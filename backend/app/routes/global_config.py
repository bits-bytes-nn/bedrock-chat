from typing import Literal

from fastapi import APIRouter

from app.model_registry import MODELS, PROVIDER_LABELS, ModelSpec, RETIRED_MODEL_LABELS
from app.repositories.common import is_search_enabled
from app.routes.schemas.global_config import GlobalConfigOutput, ModelOutput
from app.usecases.global_config import (
    get_default_model,
    get_logo_path,
    get_selectable_models,
)

router = APIRouter(tags=["config"])

# Budget and adaptive thinking both show as a toggle.
_REASONING_OF_THE_PAGE: dict[str, Literal["none", "toggle", "always"]] = {
    "none": "none",
    "budget": "toggle",
    "adaptive": "toggle",
    "always": "always",
}


def _model_output(model: str, spec: ModelSpec) -> ModelOutput:
    return ModelOutput(
        model_id=model,
        label=spec.label,
        provider=PROVIDER_LABELS[spec.provider],
        supports_images=spec.supports_images,
        supports_documents=spec.supports_documents,
        reasoning=_REASONING_OF_THE_PAGE[spec.reasoning],
    )


@router.get("/config/global", response_model=GlobalConfigOutput)
def get_global_config():
    """Get global configuration including the models that users can choose."""
    return GlobalConfigOutput(
        models=[_model_output(m, MODELS[m]) for m in get_selectable_models()],
        model_labels={
            **RETIRED_MODEL_LABELS,
            **{model: spec.label for model, spec in MODELS.items()},
        },
        retired_models=sorted(RETIRED_MODEL_LABELS),
        default_model=get_default_model(),
        search_enabled=is_search_enabled(),
        logo_path=get_logo_path(),
    )

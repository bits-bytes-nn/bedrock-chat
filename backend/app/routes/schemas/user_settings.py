from app.repositories.user_settings import MAX_CUSTOM_INSTRUCTIONS_CHARS
from app.routes.schemas.base import BaseSchema
from pydantic import Field


class UserSettings(BaseSchema):
    # Applied to the conversations that start after a change.
    custom_instructions: str = Field(
        default="", max_length=MAX_CUSTOM_INSTRUCTIONS_CHARS
    )

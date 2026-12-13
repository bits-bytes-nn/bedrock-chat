"""The settings of a user, one item in the conversation table.

The item is under the user's partition key, so the table's per-user access
rule covers it. It has no CreateTime, so the conversation list (an index on
CreateTime) leaves it out.
"""

import logging

from app.repositories.common import get_conversation_table_client
from pydantic import BaseModel, Field

logger = logging.getLogger(__name__)

# Long enough for a role, a language and answer preferences; short enough to
# stay a small part of every prompt.
MAX_CUSTOM_INSTRUCTIONS_CHARS = 3000


class UserSettingsModel(BaseModel):
    custom_instructions: str = Field(
        default="", max_length=MAX_CUSTOM_INSTRUCTIONS_CHARS
    )


def compose_settings_sk(user_id: str) -> str:
    return f"{user_id}#SETTINGS"


def find_user_settings(user_id: str) -> UserSettingsModel:
    """The user's settings, or the defaults if none were saved."""
    item = (
        get_conversation_table_client(user_id)
        .get_item(Key={"PK": user_id, "SK": compose_settings_sk(user_id)})
        .get("Item")
    )
    if not item:
        return UserSettingsModel()
    return UserSettingsModel(custom_instructions=item.get("CustomInstructions", ""))


def store_user_settings(user_id: str, settings: UserSettingsModel) -> None:
    get_conversation_table_client(user_id).put_item(
        Item={
            "PK": user_id,
            "SK": compose_settings_sk(user_id),
            "CustomInstructions": settings.custom_instructions,
        }
    )
    logger.info(
        "Stored the settings of a user (%d characters of custom instructions)",
        len(settings.custom_instructions),
    )


def delete_user_settings(user_id: str) -> None:
    get_conversation_table_client(user_id).delete_item(
        Key={"PK": user_id, "SK": compose_settings_sk(user_id)}
    )

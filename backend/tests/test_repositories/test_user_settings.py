import pytest
from app.repositories.conversation import find_conversation_by_user_id
from app.repositories.user_settings import (
    UserSettingsModel,
    delete_user_settings,
    find_user_settings,
    store_user_settings,
)
from pydantic import ValidationError


@pytest.mark.usefixtures("dynamodb_tables")
def test_settings_round_trip_and_stay_out_of_the_conversation_list():
    assert find_user_settings("u1").custom_instructions == ""

    store_user_settings(
        "u1", UserSettingsModel(custom_instructions="Answer in Korean.")
    )

    assert find_user_settings("u1").custom_instructions == "Answer in Korean."
    assert find_conversation_by_user_id("u1") == []
    delete_user_settings("u1")
    assert find_user_settings("u1").custom_instructions == ""


def test_custom_instructions_have_a_length_limit():
    with pytest.raises(ValidationError):
        UserSettingsModel(custom_instructions="x" * 3001)

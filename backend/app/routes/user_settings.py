from app.repositories.user_settings import (
    UserSettingsModel,
    find_user_settings,
    store_user_settings,
)
from app.routes.schemas.user_settings import UserSettings
from app.user import User
from fastapi import APIRouter, Request

router = APIRouter(tags=["user"])


@router.get("/user/settings", response_model=UserSettings)
def get_user_settings(request: Request):
    """The settings of the signed-in user."""
    current_user: User = request.state.current_user
    settings = find_user_settings(current_user.id)
    return UserSettings(custom_instructions=settings.custom_instructions)


@router.put("/user/settings", response_model=UserSettings)
def put_user_settings(request: Request, settings: UserSettings):
    """Save the settings of the signed-in user."""
    current_user: User = request.state.current_user
    stored = UserSettingsModel(custom_instructions=settings.custom_instructions.strip())
    store_user_settings(current_user.id, stored)
    return UserSettings(custom_instructions=stored.custom_instructions)

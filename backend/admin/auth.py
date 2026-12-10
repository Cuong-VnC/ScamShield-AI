"""Verified Admin identity and role-gated routes; anonymous Clients do not use Auth."""
from dataclasses import dataclass
from uuid import UUID

from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from backend.src.api_protection import ApiError
from backend.shared.supabase_store import get_store

bearer = HTTPBearer(auto_error=False)
PROFILES = "scamshield_profiles"


@dataclass
class CurrentUser:
    id: str
    email: str
    profile: dict
    token: str


def get_current_user(credentials: HTTPAuthorizationCredentials = Depends(bearer), store=Depends(get_store)):
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise ApiError(401, "Bearer token required", "AUTH_REQUIRED", {"WWW-Authenticate": "Bearer"})
    token = credentials.credentials
    user = store.auth("GET", "user", token=token)
    try:
        uid = str(UUID(user["id"]))
    except (KeyError, TypeError, ValueError):
        raise ApiError(401, "Invalid access token", "AUTH_FAILED") from None
    profiles, _ = store.rows(PROFILES, filters={"id": "eq." + uid}, limit=1)
    if not profiles:
        raise ApiError(503, "Account profile is missing; apply the migration", "PROFILE_NOT_READY")
    profile = profiles[0]
    if not profile.get("is_active"):
        raise ApiError(403, "Account is disabled", "ACCOUNT_DISABLED")
    return CurrentUser(uid, user.get("email", ""), profile, token)


def require_admin(user=Depends(get_current_user)):
    if user.profile.get("role") != "admin":
        raise ApiError(403, "Administrator access required", "ADMIN_REQUIRED")
    return user


def admin_session(data, store):
    if not isinstance(data, dict) or not data.get("access_token"):
        raise ApiError(401, "Authentication failed or email needs confirmation", "AUTH_FAILED")
    user = get_current_user(HTTPAuthorizationCredentials(scheme="Bearer", credentials=data["access_token"]), store)
    require_admin(user)
    return {**{key: data.get(key) for key in
               ("access_token", "refresh_token", "token_type", "expires_in", "expires_at")},
            "profile": {**user.profile, "email": user.email}}

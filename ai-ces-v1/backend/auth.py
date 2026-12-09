"""
AI-CES v1 — Authentication & Role-Based Access Control (RBAC) Utilities.

Uses stdlib PBKDF2-HMAC-SHA256 (salted, constant-time verified) for password
hashing and PyJWT (HS256) for stateless Bearer access tokens verified against
active user records in MongoDB.
"""

from __future__ import annotations

import hashlib
import hmac
import logging
import os
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from .database import db_manager, serialize_doc

logger = logging.getLogger(__name__)

JWT_ALGORITHM = "HS256"
PBKDF2_ITERATIONS = 260_000
_PLACEHOLDER_SECRETS = {
    "",
    "change-this-to-a-long-random-secret",
    "secret",
    "changeme",
}

_EPHEMERAL_SECRET: str | None = None
_bearer_scheme = HTTPBearer(auto_error=False)


def _get_jwt_secret() -> str:
    global _EPHEMERAL_SECRET
    raw = (os.getenv("JWT_SECRET_KEY") or "").strip()
    if raw and raw.lower() not in _PLACEHOLDER_SECRETS and len(raw) >= 16:
        return raw
    if _EPHEMERAL_SECRET is None:
        _EPHEMERAL_SECRET = secrets.token_urlsafe(32)
        logger.warning(
            "JWT_SECRET_KEY is not configured with a strong secret; using an ephemeral "
            "per-process secret. Set JWT_SECRET_KEY in backend/.env for persistent sessions."
        )
    return _EPHEMERAL_SECRET


def get_jwt_expire_minutes() -> int:
    raw = os.getenv("JWT_EXPIRE_MINUTES", "480")
    try:
        val = int(raw)
    except ValueError:
        val = 480
    return max(5, min(val, 43_200))


def hash_password(password: str) -> str:
    """Hash a plaintext password using salted PBKDF2-HMAC-SHA256."""
    if not isinstance(password, str) or not password:
        raise ValueError("Password must be a non-empty string.")
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt,
        PBKDF2_ITERATIONS,
    )
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${salt.hex()}${dk.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Constant-time password verification against a PBKDF2-HMAC-SHA256 hash."""
    if not password or not stored_hash:
        return False
    try:
        algo, iter_str, salt_hex, hash_hex = stored_hash.split("$", 3)
        if algo != "pbkdf2_sha256":
            return False
        iterations = int(iter_str)
        if iterations < 10_000:
            return False
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(hash_hex)
    except (ValueError, TypeError):
        return False

    actual = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt,
        iterations,
    )
    return hmac.compare_digest(actual, expected)


def serialize_user(doc: dict[str, Any]) -> dict[str, Any]:
    """Serialize a MongoDB user document while strictly stripping password hashes."""
    out = serialize_doc(doc)
    out.pop("password_hash", None)
    out.pop("_id", None)
    return out


def create_access_token(user_doc: dict[str, Any]) -> tuple[str, int]:
    """Create a signed HS256 JWT access token for an authenticated user."""
    expire_minutes = get_jwt_expire_minutes()
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user_doc["user_id"]),
        "username": str(user_doc["username"]),
        "role": str(user_doc["role"]),
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=expire_minutes)).timestamp()),
    }
    token = jwt.encode(payload, _get_jwt_secret(), algorithm=JWT_ALGORITHM)
    return token, expire_minutes


def decode_access_token(token: str) -> dict[str, Any]:
    """Decode and verify a Bearer JWT using an explicitly pinned HS256 algorithm."""
    try:
        payload = jwt.decode(
            token,
            _get_jwt_secret(),
            algorithms=[JWT_ALGORITHM],
            options={"require": ["exp", "sub"]},
        )
        return payload
    except jwt.ExpiredSignatureError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session expired. Please sign in again.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    except jwt.InvalidTokenError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token.",
            headers={"WWW-Authenticate": "Bearer"},
        )


async def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
) -> dict[str, Any]:
    """Resolve and verify the currently authenticated active user from the Bearer JWT."""
    if credentials is None or credentials.scheme.lower() != "bearer" or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required. Please sign in.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    payload = decode_access_token(credentials.credentials)
    user_id = str(payload.get("sub") or "").strip()
    if not user_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token subject.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    db = db_manager.get_db()
    user_doc = await db["users"].find_one({"user_id": user_id})
    if not user_doc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Account no longer exists. Please sign in again.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    if not user_doc.get("is_active", True):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="This account has been deactivated. Contact an administrator.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    return serialize_user(user_doc)


def require_roles(*allowed_roles: str) -> Callable[..., Any]:
    """FastAPI dependency enforcing server-side role-based access control."""
    allowed = set(allowed_roles)

    async def _role_guard(
        current_user: dict[str, Any] = Depends(get_current_user),
    ) -> dict[str, Any]:
        if current_user.get("role") not in allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to perform this action.",
            )
        return current_user

    return _role_guard

import hashlib
import threading
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Dict, Optional

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from fastapi import Cookie, Depends, Header, HTTPException, Response, status

from .models import UserPublic
from .storage import is_jti_revoked, revoke_jti
from .supabase_client import (
    SupabaseError,
    auth_logout,
    auth_refresh,
    rest_select,
    verify_supabase_jwt,
)

SESSION_COOKIE_NAME = "vista_session"
REFRESH_COOKIE_NAME = "vista_refresh"
REMEMBER_COOKIE_NAME = "vista_rm"
SHORT_SESSION_SECONDS = 12 * 3600         # 12 hours when Remember Me is unchecked
REMEMBER_SESSION_SECONDS = 30 * 24 * 3600  # 30 days when Remember Me is checked

_password_hasher = PasswordHasher()
_profile_cache_lock = threading.Lock()
_profile_cache: Dict[str, Dict] = {}


@dataclass
class AuthenticatedSession:
    user: UserPublic
    access_token: str


def hash_secret(plain_text: str) -> str:
    """Hash a secret or security answer using Argon2id."""
    return _password_hasher.hash(plain_text)


def verify_secret(stored_hash: str, plain_text: str) -> bool:
    """Verify a plain secret or security answer against its Argon2 hash."""
    try:
        return _password_hasher.verify(stored_hash, plain_text)
    except (VerifyMismatchError, InvalidHashError):
        return False


def needs_rehash(stored_hash: str) -> bool:
    return _password_hasher.check_needs_rehash(stored_hash)


def normalize_security_answer(answer: str) -> str:
    """Normalize whitespace and casing before hashing security answers."""
    return " ".join(answer.strip().lower().split())


def utc_now_iso() -> str:
    """Return current UTC timestamp in ISO-8601 format."""
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _revocation_key(claims: Dict, token: str) -> str:
    sid = claims.get("session_id")
    if sid:
        return f"sid:{sid}"
    return f"tok:{hashlib.sha256(token.encode('ascii', 'ignore')).hexdigest()[:32]}"


def verify_session_token(token: str) -> Optional[Dict]:
    """Validate Supabase JWT signature, expiration, audience, and revocation status."""
    if not token:
        return None
    claims = verify_supabase_jwt(token)
    if not claims or not claims.get("sub"):
        return None
    if is_jti_revoked(_revocation_key(claims, token)):
        return None
    return claims


def extract_token(
    vista_session: Optional[str] = None,
    authorization: Optional[str] = None,
) -> Optional[str]:
    if vista_session:
        return vista_session
    if authorization and authorization.lower().startswith("bearer "):
        return authorization.split(" ", 1)[1].strip()
    return None


def attach_auth_cookies(
    response: Response,
    access_token: str,
    refresh_token: Optional[str],
    remember_me: bool,
) -> None:
    max_age = REMEMBER_SESSION_SECONDS if remember_me else None
    common = {
        "httponly": True,
        "samesite": "lax",
        "secure": False,
        "path": "/",
    }
    response.set_cookie(key=SESSION_COOKIE_NAME, value=access_token, max_age=max_age, **common)
    if refresh_token:
        response.set_cookie(key=REFRESH_COOKIE_NAME, value=refresh_token, max_age=max_age, **common)
    response.set_cookie(
        key=REMEMBER_COOKIE_NAME,
        value="1" if remember_me else "0",
        max_age=max_age,
        **common,
    )


def clear_auth_cookies(response: Response) -> None:
    for name in (SESSION_COOKIE_NAME, REFRESH_COOKIE_NAME, REMEMBER_COOKIE_NAME):
        response.delete_cookie(key=name, path="/", samesite="lax")


def revoke_session_token(token: Optional[str]) -> None:
    """Revoke a session server-side locally and notify Supabase Auth logout."""
    if not token:
        return
    claims = verify_supabase_jwt(token)
    if claims and claims.get("exp"):
        revoke_jti(_revocation_key(claims, token), int(claims["exp"]))
    auth_logout(token)


def cache_user_profile(user: UserPublic) -> None:
    with _profile_cache_lock:
        _profile_cache[user.id] = {
            "user": user,
            "expires_at": time.time() + 120.0,
        }


def resolve_user_profile(claims: Dict, access_token: str) -> UserPublic:
    user_id = str(claims["sub"])
    now = time.time()
    with _profile_cache_lock:
        cached = _profile_cache.get(user_id)
        if cached and cached["expires_at"] > now:
            return cached["user"]

    email = str(claims.get("email") or "").lower()
    meta = claims.get("user_metadata") or {}
    full_name = str(meta.get("full_name") or email.split("@")[0] or "Operator")
    created_at = utc_now_iso()

    try:
        rows = rest_select(
            "profiles",
            jwt=access_token,
            params={"id": f"eq.{user_id}", "select": "id,full_name,email,created_at", "limit": "1"},
        )
        if rows:
            row = rows[0]
            full_name = str(row.get("full_name") or full_name)
            email = str(row.get("email") or email)
            created_at = str(row.get("created_at") or created_at)
    except SupabaseError:
        pass

    user_pub = UserPublic(
        id=user_id,
        full_name=full_name,
        email=email,
        created_at=created_at,
    )
    cache_user_profile(user_pub)
    return user_pub


def get_current_session(
    response: Response,
    vista_session: Optional[str] = Cookie(default=None, alias=SESSION_COOKIE_NAME),
    vista_refresh: Optional[str] = Cookie(default=None, alias=REFRESH_COOKIE_NAME),
    vista_rm: Optional[str] = Cookie(default=None, alias=REMEMBER_COOKIE_NAME),
    authorization: Optional[str] = Header(default=None),
) -> AuthenticatedSession:
    """Verify Supabase JWT from cookie/Bearer header and refresh transparently when needed."""
    token = extract_token(vista_session=vista_session, authorization=authorization)
    claims = verify_session_token(token or "")

    if not claims and vista_refresh:
        try:
            refreshed = auth_refresh(vista_refresh)
            new_access = refreshed.get("access_token")
            new_refresh = refreshed.get("refresh_token") or vista_refresh
            if new_access:
                new_claims = verify_session_token(new_access)
                if new_claims:
                    remember_me = vista_rm == "1"
                    attach_auth_cookies(response, new_access, new_refresh, remember_me)
                    token = new_access
                    claims = new_claims
        except SupabaseError:
            pass

    if not claims or not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required. Please log in to continue.",
        )

    user_pub = resolve_user_profile(claims, token)
    return AuthenticatedSession(user=user_pub, access_token=token)


def get_current_user(
    session: AuthenticatedSession = Depends(get_current_session),
) -> UserPublic:
    return session.user

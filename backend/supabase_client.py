import base64
import json
import os
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote

import httpx
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parent.parent
load_dotenv(PROJECT_ROOT / ".env")

STORAGE_BUCKET = "vista-photos"

_client_lock = threading.Lock()
_http_client: Optional[httpx.Client] = None
_jwks_lock = threading.Lock()
_jwks_cache: Dict[str, Any] = {"fetched_at": 0.0, "keys": {}}


class SupabaseError(Exception):
    """Structured error raised on Supabase Auth, PostgREST, or Storage failures."""

    def __init__(self, status_code: int, message: str):
        super().__init__(message)
        self.status_code = status_code
        self.message = message


def get_supabase_url() -> str:
    url = os.getenv("SUPABASE_URL") or os.getenv("VITE_SUPABASE_URL") or ""
    return url.rstrip("/")


def get_supabase_key() -> str:
    return (
        os.getenv("SUPABASE_PUBLISHABLE_KEY")
        or os.getenv("VITE_SUPABASE_PUBLISHABLE_KEY")
        or os.getenv("SUPABASE_ANON_KEY")
        or ""
    )


def _get_client() -> httpx.Client:
    global _http_client
    with _client_lock:
        if _http_client is None or _http_client.is_closed:
            _http_client = httpx.Client(timeout=20.0)
        return _http_client


def _build_headers(
    jwt: Optional[str] = None,
    extra: Optional[Dict[str, str]] = None,
) -> Dict[str, str]:
    api_key = get_supabase_key()
    if not api_key:
        raise SupabaseError(500, "Supabase publishable key is not configured in environment.")
    headers: Dict[str, str] = {"apikey": api_key}
    if jwt:
        headers["Authorization"] = f"Bearer {jwt}"
    elif not api_key.startswith("sb_"):
        headers["Authorization"] = f"Bearer {api_key}"
    if extra:
        headers.update(extra)
    return headers


def _extract_error_message(resp: httpx.Response) -> str:
    try:
        payload = resp.json()
        if isinstance(payload, dict):
            return str(
                payload.get("msg")
                or payload.get("error_description")
                or payload.get("message")
                or payload.get("error")
                or resp.text
            )
    except Exception:
        pass
    return resp.text or f"Supabase HTTP error ({resp.status_code})"


def _request(
    method: str,
    path: str,
    *,
    jwt: Optional[str] = None,
    json_body: Any = None,
    params: Optional[Dict[str, Any]] = None,
    headers: Optional[Dict[str, str]] = None,
    content: Optional[bytes] = None,
) -> httpx.Response:
    base_url = get_supabase_url()
    if not base_url:
        raise SupabaseError(500, "SUPABASE_URL is not configured in environment.")
    url = f"{base_url}{path}"
    req_headers = _build_headers(jwt=jwt, extra=headers)
    try:
        resp = _get_client().request(
            method,
            url,
            headers=req_headers,
            json=json_body,
            params=params,
            content=content,
        )
    except httpx.HTTPError as exc:
        raise SupabaseError(503, f"Unable to reach Supabase service: {exc}") from exc

    if resp.status_code >= 400:
        raise SupabaseError(resp.status_code, _extract_error_message(resp))
    return resp


def _b64url_decode(val: str) -> bytes:
    padding = "=" * (-len(val) % 4)
    return base64.urlsafe_b64decode(val + padding)


def _fetch_jwks(force_refresh: bool = False) -> Dict[str, ec.EllipticCurvePublicKey]:
    now = time.time()
    with _jwks_lock:
        if not force_refresh and _jwks_cache["keys"] and now - _jwks_cache["fetched_at"] < 600:
            return _jwks_cache["keys"]

        base_url = get_supabase_url()
        if not base_url:
            return {}
        try:
            resp = _get_client().get(f"{base_url}/auth/v1/.well-known/jwks.json", timeout=10.0)
            resp.raise_for_status()
            data = resp.json()
        except Exception:
            return _jwks_cache["keys"]

        loaded: Dict[str, ec.EllipticCurvePublicKey] = {}
        for jwk in data.get("keys", []):
            if jwk.get("kty") == "EC" and jwk.get("crv") == "P-256" and jwk.get("kid"):
                try:
                    x = int.from_bytes(_b64url_decode(jwk["x"]), "big")
                    y = int.from_bytes(_b64url_decode(jwk["y"]), "big")
                    pub = ec.EllipticCurvePublicNumbers(x, y, ec.SECP256R1()).public_key()
                    loaded[str(jwk["kid"])] = pub
                except Exception:
                    continue

        if loaded:
            _jwks_cache["keys"] = loaded
            _jwks_cache["fetched_at"] = now
        return _jwks_cache["keys"]


def verify_supabase_jwt(token: str) -> Optional[Dict[str, Any]]:
    """Verify a Supabase Auth ES256 JWT offline via Supabase's published JWKS."""
    if not token or token.count(".") != 2:
        return None
    try:
        header_b64, payload_b64, sig_b64 = token.split(".", 2)
        header = json.loads(_b64url_decode(header_b64).decode("utf-8"))
        claims = json.loads(_b64url_decode(payload_b64).decode("utf-8"))

        if header.get("alg") != "ES256":
            return None
        kid = str(header.get("kid") or "")
        keys = _fetch_jwks(force_refresh=False)
        pub_key = keys.get(kid)
        if pub_key is None:
            keys = _fetch_jwks(force_refresh=True)
            pub_key = keys.get(kid)
        if pub_key is None:
            return None

        raw_sig = _b64url_decode(sig_b64)
        if len(raw_sig) != 64:
            return None
        r = int.from_bytes(raw_sig[:32], "big")
        s = int.from_bytes(raw_sig[32:], "big")
        der_sig = encode_dss_signature(r, s)
        signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
        pub_key.verify(der_sig, signing_input, ec.ECDSA(hashes.SHA256()))

        now = int(time.time())
        if int(claims.get("exp", 0)) <= now:
            return None

        aud = claims.get("aud")
        aud_list = aud if isinstance(aud, list) else [aud]
        if "authenticated" not in aud_list:
            return None

        expected_iss = f"{get_supabase_url()}/auth/v1"
        if claims.get("iss") != expected_iss:
            return None

        return claims
    except (InvalidSignature, ValueError, KeyError, TypeError):
        return None


# ---- Supabase Auth REST Calls ----

def auth_signup(email: str, password: str, full_name: str) -> Dict[str, Any]:
    resp = _request(
        "POST",
        "/auth/v1/signup",
        json_body={
            "email": email.strip().lower(),
            "password": password,
            "data": {"full_name": full_name.strip()},
        },
    )
    return resp.json()


def auth_login(email: str, password: str) -> Dict[str, Any]:
    resp = _request(
        "POST",
        "/auth/v1/token",
        params={"grant_type": "password"},
        json_body={"email": email.strip().lower(), "password": password},
    )
    return resp.json()


def auth_refresh(refresh_token: str) -> Dict[str, Any]:
    resp = _request(
        "POST",
        "/auth/v1/token",
        params={"grant_type": "refresh_token"},
        json_body={"refresh_token": refresh_token},
    )
    return resp.json()


def auth_resend_confirmation(email: str) -> Dict[str, Any]:
    resp = _request(
        "POST",
        "/auth/v1/resend",
        json_body={"type": "signup", "email": email.strip().lower()},
    )
    return resp.json() if resp.content else {"ok": True}


def auth_logout(access_token: str) -> None:
    try:
        _request("POST", "/auth/v1/logout", jwt=access_token)
    except SupabaseError:
        pass


def auth_get_user(access_token: str) -> Dict[str, Any]:
    resp = _request("GET", "/auth/v1/user", jwt=access_token)
    return resp.json()


# ---- Supabase PostgREST Helpers ----

def rest_select(
    table: str,
    jwt: str,
    params: Optional[Dict[str, str]] = None,
) -> List[Dict[str, Any]]:
    resp = _request("GET", f"/rest/v1/{table}", jwt=jwt, params=params)
    data = resp.json()
    return data if isinstance(data, list) else []


def rest_insert(
    table: str,
    jwt: str,
    payload: Any,
    upsert: bool = False,
    on_conflict: Optional[str] = None,
) -> List[Dict[str, Any]]:
    prefer = "return=representation"
    if upsert:
        prefer = f"resolution=merge-duplicates,{prefer}"
    extra_headers = {"Prefer": prefer}
    params = {"on_conflict": on_conflict} if on_conflict else None
    resp = _request(
        "POST",
        f"/rest/v1/{table}",
        jwt=jwt,
        params=params,
        json_body=payload,
        headers=extra_headers,
    )
    data = resp.json() if resp.content else []
    return data if isinstance(data, list) else [data]


def rest_update(
    table: str,
    jwt: str,
    values: Dict[str, Any],
    filters: Dict[str, str],
) -> List[Dict[str, Any]]:
    resp = _request(
        "PATCH",
        f"/rest/v1/{table}",
        jwt=jwt,
        params=filters,
        json_body=values,
        headers={"Prefer": "return=representation"},
    )
    data = resp.json() if resp.content else []
    return data if isinstance(data, list) else [data]


def rest_delete(
    table: str,
    jwt: str,
    filters: Dict[str, str],
) -> List[Dict[str, Any]]:
    resp = _request(
        "DELETE",
        f"/rest/v1/{table}",
        jwt=jwt,
        params=filters,
        headers={"Prefer": "return=representation"},
    )
    data = resp.json() if resp.content else []
    return data if isinstance(data, list) else []


# ---- Supabase Storage Photo Helpers ----

def _encode_storage_path(object_path: str) -> str:
    return "/".join(quote(part, safe="") for part in object_path.lstrip("/").split("/") if part)


def storage_upload_photo(
    jwt: str,
    storage_path: str,
    image_bytes: bytes,
    content_type: str = "image/jpeg",
) -> str:
    encoded = _encode_storage_path(storage_path)
    _request(
        "POST",
        f"/storage/v1/object/{STORAGE_BUCKET}/{encoded}",
        jwt=jwt,
        headers={
            "Content-Type": content_type,
            "x-upsert": "true",
        },
        content=image_bytes,
    )
    return storage_path


def storage_download_photo(jwt: str, storage_path: str) -> Tuple[bytes, str]:
    encoded = _encode_storage_path(storage_path)
    resp = _request(
        "GET",
        f"/storage/v1/object/authenticated/{STORAGE_BUCKET}/{encoded}",
        jwt=jwt,
    )
    ctype = resp.headers.get("content-type", "image/jpeg")
    return resp.content, ctype


def storage_delete_photo(jwt: str, storage_path: str) -> None:
    if not storage_path:
        return
    try:
        _request(
            "DELETE",
            f"/storage/v1/object/{STORAGE_BUCKET}",
            jwt=jwt,
            json_body={"prefixes": [storage_path]},
        )
    except SupabaseError:
        pass

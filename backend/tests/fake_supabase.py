import base64
import json
import re
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import parse_qs, urlparse

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature

from backend import auth, database, supabase_client


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


class FakeResponse:
    def __init__(self, status_code: int, json_data: Any = None, content: Optional[bytes] = None, headers: Optional[Dict[str, str]] = None):
        self.status_code = status_code
        self._json = json_data
        self.headers = headers or {}
        if content is not None:
            self.content = content
        elif json_data is not None:
            self.content = json.dumps(json_data).encode("utf-8")
        else:
            self.content = b""
        self.text = self.content.decode("utf-8", errors="replace")

    def json(self):
        if self._json is not None:
            return self._json
        return json.loads(self.content.decode("utf-8"))

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")


class FakeSupabaseHarness:
    """In-memory Supabase Auth + PostgREST + Storage simulator with real ES256 JWT signing."""

    def __init__(self, confirm_required: bool = False):
        self.confirm_required = confirm_required
        self.ec_private_key = ec.generate_private_key(ec.SECP256R1())
        self.ec_public_key = self.ec_private_key.public_key()
        self.kid = "test-ec-kid-1"
        self.supabase_url = "https://test-vista.supabase.co"

        self.users_by_email: Dict[str, Dict[str, Any]] = {}
        self.users_by_id: Dict[str, Dict[str, Any]] = {}
        self.refresh_tokens: Dict[str, str] = {}
        self.revoked_tokens: set = set()
        self.tables: Dict[str, List[Dict[str, Any]]] = {
            "profiles": [],
            "cameras": [],
            "detection_events": [],
            "violations": [],
            "photos": [],
            "notifications": [],
            "user_settings": [],
            "recordings": [],
        }
        self.storage: Dict[str, Tuple[bytes, str]] = {}
        self._identity_seq = 1

    def sign_jwt(self, user: Dict[str, Any], session_id: Optional[str] = None, exp_offset: int = 3600) -> str:
        now = int(time.time())
        header = {"alg": "ES256", "kid": self.kid, "typ": "JWT"}
        payload = {
            "iss": f"{self.supabase_url}/auth/v1",
            "aud": "authenticated",
            "role": "authenticated",
            "sub": user["id"],
            "email": user["email"],
            "session_id": session_id or uuid.uuid4().hex,
            "iat": now,
            "exp": now + exp_offset,
            "user_metadata": {"full_name": user["full_name"]},
        }
        signing_input = f"{_b64url(json.dumps(header).encode())}.{_b64url(json.dumps(payload).encode())}".encode("ascii")
        der_sig = self.ec_private_key.sign(signing_input, ec.ECDSA(hashes.SHA256()))
        r, s = decode_dss_signature(der_sig)
        raw_sig = r.to_bytes(32, "big") + s.to_bytes(32, "big")
        return signing_input.decode("ascii") + "." + _b64url(raw_sig)

    def _current_uid(self, headers: Dict[str, str]) -> Optional[str]:
        auth_hdr = headers.get("Authorization", "")
        if not auth_hdr.startswith("Bearer "):
            return None
        tok = auth_hdr.split(" ", 1)[1].strip()
        if tok in self.revoked_tokens:
            return None
        claims = supabase_client.verify_supabase_jwt(tok)
        return str(claims["sub"]) if claims else None

    def request(self, method: str, url: str, headers=None, json=None, params=None, content=None, **_kwargs):
        headers = headers or {}
        parsed = urlparse(url)
        path = parsed.path

        if path == "/auth/v1/signup":
            email = str(json["email"]).strip().lower()
            if email in self.users_by_email:
                return FakeResponse(
                    200,
                    {
                        "id": self.users_by_email[email]["id"],
                        "email": email,
                        "identities": [],
                    },
                )
            uid = str(uuid.uuid4())
            full_name = str((json.get("data") or {}).get("full_name") or email.split("@")[0])
            user = {
                "id": uid,
                "email": email,
                "password": json["password"],
                "full_name": full_name,
                "confirmed": not self.confirm_required,
                "created_at": _now_iso(),
                "identities": [{"id": uid}],
                "user_metadata": {"full_name": full_name},
            }
            self.users_by_email[email] = user
            self.users_by_id[uid] = user
            # Simulate private.handle_new_user() trigger
            self.tables["profiles"].append(
                {
                    "id": uid,
                    "full_name": full_name,
                    "email": email,
                    "security_question": None,
                    "security_answer_hash": None,
                    "created_at": user["created_at"],
                    "updated_at": user["created_at"],
                }
            )
            if self.confirm_required:
                return FakeResponse(200, {"user": user})
            acc = self.sign_jwt(user)
            ref = f"ref_{uuid.uuid4().hex}"
            self.refresh_tokens[ref] = uid
            return FakeResponse(200, {"access_token": acc, "refresh_token": ref, "user": user})

        if path == "/auth/v1/token":
            q = parse_qs(parsed.query)
            grant = (params or {}).get("grant_type") or (q.get("grant_type") or [""])[0]
            if grant == "password":
                email = str(json.get("email") or "").strip().lower()
                pw = str(json.get("password") or "")
                user = self.users_by_email.get(email)
                if not user or user["password"] != pw:
                    return FakeResponse(400, {"error_description": "Invalid login credentials"})
                if not user["confirmed"]:
                    return FakeResponse(400, {"msg": "Email not confirmed"})
                acc = self.sign_jwt(user)
                ref = f"ref_{uuid.uuid4().hex}"
                self.refresh_tokens[ref] = user["id"]
                return FakeResponse(200, {"access_token": acc, "refresh_token": ref, "user": user})
            if grant == "refresh_token":
                uid = self.refresh_tokens.get(str(json.get("refresh_token") or ""))
                user = self.users_by_id.get(uid) if uid else None
                if not user:
                    return FakeResponse(400, {"msg": "Invalid Refresh Token"})
                acc = self.sign_jwt(user)
                ref = f"ref_{uuid.uuid4().hex}"
                self.refresh_tokens[ref] = uid
                return FakeResponse(200, {"access_token": acc, "refresh_token": ref, "user": user})

        if path == "/auth/v1/resend":
            return FakeResponse(200, {})

        if path == "/auth/v1/logout":
            auth_hdr = headers.get("Authorization", "")
            if auth_hdr.startswith("Bearer "):
                self.revoked_tokens.add(auth_hdr.split(" ", 1)[1].strip())
            return FakeResponse(204)

        if path.startswith("/rest/v1/"):
            uid = self._current_uid(headers)
            if not uid:
                return FakeResponse(401, {"message": "JWT required"})
            table = path.split("/rest/v1/", 1)[1]
            rows = self.tables.setdefault(table, [])
            owner_col = "id" if table == "profiles" else "user_id"

            def _row_matches(r: Dict[str, Any], flt: Dict[str, Any]) -> bool:
                if r.get(owner_col) != uid:
                    return False
                for k, v in (flt or {}).items():
                    if k in ("select", "order", "limit", "on_conflict"):
                        continue
                    sv = str(v)
                    if k == "and" and sv.startswith("(") and sv.endswith(")"):
                        inner = sv[1:-1]
                        for part in inner.split(","):
                            col, op_val = part.split(".", 1)
                            op, target = op_val.split(".", 1)
                            val = str(r.get(col) or "")
                            if op == "gte" and val < target:
                                return False
                            if op == "lte" and val > target:
                                return False
                        continue
                    if k == "or" and sv.startswith("(") and sv.endswith(")"):
                        inner = sv[1:-1]
                        matched_any = False
                        for part in inner.split(","):
                            col, rest = part.split(".ilike.", 1)
                            needle = rest.strip("*").lower()
                            if needle in str(r.get(col) or "").lower():
                                matched_any = True
                                break
                        if not matched_any:
                            return False
                        continue
                    if sv.startswith("eq."):
                        target = sv[3:]
                        val = r.get(k)
                        if isinstance(val, bool):
                            if ("true" if val else "false") != target.lower():
                                return False
                        elif str(val) != target:
                            return False
                    elif sv.startswith("gte."):
                        if str(r.get(k) or "") < sv[4:]:
                            return False
                    elif sv.startswith("lte."):
                        if str(r.get(k) or "") > sv[4:]:
                            return False
                return True

            if method == "GET":
                matched = [dict(r) for r in rows if _row_matches(r, params or {})]
                order = (params or {}).get("order")
                if order:
                    col, _, direction = order.partition(".")
                    matched.sort(key=lambda item: str(item.get(col) or ""), reverse=(direction == "desc"))
                limit = (params or {}).get("limit")
                if limit:
                    matched = matched[: int(limit)]
                return FakeResponse(200, matched)

            if method == "POST":
                items = json if isinstance(json, list) else [json]
                inserted = []
                for item in items:
                    rec = dict(item)
                    rec.setdefault(owner_col, uid)
                    if table == "detection_events" and "id" not in rec:
                        rec["id"] = self._identity_seq
                        self._identity_seq += 1
                    prefer = headers.get("Prefer", "")
                    if "resolution=merge-duplicates" in prefer:
                        on_conf = ((params or {}).get("on_conflict") or "id").split(",")
                        existing = None
                        for r in rows:
                            if all(str(r.get(c)) == str(rec.get(c)) for c in on_conf):
                                existing = r
                                break
                        if existing is not None:
                            existing.update(rec)
                            inserted.append(dict(existing))
                            continue
                    rows.append(rec)
                    inserted.append(dict(rec))
                return FakeResponse(201, inserted)

            if method == "PATCH":
                updated = []
                for r in rows:
                    if _row_matches(r, params or {}):
                        r.update(json)
                        updated.append(dict(r))
                return FakeResponse(200, updated)

            if method == "DELETE":
                kept = []
                deleted = []
                for r in rows:
                    if _row_matches(r, params or {}):
                        deleted.append(dict(r))
                    else:
                        kept.append(r)
                self.tables[table] = kept
                return FakeResponse(200, deleted)

        if path.startswith("/storage/v1/object/"):
            uid = self._current_uid(headers)
            if not uid:
                return FakeResponse(401, {"message": "JWT required"})
            rest_path = path.split("/storage/v1/object/", 1)[1]
            if method == "POST":
                # vista-photos/<uid>/...
                _, _, obj_path = rest_path.partition("/")
                if not obj_path.startswith(f"{uid}/"):
                    return FakeResponse(403, {"message": "RLS denied"})
                self.storage[obj_path] = (bytes(content or b""), headers.get("Content-Type", "image/jpeg"))
                return FakeResponse(200, {"Key": rest_path})
            if method == "GET":
                # authenticated/vista-photos/<uid>/...
                if rest_path.startswith("authenticated/"):
                    rest_path = rest_path[len("authenticated/"):]
                _, _, obj_path = rest_path.partition("/")
                if not obj_path.startswith(f"{uid}/") or obj_path not in self.storage:
                    return FakeResponse(404, {"message": "Object not found"})
                payload, ctype = self.storage[obj_path]
                return FakeResponse(200, content=payload, headers={"content-type": ctype})
            if method == "DELETE":
                for p in (json or {}).get("prefixes", []):
                    if str(p).startswith(f"{uid}/"):
                        self.storage.pop(p, None)
                return FakeResponse(200, [])

        return FakeResponse(404, {"message": f"Unhandled fake path: {path}"})

    def install(self, tmp_data_dir):
        """Return list of active unittest.mock patches + reset module caches."""
        from unittest.mock import patch
        from backend import storage as st

        database._settings_cache.clear()
        database._initialized_users.clear()
        auth._profile_cache.clear()
        supabase_client._jwks_cache["fetched_at"] = time.time() + 3600
        supabase_client._jwks_cache["keys"] = {self.kid: self.ec_public_key}

        patches = [
            patch.object(supabase_client, "get_supabase_url", return_value=self.supabase_url),
            patch.object(supabase_client, "get_supabase_key", return_value="sb_publishable_test_key"),
            patch.object(supabase_client, "_get_client", return_value=self),
            patch.object(st, "DATA_DIR", tmp_data_dir),
            patch.object(st, "SECRET_KEY_FILE", tmp_data_dir / ".secret_key"),
            patch.object(st, "REVOKED_TOKENS_FILE", tmp_data_dir / "revoked_tokens.json"),
            patch.object(st, "PENDING_PROFILES_FILE", tmp_data_dir / "pending_profiles.json"),
            patch.object(database, "DATA_DIR", tmp_data_dir),
            patch.object(database, "RECORDINGS_DIR", tmp_data_dir / "recordings"),
            patch.object(database, "MODELS_DIR", tmp_data_dir / "models"),
        ]
        for p in patches:
            p.start()
        return patches

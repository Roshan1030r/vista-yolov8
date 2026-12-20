import json
import os
import secrets
import tempfile
import threading
import time
from pathlib import Path
from typing import Dict, Optional

BACKEND_DIR = Path(__file__).resolve().parent
DATA_DIR = BACKEND_DIR / "data"
SECRET_KEY_FILE = DATA_DIR / ".secret_key"
REVOKED_TOKENS_FILE = DATA_DIR / "revoked_tokens.json"
PENDING_PROFILES_FILE = DATA_DIR / "pending_profiles.json"

_file_lock = threading.Lock()


def ensure_data_dir() -> None:
    """Create local runtime cache directory for revoked session JTIs and temporary caches."""
    DATA_DIR.mkdir(parents=True, exist_ok=True)


def _atomic_write_json(target_path: Path, payload: object) -> None:
    """Write JSON safely via temp file + atomic replace to prevent partial writes."""
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".tmp_", suffix=".json", dir=str(DATA_DIR))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as tmp_file:
            json.dump(payload, tmp_file, indent=2)
            tmp_file.flush()
            os.fsync(tmp_file.fileno())
        os.replace(tmp_name, target_path)
    except Exception:
        if os.path.exists(tmp_name):
            os.remove(tmp_name)
        raise


def get_or_create_secret_key() -> bytes:
    """Persist a local HMAC signing key if needed for auxiliary runtime tokens."""
    with _file_lock:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        if SECRET_KEY_FILE.exists():
            key_hex = SECRET_KEY_FILE.read_text(encoding="utf-8").strip()
            if len(key_hex) >= 64:
                return bytes.fromhex(key_hex)
        new_key = secrets.token_bytes(32)
        SECRET_KEY_FILE.write_text(new_key.hex(), encoding="utf-8")
        return new_key


def save_pending_profile(user_id: str, profile_fields: Dict[str, str]) -> None:
    """Temporarily stage security question/answer hash when Supabase signup awaits email confirmation."""
    if not user_id:
        return
    with _file_lock:
        ensure_data_dir()
        pending: Dict[str, Dict[str, str]] = {}
        if PENDING_PROFILES_FILE.exists():
            raw = PENDING_PROFILES_FILE.read_text(encoding="utf-8").strip()
            if raw:
                loaded = json.loads(raw)
                if isinstance(loaded, dict):
                    pending = loaded
        pending[user_id] = profile_fields
        _atomic_write_json(PENDING_PROFILES_FILE, pending)


def pop_pending_profile(user_id: str) -> Optional[Dict[str, str]]:
    """Retrieve and clear any staged security profile data on first confirmed login."""
    if not user_id:
        return None
    with _file_lock:
        if not PENDING_PROFILES_FILE.exists():
            return None
        raw = PENDING_PROFILES_FILE.read_text(encoding="utf-8").strip()
        if not raw:
            return None
        loaded = json.loads(raw)
        if not isinstance(loaded, dict) or user_id not in loaded:
            return None
        entry = loaded.pop(user_id)
        _atomic_write_json(PENDING_PROFILES_FILE, loaded)
        return entry


def revoke_jti(jti: str, exp: int) -> None:
    """Persist a revoked session token identifier until expiration so logout survives restarts."""
    if not jti:
        return
    now = int(time.time())
    with _file_lock:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        revoked: Dict[str, int] = {}
        if REVOKED_TOKENS_FILE.exists():
            raw = REVOKED_TOKENS_FILE.read_text(encoding="utf-8").strip()
            if raw:
                loaded = json.loads(raw)
                if isinstance(loaded, dict):
                    revoked = {k: int(v) for k, v in loaded.items() if int(v) >= now}
        revoked[jti] = int(exp)
        _atomic_write_json(REVOKED_TOKENS_FILE, revoked)


def is_jti_revoked(jti: str) -> bool:
    """Return True if a session token identifier has been revoked via logout."""
    if not jti:
        return True
    with _file_lock:
        if not REVOKED_TOKENS_FILE.exists():
            return False
        raw = REVOKED_TOKENS_FILE.read_text(encoding="utf-8").strip()
        if not raw:
            return False
        loaded = json.loads(raw)
        return isinstance(loaded, dict) and jti in loaded

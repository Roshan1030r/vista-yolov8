import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from .supabase_client import (
    SupabaseError,
    rest_delete,
    rest_insert,
    rest_select,
    rest_update,
)

BACKEND_DIR = Path(__file__).resolve().parent
DATA_DIR = BACKEND_DIR / "data"
EVIDENCE_DIR = DATA_DIR / "evidence"
PHOTOS_DIR = DATA_DIR / "photos"
RECORDINGS_DIR = DATA_DIR / "recordings"
MODELS_DIR = BACKEND_DIR / "models"

_settings_cache_lock = threading.Lock()
_settings_cache: Dict[str, Tuple[float, Dict[str, Any]]] = {}
_workspace_lock = threading.Lock()
_initialized_users: set = set()

DEFAULT_SETTINGS: Dict[str, str] = {
    "detection_mode": "auto",
    "model_path": "backend/models/hemletYoloV8_100epochs.pt",
    "confidence_threshold": "0.38",
    "cooldown_seconds": "30",
    "confirm_frames": "2",
    "notifications_enabled": "true",
    "sound_alerts_enabled": "true",
    "helmet_class_names": "helmet,hardhat,with_helmet,with helmet,safety_helmet,helmet detected,helmet_detected",
    "no_helmet_class_names": "no_helmet,no-helmet,without_helmet,without helmet,no_hardhat,no helmet,no helmet detected,no_helmet_detected,head",
}


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def init_database() -> None:
    """Ensure local model weights and temporary media directories exist."""
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    RECORDINGS_DIR.mkdir(parents=True, exist_ok=True)


def _format_settings_dict(raw: Dict[str, str]) -> Dict[str, Any]:
    merged = dict(DEFAULT_SETTINGS)
    merged.update({k: str(v) for k, v in raw.items() if k in DEFAULT_SETTINGS})
    return {
        "detection_mode": merged["detection_mode"],
        "model_path": merged["model_path"],
        "confidence_threshold": float(merged["confidence_threshold"]),
        "cooldown_seconds": int(float(merged["cooldown_seconds"])),
        "confirm_frames": int(float(merged["confirm_frames"])),
        "notifications_enabled": merged["notifications_enabled"].lower() == "true",
        "sound_alerts_enabled": merged["sound_alerts_enabled"].lower() == "true",
        "helmet_class_names": merged["helmet_class_names"],
        "no_helmet_class_names": merged["no_helmet_class_names"],
    }


def _cache_key(user_id: Optional[str]) -> str:
    return user_id or "_global"


def ensure_user_workspace(user_id: str, access_token: str) -> None:
    """Seed default Primary Webcam camera and user_settings in Supabase for new users."""
    if not user_id or not access_token:
        return
    with _workspace_lock:
        if user_id in _initialized_users:
            return
        try:
            cams = rest_select(
                "cameras",
                jwt=access_token,
                params={"select": "id", "limit": "1"},
            )
            if not cams:
                now = utc_now_iso()
                rest_insert(
                    "cameras",
                    jwt=access_token,
                    payload={
                        "id": f"cam_{uuid.uuid4().hex[:10]}",
                        "user_id": user_id,
                        "name": "Primary Webcam",
                        "source_type": "browser_webcam",
                        "source_uri": "default",
                        "zone": "Local Workstation",
                        "is_active": 1,
                        "status": "disconnected",
                        "last_error": "",
                        "created_at": now,
                        "updated_at": now,
                    },
                )

            existing_settings = rest_select(
                "user_settings",
                jwt=access_token,
                params={"select": "key"},
            )
            existing_keys = {row["key"] for row in existing_settings}
            missing = [
                {"user_id": user_id, "key": k, "value": v}
                for k, v in DEFAULT_SETTINGS.items()
                if k not in existing_keys
            ]
            if missing:
                rest_insert(
                    "user_settings",
                    jwt=access_token,
                    payload=missing,
                    upsert=True,
                    on_conflict="user_id,key",
                )
            _initialized_users.add(user_id)
        except SupabaseError:
            # Allow caller to proceed cleanly even if seeding retried next request
            pass


# ---- Settings Helpers (Supabase public.user_settings) ----

def get_all_settings(
    access_token: Optional[str] = None,
    user_id: Optional[str] = None,
) -> Dict[str, Any]:
    if not access_token:
        return _format_settings_dict({})

    ckey = _cache_key(user_id)
    now = time.time()
    with _settings_cache_lock:
        cached = _settings_cache.get(ckey)
        if cached and cached[0] > now:
            return dict(cached[1])

    raw: Dict[str, str] = {}
    try:
        rows = rest_select(
            "user_settings",
            jwt=access_token,
            params={"select": "key,value"},
        )
        raw = {str(r["key"]): str(r["value"]) for r in rows}
    except SupabaseError:
        pass

    formatted = _format_settings_dict(raw)
    with _settings_cache_lock:
        _settings_cache[ckey] = (now + 8.0, formatted)
    return dict(formatted)


def update_settings(
    updates: Dict[str, Any],
    access_token: Optional[str] = None,
    user_id: Optional[str] = None,
) -> Dict[str, Any]:
    if access_token and user_id:
        rows_to_upsert = []
        now = utc_now_iso()
        for key, val in updates.items():
            if key not in DEFAULT_SETTINGS:
                continue
            str_val = ("true" if val else "false") if isinstance(val, bool) else str(val)
            rows_to_upsert.append(
                {
                    "user_id": user_id,
                    "key": key,
                    "value": str_val,
                    "updated_at": now,
                }
            )
        if rows_to_upsert:
            rest_insert(
                "user_settings",
                jwt=access_token,
                payload=rows_to_upsert,
                upsert=True,
                on_conflict="user_id,key",
            )

    with _settings_cache_lock:
        _settings_cache.pop(_cache_key(user_id), None)
        _settings_cache.pop("_global", None)

    return get_all_settings(access_token=access_token, user_id=user_id)


# ---- Camera Helpers (Supabase public.cameras) ----

def list_cameras(access_token: Optional[str] = None) -> List[Dict[str, Any]]:
    if not access_token:
        return []
    return rest_select(
        "cameras",
        jwt=access_token,
        params={"select": "*", "order": "created_at.asc"},
    )


def get_camera(camera_id: str, access_token: Optional[str] = None) -> Optional[Dict[str, Any]]:
    if not access_token or not camera_id:
        return None
    rows = rest_select(
        "cameras",
        jwt=access_token,
        params={"id": f"eq.{camera_id}", "select": "*", "limit": "1"},
    )
    return rows[0] if rows else None


def create_camera(
    name: str,
    source_type: str,
    source_uri: str,
    zone: str,
    *,
    access_token: str,
    user_id: str,
) -> Dict[str, Any]:
    cam_id = f"cam_{uuid.uuid4().hex[:10]}"
    now = utc_now_iso()
    rows = rest_insert(
        "cameras",
        jwt=access_token,
        payload={
            "id": cam_id,
            "user_id": user_id,
            "name": name.strip(),
            "source_type": source_type,
            "source_uri": source_uri.strip(),
            "zone": zone.strip(),
            "is_active": 1,
            "status": "disconnected",
            "last_error": "",
            "created_at": now,
            "updated_at": now,
        },
    )
    return rows[0]


def update_camera(
    camera_id: str,
    fields: Dict[str, Any],
    access_token: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    if not access_token or not camera_id:
        return None
    allowed = {"name", "source_type", "source_uri", "zone", "is_active", "status", "last_error"}
    filtered = {k: v for k, v in fields.items() if k in allowed and v is not None}
    if not filtered:
        return get_camera(camera_id, access_token=access_token)
    filtered["updated_at"] = utc_now_iso()
    rows = rest_update(
        "cameras",
        jwt=access_token,
        values=filtered,
        filters={"id": f"eq.{camera_id}"},
    )
    return rows[0] if rows else None


def delete_camera(camera_id: str, access_token: Optional[str] = None) -> bool:
    if not access_token or not camera_id:
        return False
    deleted = rest_delete("cameras", jwt=access_token, filters={"id": f"eq.{camera_id}"})
    return len(deleted) > 0


# ---- Detection Events & Violations (Supabase Postgres) ----

def record_detection_event(
    camera_id: str,
    camera_name: str,
    persons_count: int,
    helmet_count: int,
    no_helmet_count: int,
    avg_confidence: float,
    *,
    access_token: Optional[str] = None,
    user_id: Optional[str] = None,
) -> None:
    if persons_count <= 0 or not access_token or not user_id:
        return
    rest_insert(
        "detection_events",
        jwt=access_token,
        payload={
            "user_id": user_id,
            "camera_id": camera_id,
            "camera_name": camera_name,
            "persons_count": int(persons_count),
            "helmet_count": int(helmet_count),
            "no_helmet_count": int(no_helmet_count),
            "avg_confidence": float(avg_confidence),
            "recorded_at": utc_now_iso(),
        },
    )


def _normalize_violation(row: Dict[str, Any]) -> Dict[str, Any]:
    out = dict(row)
    out["confidence"] = float(out.get("confidence") or 0.0)
    return out


def create_violation_record(
    camera_id: str,
    camera_name: str,
    zone: str,
    track_id: str,
    confidence: float,
    screenshot_file: str,
    storage_path: str = "",
    *,
    access_token: Optional[str] = None,
    user_id: Optional[str] = None,
) -> Dict[str, Any]:
    if not access_token or not user_id:
        raise RuntimeError("Authenticated Supabase session required to save violation.")
    vio_id = f"vio_{uuid.uuid4().hex[:12]}"
    rows = rest_insert(
        "violations",
        jwt=access_token,
        payload={
            "id": vio_id,
            "user_id": user_id,
            "camera_id": camera_id,
            "camera_name": camera_name,
            "zone": zone,
            "track_id": track_id,
            "confidence": float(confidence),
            "screenshot_file": screenshot_file,
            "storage_path": storage_path or screenshot_file,
            "status": "unreviewed",
            "detected_at": utc_now_iso(),
        },
    )
    return _normalize_violation(rows[0])


def list_violations(
    search: str = "",
    camera_id: str = "",
    status: str = "",
    date_from: str = "",
    date_to: str = "",
    limit: int = 100,
    access_token: Optional[str] = None,
) -> List[Dict[str, Any]]:
    if not access_token:
        return []
    params: Dict[str, str] = {
        "select": "*",
        "order": "detected_at.desc",
        "limit": str(max(1, min(limit, 500))),
    }
    if camera_id.strip():
        params["camera_id"] = f"eq.{camera_id.strip()}"
    if status.strip():
        params["status"] = f"eq.{status.strip()}"
    if search.strip():
        q = search.strip().replace("*", "").replace(",", " ")
        params["or"] = f"(id.ilike.*{q}*,camera_name.ilike.*{q}*,zone.ilike.*{q}*,track_id.ilike.*{q}*)"

    and_filters: List[str] = []
    if date_from.strip():
        and_filters.append(f"detected_at.gte.{date_from.strip()}")
    if date_to.strip():
        and_filters.append(f"detected_at.lte.{date_to.strip()}T23:59:59Z")
    if and_filters:
        params["and"] = f"({','.join(and_filters)})"

    rows = rest_select("violations", jwt=access_token, params=params)
    return [_normalize_violation(r) for r in rows]


def get_violation(
    violation_id: str,
    access_token: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    if not access_token or not violation_id:
        return None
    rows = rest_select(
        "violations",
        jwt=access_token,
        params={"id": f"eq.{violation_id}", "select": "*", "limit": "1"},
    )
    return _normalize_violation(rows[0]) if rows else None


def update_violation_status(
    violation_id: str,
    new_status: str,
    access_token: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    if not access_token or not violation_id:
        return None
    rows = rest_update(
        "violations",
        jwt=access_token,
        values={"status": new_status},
        filters={"id": f"eq.{violation_id}"},
    )
    return _normalize_violation(rows[0]) if rows else None


def delete_violation(
    violation_id: str,
    access_token: Optional[str] = None,
) -> Optional[str]:
    if not access_token or not violation_id:
        return None
    deleted = rest_delete("violations", jwt=access_token, filters={"id": f"eq.{violation_id}"})
    if not deleted:
        return None
    row = deleted[0]
    return str(row.get("storage_path") or row.get("screenshot_file") or "")


# ---- Captured Photos (Supabase Postgres + Storage) ----

def create_photo_record(
    camera_id: str,
    camera_name: str,
    zone: str,
    persons_detected: int,
    helmets_detected: int,
    no_helmets_detected: int,
    image_file: str,
    storage_path: str,
    *,
    access_token: str,
    user_id: str,
) -> Dict[str, Any]:
    photo_id = f"pho_{uuid.uuid4().hex[:12]}"
    rows = rest_insert(
        "photos",
        jwt=access_token,
        payload={
            "id": photo_id,
            "user_id": user_id,
            "camera_id": camera_id,
            "camera_name": camera_name,
            "zone": zone,
            "persons_detected": int(persons_detected),
            "helmets_detected": int(helmets_detected),
            "no_helmets_detected": int(no_helmets_detected),
            "image_file": image_file,
            "storage_path": storage_path,
            "captured_at": utc_now_iso(),
        },
    )
    return rows[0]


def list_photos(limit: int = 60, access_token: Optional[str] = None) -> List[Dict[str, Any]]:
    if not access_token:
        return []
    return rest_select(
        "photos",
        jwt=access_token,
        params={
            "select": "*",
            "order": "captured_at.desc",
            "limit": str(max(1, min(limit, 200))),
        },
    )


def get_photo(photo_id: str, access_token: Optional[str] = None) -> Optional[Dict[str, Any]]:
    if not access_token or not photo_id:
        return None
    rows = rest_select(
        "photos",
        jwt=access_token,
        params={"id": f"eq.{photo_id}", "select": "*", "limit": "1"},
    )
    return rows[0] if rows else None


def delete_photo(photo_id: str, access_token: Optional[str] = None) -> Optional[str]:
    if not access_token or not photo_id:
        return None
    deleted = rest_delete("photos", jwt=access_token, filters={"id": f"eq.{photo_id}"})
    if not deleted:
        return None
    row = deleted[0]
    return str(row.get("storage_path") or row.get("image_file") or "")


# ---- Notifications (Supabase public.notifications) ----

def create_notification(
    violation_id: Optional[str],
    camera_name: str,
    title: str,
    message: str,
    severity: str = "critical",
    *,
    access_token: Optional[str] = None,
    user_id: Optional[str] = None,
) -> Dict[str, Any]:
    if not access_token or not user_id:
        raise RuntimeError("Authenticated Supabase session required to save notification.")
    ntf_id = f"ntf_{uuid.uuid4().hex[:12]}"
    rows = rest_insert(
        "notifications",
        jwt=access_token,
        payload={
            "id": ntf_id,
            "user_id": user_id,
            "violation_id": violation_id,
            "camera_name": camera_name,
            "title": title,
            "message": message,
            "severity": severity,
            "is_read": False,
            "created_at": utc_now_iso(),
        },
    )
    row = dict(rows[0])
    row["is_read"] = 1 if row.get("is_read") else 0
    return row


def list_notifications(
    limit: int = 100,
    access_token: Optional[str] = None,
) -> Dict[str, Any]:
    if not access_token:
        return {"items": [], "unread_count": 0}
    rows = rest_select(
        "notifications",
        jwt=access_token,
        params={
            "select": "*",
            "order": "created_at.desc",
            "limit": str(max(1, min(limit, 200))),
        },
    )
    items = []
    unread = 0
    for r in rows:
        item = dict(r)
        is_read_bool = bool(item.get("is_read"))
        item["is_read"] = 1 if is_read_bool else 0
        if not is_read_bool:
            unread += 1
        items.append(item)
    return {"items": items, "unread_count": unread}


def mark_notification_read(ntf_id: str, access_token: Optional[str] = None) -> None:
    if not access_token or not ntf_id:
        return
    rest_update(
        "notifications",
        jwt=access_token,
        values={"is_read": True},
        filters={"id": f"eq.{ntf_id}"},
    )


def mark_all_notifications_read(access_token: Optional[str] = None) -> None:
    if not access_token:
        return
    rest_update(
        "notifications",
        jwt=access_token,
        values={"is_read": True},
        filters={"is_read": "eq.false"},
    )


def delete_notification(ntf_id: str, access_token: Optional[str] = None) -> bool:
    if not access_token or not ntf_id:
        return False
    deleted = rest_delete("notifications", jwt=access_token, filters={"id": f"eq.{ntf_id}"})
    return len(deleted) > 0


# ---- Overview & Analytics Aggregations (Supabase Postgres) ----

def _parse_iso_dt(value: str) -> datetime:
    cleaned = value.replace("Z", "+00:00")
    try:
        return datetime.fromisoformat(cleaned).astimezone(timezone.utc)
    except ValueError:
        return datetime.now(timezone.utc)


def get_overview_stats(access_token: Optional[str] = None) -> Dict[str, Any]:
    if not access_token:
        return {
            "total_persons_detected": 0,
            "helmet_detected": 0,
            "no_helmet_detected": 0,
            "total_violations": 0,
            "active_cameras": 0,
            "safety_compliance_percentage": 0.0,
            "unread_notifications": 0,
            "recent_violations": [],
        }

    events = rest_select(
        "detection_events",
        jwt=access_token,
        params={"select": "persons_count,helmet_count,no_helmet_count"},
    )
    total_persons = sum(int(e.get("persons_count") or 0) for e in events)
    helmet_detected = sum(int(e.get("helmet_count") or 0) for e in events)
    no_helmet_detected = sum(int(e.get("no_helmet_count") or 0) for e in events)

    violations = rest_select(
        "violations",
        jwt=access_token,
        params={"select": "*", "order": "detected_at.desc"},
    )
    cams = rest_select(
        "cameras",
        jwt=access_token,
        params={"select": "id,status", "status": "eq.connected"},
    )
    unread_ntfs = rest_select(
        "notifications",
        jwt=access_token,
        params={"select": "id", "is_read": "eq.false"},
    )

    compliance_pct = (
        round((helmet_detected / total_persons) * 100.0, 1) if total_persons > 0 else 0.0
    )

    return {
        "total_persons_detected": total_persons,
        "helmet_detected": helmet_detected,
        "no_helmet_detected": no_helmet_detected,
        "total_violations": len(violations),
        "active_cameras": len(cams),
        "safety_compliance_percentage": compliance_pct,
        "unread_notifications": len(unread_ntfs),
        "recent_violations": [_normalize_violation(v) for v in violations[:6]],
    }


def _bucket_label(dt: datetime, period: str) -> str:
    if period == "monthly":
        return dt.strftime("%Y-%m")
    if period == "weekly":
        return dt.strftime("%Y-W%W")
    return dt.strftime("%Y-%m-%d")


def get_analytics_summary(
    period: str = "daily",
    access_token: Optional[str] = None,
) -> Dict[str, Any]:
    now = datetime.now(timezone.utc)
    if period == "monthly":
        since_dt = now - timedelta(days=365)
    elif period == "weekly":
        since_dt = now - timedelta(days=84)
    else:
        period = "daily"
        since_dt = now - timedelta(days=14)
    since = since_dt.isoformat().replace("+00:00", "Z")

    if not access_token:
        return {
            "period": period,
            "since": since,
            "totals": {
                "total_persons_detected": 0,
                "helmet_detected": 0,
                "no_helmet_detected": 0,
                "total_violations": 0,
                "safety_compliance_percentage": 0.0,
            },
            "series": [],
            "by_camera": [],
            "violations": [],
        }

    events = rest_select(
        "detection_events",
        jwt=access_token,
        params={
            "select": "persons_count,helmet_count,no_helmet_count,recorded_at",
            "recorded_at": f"gte.{since}",
        },
    )
    violations = rest_select(
        "violations",
        jwt=access_token,
        params={
            "select": "*",
            "detected_at": f"gte.{since}",
            "order": "detected_at.desc",
            "limit": "200",
        },
    )

    total_persons = sum(int(e.get("persons_count") or 0) for e in events)
    helmet_detected = sum(int(e.get("helmet_count") or 0) for e in events)
    no_helmet_detected = sum(int(e.get("no_helmet_count") or 0) for e in events)
    total_violations = len(violations)
    compliance_pct = (
        round((helmet_detected / total_persons) * 100.0, 1) if total_persons > 0 else 0.0
    )

    buckets: Dict[str, Dict[str, int]] = {}
    for e in events:
        b = _bucket_label(_parse_iso_dt(str(e["recorded_at"])), period)
        entry = buckets.setdefault(b, {"persons": 0, "helmets": 0, "no_helmets": 0, "violations": 0})
        entry["persons"] += int(e.get("persons_count") or 0)
        entry["helmets"] += int(e.get("helmet_count") or 0)
        entry["no_helmets"] += int(e.get("no_helmet_count") or 0)

    cam_agg: Dict[str, Dict[str, Any]] = {}
    for v in violations:
        b = _bucket_label(_parse_iso_dt(str(v["detected_at"])), period)
        entry = buckets.setdefault(b, {"persons": 0, "helmets": 0, "no_helmets": 0, "violations": 0})
        entry["violations"] += 1
        if entry["persons"] == 0:
            entry["persons"] += 1
            entry["no_helmets"] += 1

        cname = str(v["camera_name"])
        ce = cam_agg.setdefault(cname, {"count": 0, "conf_sum": 0.0})
        ce["count"] += 1
        ce["conf_sum"] += float(v.get("confidence") or 0.0)

    series = []
    for label in sorted(buckets.keys()):
        bdata = buckets[label]
        p = bdata["persons"]
        h = bdata["helmets"]
        series.append(
            {
                "label": label,
                "persons": p,
                "helmets": h,
                "no_helmets": bdata["no_helmets"],
                "violations": bdata["violations"],
                "compliance_pct": round((h / p) * 100.0, 1) if p > 0 else 0.0,
            }
        )

    by_camera = sorted(
        [
            {
                "camera_name": cname,
                "violations": info["count"],
                "avg_confidence": round((info["conf_sum"] / info["count"]) * 100.0, 1),
            }
            for cname, info in cam_agg.items()
        ],
        key=lambda item: item["violations"],
        reverse=True,
    )

    return {
        "period": period,
        "since": since,
        "totals": {
            "total_persons_detected": total_persons,
            "helmet_detected": helmet_detected,
            "no_helmet_detected": no_helmet_detected,
            "total_violations": total_violations,
            "safety_compliance_percentage": compliance_pct,
        },
        "series": series,
        "by_camera": by_camera,
        "violations": [_normalize_violation(v) for v in violations],
    }


# ---- Recordings Helpers (Metadata in Supabase Postgres, clip files in local RECORDINGS_DIR) ----

def create_recording_record(
    camera_id: str,
    camera_name: str,
    zone: str,
    duration_seconds: int,
    persons_detected: int,
    helmets_detected: int,
    violations_count: int,
    video_file: str,
    *,
    access_token: str,
    user_id: str,
) -> Dict[str, Any]:
    rec_id = f"rec_{uuid.uuid4().hex[:12]}"
    rows = rest_insert(
        "recordings",
        jwt=access_token,
        payload={
            "id": rec_id,
            "user_id": user_id,
            "camera_id": camera_id,
            "camera_name": camera_name,
            "zone": zone,
            "duration_seconds": int(duration_seconds),
            "persons_detected": int(persons_detected),
            "helmets_detected": int(helmets_detected),
            "violations_count": int(violations_count),
            "video_file": video_file,
            "recorded_at": utc_now_iso(),
        },
    )
    return rows[0]


def list_recordings(limit: int = 50, access_token: Optional[str] = None) -> List[Dict[str, Any]]:
    if not access_token:
        return []
    return rest_select(
        "recordings",
        jwt=access_token,
        params={
            "select": "*",
            "order": "recorded_at.desc",
            "limit": str(max(1, min(limit, 200))),
        },
    )


def get_recording(recording_id: str, access_token: Optional[str] = None) -> Optional[Dict[str, Any]]:
    if not access_token or not recording_id:
        return None
    rows = rest_select(
        "recordings",
        jwt=access_token,
        params={"id": f"eq.{recording_id}", "select": "*", "limit": "1"},
    )
    return rows[0] if rows else None


def delete_recording(recording_id: str, access_token: Optional[str] = None) -> Optional[str]:
    if not access_token or not recording_id:
        return None
    deleted = rest_delete("recordings", jwt=access_token, filters={"id": f"eq.{recording_id}"})
    if not deleted:
        return None
    return str(deleted[0].get("video_file") or "")

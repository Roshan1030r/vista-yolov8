import asyncio
import base64
import functools
import json
import logging
import os
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

import cv2
import numpy as np
from fastapi import (
    Cookie,
    Depends,
    FastAPI,
    File,
    Form,
    Header,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
    WebSocket,
    WebSocketDisconnect,
    status,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse

from .auth import (
    REFRESH_COOKIE_NAME,
    REMEMBER_COOKIE_NAME,
    SESSION_COOKIE_NAME,
    AuthenticatedSession,
    attach_auth_cookies,
    cache_user_profile,
    clear_auth_cookies,
    extract_token,
    get_current_session,
    get_current_user,
    hash_secret,
    normalize_security_answer,
    revoke_session_token,
    utc_now_iso,
    verify_session_token,
)
from .cameras import camera_manager
from . import database
from .database import (
    create_camera,
    create_photo_record,
    create_recording_record,
    delete_camera,
    delete_notification,
    delete_photo,
    delete_recording,
    delete_violation,
    ensure_user_workspace,
    get_all_settings,
    get_analytics_summary,
    get_camera,
    get_overview_stats,
    get_photo,
    get_recording,
    get_violation,
    init_database,
    list_cameras,
    list_notifications,
    list_photos,
    list_recordings,
    list_violations,
    mark_all_notifications_read,
    mark_notification_read,
    update_camera,
    update_settings,
    update_violation_status,
)
from .models import (
    AuthResponse,
    CameraCreateRequest,
    CameraUpdateRequest,
    FrameDetectionRequest,
    LoginRequest,
    ResendConfirmationRequest,
    SettingsUpdateRequest,
    SignupRequest,
    UserPublic,
    ViolationUpdateRequest,
)
from .reports import generate_csv_report, generate_pdf_report
from .storage import ensure_data_dir, pop_pending_profile, save_pending_profile
from .supabase_client import (
    SupabaseError,
    auth_login,
    auth_refresh,
    auth_resend_confirmation,
    auth_signup,
    rest_insert,
    storage_delete_photo,
    storage_download_photo,
)
from .vision import detection_engine


@asynccontextmanager
async def lifespan(_app: FastAPI):
    ensure_data_dir()
    init_database()
    detection_engine.reload_model()
    yield
    camera_manager.stop_all()


app = FastAPI(
    title="VISTA Supabase Auth & AI Helmet Detection API",
    description="Supabase-backed authentication, Postgres telemetry & violation records, Supabase Storage photos, and real-time AI helmet detection API.",
    version="3.0.0",
    lifespan=lifespan,
)

_extra_origins = [
    origin.strip()
    for origin in os.getenv("FRONTEND_ORIGIN", "").split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
        "https://vista-eta-nine.vercel.app",
        *_extra_origins,
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(SupabaseError)
async def supabase_error_handler(_request: Request, exc: SupabaseError):
    code = exc.status_code if 400 <= exc.status_code < 600 else 502
    return JSONResponse(status_code=code, content={"detail": exc.message})


def _decode_b64_image(image_base64: str) -> Optional[np.ndarray]:
    raw_b64 = image_base64.split(",", 1)[-1] if "," in image_base64 else image_base64
    try:
        buf = base64.b64decode(raw_b64, validate=True)
        arr = np.frombuffer(buf, dtype=np.uint8)
        frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        return frame
    except Exception:
        return None


def _sync_profile_fields(
    user_id: str,
    full_name: str,
    email: str,
    security_question: str,
    security_answer_hash: str,
    access_token: str,
) -> None:
    try:
        rest_insert(
            "profiles",
            jwt=access_token,
            payload={
                "id": user_id,
                "full_name": full_name,
                "email": email.lower(),
                "security_question": security_question,
                "security_answer_hash": security_answer_hash,
                "updated_at": utc_now_iso(),
            },
            upsert=True,
            on_conflict="id",
        )
    except SupabaseError:
        pass


# ---- Health & Authentication Endpoints (Supabase Auth + Postgres Profiles) ----

@app.get("/api/health")
def health_check():
    return {"status": "ok", "service": "vista-helmet-detection", "database": "supabase"}


@app.post("/api/auth/signup", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
def signup(payload: SignupRequest, response: Response):
    if payload.password != payload.confirm_password:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Password and confirm password do not match.",
        )

    sec_hash = hash_secret(normalize_security_answer(payload.security_answer))

    try:
        res = auth_signup(
            email=payload.email,
            password=payload.password,
            full_name=payload.full_name,
        )
    except SupabaseError as exc:
        msg_lower = exc.message.lower()
        if exc.status_code in (409, 422) and ("already" in msg_lower or "exists" in msg_lower):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An account with this Gmail address already exists. Please log in instead.",
            ) from exc
        if exc.status_code == 429 or "rate limit" in msg_lower:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Supabase email signup rate limit reached. Wait a moment or disable 'Confirm email' in Supabase Auth Providers.",
            ) from exc
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=exc.message) from exc

    user_obj = res.get("user") or (res if res.get("id") else None)
    if not user_obj or not user_obj.get("id"):
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Unexpected response from Supabase Auth during signup.",
        )

    # Supabase returns empty identities[] when an email is already registered and confirmation is ON
    identities = user_obj.get("identities")
    if isinstance(identities, list) and len(identities) == 0:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this Gmail address already exists. Please log in instead.",
        )

    user_id = str(user_obj["id"])
    created_at = str(user_obj.get("created_at") or utc_now_iso())
    user_pub = UserPublic(
        id=user_id,
        full_name=payload.full_name,
        email=payload.email.lower(),
        created_at=created_at,
    )

    access_token = res.get("access_token")
    refresh_token = res.get("refresh_token")

    if access_token:
        _sync_profile_fields(
            user_id=user_id,
            full_name=payload.full_name,
            email=payload.email,
            security_question=payload.security_question,
            security_answer_hash=sec_hash,
            access_token=access_token,
        )
        ensure_user_workspace(user_id, access_token)
        cache_user_profile(user_pub)
        attach_auth_cookies(response, access_token, refresh_token, remember_me=False)
        return AuthResponse(
            message="Account created successfully.",
            user=user_pub,
            confirmation_required=False,
        )

    save_pending_profile(
        user_id,
        {
            "full_name": payload.full_name,
            "email": payload.email.lower(),
            "security_question": payload.security_question,
            "security_answer_hash": sec_hash,
        },
    )
    return AuthResponse(
        message="Account created in Supabase. Please check your Gmail inbox and confirm the verification link before logging in.",
        user=user_pub,
        confirmation_required=True,
    )


@app.post("/api/auth/login", response_model=AuthResponse)
def login(payload: LoginRequest, response: Response):
    try:
        res = auth_login(email=payload.email, password=payload.password)
    except SupabaseError as exc:
        msg_lower = exc.message.lower()
        if "email not confirmed" in msg_lower:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Please confirm your Gmail address via the verification email sent by Supabase before logging in.",
            ) from exc
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Gmail address or password. Please check your credentials and try again.",
        ) from exc

    access_token = res.get("access_token")
    refresh_token = res.get("refresh_token")
    user_obj = res.get("user") or {}
    if not access_token or not user_obj.get("id"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication failed. Please check your credentials and try again.",
        )

    user_id = str(user_obj["id"])
    meta = user_obj.get("user_metadata") or {}
    full_name = str(meta.get("full_name") or payload.email.split("@")[0])
    created_at = str(user_obj.get("created_at") or utc_now_iso())

    pending = pop_pending_profile(user_id)
    if pending:
        _sync_profile_fields(
            user_id=user_id,
            full_name=pending.get("full_name", full_name),
            email=pending.get("email", payload.email),
            security_question=pending.get("security_question", ""),
            security_answer_hash=pending.get("security_answer_hash", ""),
            access_token=access_token,
        )
        full_name = pending.get("full_name", full_name)

    ensure_user_workspace(user_id, access_token)

    user_pub = UserPublic(
        id=user_id,
        full_name=full_name,
        email=str(user_obj.get("email") or payload.email).lower(),
        created_at=created_at,
    )
    cache_user_profile(user_pub)
    attach_auth_cookies(response, access_token, refresh_token, remember_me=payload.remember_me)

    return AuthResponse(
        message="Authentication successful.",
        user=user_pub,
        confirmation_required=False,
    )


@app.post("/api/auth/resend")
def resend_confirmation(payload: ResendConfirmationRequest):
    try:
        auth_resend_confirmation(payload.email)
    except SupabaseError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=exc.message) from exc
    return {"message": f"Verification email resent to {payload.email}."}


@app.post("/api/auth/logout")
def logout(
    response: Response,
    vista_session: Optional[str] = Cookie(default=None, alias=SESSION_COOKIE_NAME),
    authorization: Optional[str] = Header(default=None),
):
    token = extract_token(vista_session=vista_session, authorization=authorization)
    revoke_session_token(token)
    clear_auth_cookies(response)
    return {"message": "Logged out successfully."}


@app.get("/api/auth/me")
def get_me(current_user: UserPublic = Depends(get_current_user)):
    return {"user": current_user}


@app.get("/api/dashboard/session")
def dashboard_session(current_user: UserPublic = Depends(get_current_user)):
    return {"authenticated": True, "user": current_user}


# ---- Dashboard Overview ----

@app.get("/api/dashboard/overview")
def dashboard_overview(session: AuthenticatedSession = Depends(get_current_session)):
    ensure_user_workspace(session.user.id, session.access_token)
    stats = get_overview_stats(access_token=session.access_token)
    stats["model_status"] = detection_engine.get_model_status(
        access_token=session.access_token,
        user_id=session.user.id,
    )
    return stats


# ---- YOLO Helmet Model & Frame Inference ----

@app.get("/api/detection/model-status")
def model_status(session: AuthenticatedSession = Depends(get_current_session)):
    return detection_engine.get_model_status(
        access_token=session.access_token,
        user_id=session.user.id,
    )


@app.post("/api/detection/model/reload")
def reload_model(session: AuthenticatedSession = Depends(get_current_session)):
    return detection_engine.reload_model(
        access_token=session.access_token,
        user_id=session.user.id,
    )


@app.post("/api/detection/model/upload")
async def upload_model_weights(
    file: UploadFile = File(...),
    session: AuthenticatedSession = Depends(get_current_session),
):
    safe_name = Path(file.filename or "").name
    if not safe_name.lower().endswith(".pt"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only PyTorch/Ultralytics '.pt' weight files are supported.",
        )

    database.MODELS_DIR.mkdir(parents=True, exist_ok=True)
    target_path = database.MODELS_DIR / safe_name
    max_bytes = 300 * 1024 * 1024
    written = 0

    try:
        with target_path.open("wb") as out_file:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                written += len(chunk)
                if written > max_bytes:
                    raise HTTPException(
                        status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                        detail="Model file exceeds 300 MB upload limit.",
                    )
                out_file.write(chunk)
    except HTTPException:
        if target_path.exists():
            target_path.unlink()
        raise
    except Exception as exc:
        if target_path.exists():
            target_path.unlink()
        raise HTTPException(status_code=500, detail=f"Failed to save model file: {exc}") from exc

    rel_path = f"backend/models/{safe_name}"
    update_settings(
        {"model_path": rel_path},
        access_token=session.access_token,
        user_id=session.user.id,
    )
    status_info = detection_engine.reload_model(
        access_token=session.access_token,
        user_id=session.user.id,
    )
    return {"uploaded_file": rel_path, "model_status": status_info}


@app.post("/api/detection/frame")
def detect_single_frame(
    payload: FrameDetectionRequest,
    session: AuthenticatedSession = Depends(get_current_session),
):
    frame = _decode_b64_image(payload.image_base64)
    if frame is None:
        raise HTTPException(status_code=400, detail="Invalid or unreadable image frame.")
    return detection_engine.process_frame(
        frame,
        camera_id=payload.camera_id,
        camera_name=payload.camera_name,
        zone=payload.zone,
        user_id=session.user.id,
        access_token=session.access_token,
    )


@app.websocket("/api/ws/detect")
async def websocket_detect(websocket: WebSocket):
    token = websocket.query_params.get("token") or websocket.cookies.get(SESSION_COOKIE_NAME)
    claims = verify_session_token(token or "")

    if not claims:
        refresh_tok = websocket.cookies.get(REFRESH_COOKIE_NAME)
        if refresh_tok:
            try:
                refreshed = auth_refresh(refresh_tok)
                new_tok = refreshed.get("access_token")
                if new_tok:
                    claims = verify_session_token(new_tok)
                    if claims:
                        token = new_tok
            except SupabaseError:
                claims = None

    if not claims or not claims.get("sub") or not token:
        await websocket.close(code=1008)
        return

    user_id = str(claims["sub"])
    await websocket.accept()
    loop = asyncio.get_running_loop()
    try:
        while True:
            raw_msg = await websocket.receive_text()
            data = json.loads(raw_msg)
            camera_id = str(data.get("camera_id") or "cam_browser_default")
            camera_name = str(data.get("camera_name") or "Primary Webcam")
            zone = str(data.get("zone") or "Local Workstation")
            image_b64 = str(data.get("image_base64") or "")

            frame = _decode_b64_image(image_b64)
            if frame is None:
                await websocket.send_json({"error": "Invalid image frame"})
                continue

            fn = functools.partial(
                detection_engine.process_frame,
                frame,
                camera_id,
                camera_name,
                zone,
                user_id=user_id,
                access_token=token,
            )
            result = await loop.run_in_executor(None, fn)
            await websocket.send_json(result)
    except WebSocketDisconnect:
        return
    except Exception as exc:
        logging.exception("WebSocket detection loop error: %s", exc)
        try:
            await websocket.close(code=1011)
        except Exception:
            pass


# ---- Camera Management & Backend Streams ----

@app.get("/api/cameras")
def get_cameras(session: AuthenticatedSession = Depends(get_current_session)):
    ensure_user_workspace(session.user.id, session.access_token)
    return {"cameras": list_cameras(access_token=session.access_token)}


@app.post("/api/cameras", status_code=status.HTTP_201_CREATED)
def add_camera(
    payload: CameraCreateRequest,
    session: AuthenticatedSession = Depends(get_current_session),
):
    cam = create_camera(
        name=payload.name,
        source_type=payload.source_type,
        source_uri=payload.source_uri,
        zone=payload.zone,
        access_token=session.access_token,
        user_id=session.user.id,
    )
    return {"camera": cam}


@app.put("/api/cameras/{camera_id}")
def edit_camera(
    camera_id: str,
    payload: CameraUpdateRequest,
    session: AuthenticatedSession = Depends(get_current_session),
):
    existing = get_camera(camera_id, access_token=session.access_token)
    if not existing:
        raise HTTPException(status_code=404, detail="Camera not found.")
    updated = update_camera(
        camera_id,
        payload.model_dump(),
        access_token=session.access_token,
    )
    return {"camera": updated}


@app.delete("/api/cameras/{camera_id}")
def remove_camera(
    camera_id: str,
    session: AuthenticatedSession = Depends(get_current_session),
):
    camera_manager.disconnect_camera(camera_id, access_token=session.access_token)
    if not delete_camera(camera_id, access_token=session.access_token):
        raise HTTPException(status_code=404, detail="Camera not found.")
    return {"deleted": True}


@app.post("/api/cameras/{camera_id}/connect")
def connect_camera_route(
    camera_id: str,
    session: AuthenticatedSession = Depends(get_current_session),
):
    ok, msg = camera_manager.connect_camera(
        camera_id,
        access_token=session.access_token,
        user_id=session.user.id,
    )
    cam = get_camera(camera_id, access_token=session.access_token)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    return {"connected": True, "message": msg, "camera": cam}


@app.post("/api/cameras/{camera_id}/disconnect")
def disconnect_camera_route(
    camera_id: str,
    session: AuthenticatedSession = Depends(get_current_session),
):
    camera_manager.disconnect_camera(camera_id, access_token=session.access_token)
    return {"connected": False, "camera": get_camera(camera_id, access_token=session.access_token)}


@app.post("/api/cameras/{camera_id}/detection/start")
def start_camera_detection(
    camera_id: str,
    session: AuthenticatedSession = Depends(get_current_session),
):
    model_info = detection_engine.get_model_status(
        access_token=session.access_token,
        user_id=session.user.id,
    )
    if not model_info["ready"]:
        raise HTTPException(status_code=409, detail=model_info["error_detail"])
    cam = get_camera(camera_id, access_token=session.access_token)
    if not cam:
        raise HTTPException(status_code=404, detail="Camera not found.")
    if cam["source_type"] != "browser_webcam":
        if not camera_manager.set_detection(
            camera_id,
            True,
            access_token=session.access_token,
            user_id=session.user.id,
        ):
            raise HTTPException(status_code=400, detail="Connect the camera before starting detection.")
    return {"detecting": True, "camera_id": camera_id}


@app.post("/api/cameras/{camera_id}/detection/stop")
def stop_camera_detection(
    camera_id: str,
    session: AuthenticatedSession = Depends(get_current_session),
):
    camera_manager.set_detection(camera_id, False, access_token=session.access_token, user_id=session.user.id)
    return {"detecting": False, "camera_id": camera_id}


@app.get("/api/cameras/{camera_id}/telemetry")
def camera_telemetry(
    camera_id: str,
    _session: AuthenticatedSession = Depends(get_current_session),
):
    worker = camera_manager.get_worker(camera_id)
    if not worker:
        return {"connected": False, "persons": 0, "helmets": 0, "no_helmets": 0, "inference_ms": 0.0}
    data = worker.get_telemetry()
    data["connected"] = True
    data["detecting"] = worker.detecting
    return data


@app.get("/api/cameras/{camera_id}/stream")
async def camera_mjpeg_stream(
    camera_id: str,
    _session: AuthenticatedSession = Depends(get_current_session),
):
    worker = camera_manager.get_worker(camera_id)
    if not worker:
        raise HTTPException(status_code=404, detail="No active OpenCV camera stream for this camera.")

    async def frame_generator():
        while True:
            w = camera_manager.get_worker(camera_id)
            if not w:
                break
            jpg = w.get_latest_jpeg()
            if jpg:
                yield (
                    b"--frame\r\n"
                    b"Content-Type: image/jpeg\r\n\r\n" + jpg + b"\r\n"
                )
            await asyncio.sleep(0.04)

    return StreamingResponse(
        frame_generator(),
        media_type="multipart/x-mixed-replace; boundary=frame",
    )


# ---- Violation Management (Supabase Postgres + Storage Photos) ----

@app.get("/api/violations")
def get_violations(
    search: str = Query(default=""),
    camera_id: str = Query(default=""),
    status_filter: str = Query(default="", alias="status"),
    date_from: str = Query(default=""),
    date_to: str = Query(default=""),
    limit: int = Query(default=100, ge=1, le=500),
    session: AuthenticatedSession = Depends(get_current_session),
):
    items = list_violations(
        search=search,
        camera_id=camera_id,
        status=status_filter,
        date_from=date_from,
        date_to=date_to,
        limit=limit,
        access_token=session.access_token,
    )
    return {"violations": items}


@app.get("/api/violations/{violation_id}/image")
def get_violation_image(
    violation_id: str,
    download: bool = Query(default=False),
    session: AuthenticatedSession = Depends(get_current_session),
):
    vio = get_violation(violation_id, access_token=session.access_token)
    if not vio:
        raise HTTPException(status_code=404, detail="Violation not found.")
    storage_path = str(vio.get("storage_path") or f"{session.user.id}/evidence/{Path(vio['screenshot_file']).name}")
    safe_filename = Path(vio.get("screenshot_file") or "evidence.jpg").name
    try:
        img_bytes, ctype = storage_download_photo(session.access_token, storage_path)
    except SupabaseError as exc:
        raise HTTPException(status_code=404, detail="Evidence screenshot missing from Supabase Storage.") from exc

    headers = {}
    if download:
        headers["Content-Disposition"] = f'attachment; filename="{safe_filename}"'
    return Response(content=img_bytes, media_type=ctype, headers=headers)


@app.patch("/api/violations/{violation_id}")
def patch_violation(
    violation_id: str,
    payload: ViolationUpdateRequest,
    session: AuthenticatedSession = Depends(get_current_session),
):
    updated = update_violation_status(
        violation_id,
        payload.status,
        access_token=session.access_token,
    )
    if not updated:
        raise HTTPException(status_code=404, detail="Violation not found.")
    return {"violation": updated}


@app.delete("/api/violations/{violation_id}")
def remove_violation(
    violation_id: str,
    session: AuthenticatedSession = Depends(get_current_session),
):
    storage_path = delete_violation(violation_id, access_token=session.access_token)
    if storage_path is None:
        raise HTTPException(status_code=404, detail="Violation not found.")
    if storage_path:
        storage_delete_photo(session.access_token, storage_path)
    return {"deleted": True}


# ---- Captured Photos Management (Supabase Storage vista-photos + Postgres) ----

@app.get("/api/photos")
def get_photos(session: AuthenticatedSession = Depends(get_current_session)):
    return {"photos": list_photos(access_token=session.access_token)}


@app.post("/api/photos/capture", status_code=status.HTTP_201_CREATED)
def capture_photo_snapshot(
    payload: FrameDetectionRequest,
    session: AuthenticatedSession = Depends(get_current_session),
):
    frame = _decode_b64_image(payload.image_base64)
    if frame is None:
        raise HTTPException(status_code=400, detail="Invalid or unreadable image frame.")

    snap = detection_engine.save_photo_snapshot(
        frame=frame,
        camera_id=payload.camera_id,
        camera_name=payload.camera_name,
        zone=payload.zone,
        user_id=session.user.id,
        access_token=session.access_token,
    )
    photo = create_photo_record(
        camera_id=payload.camera_id,
        camera_name=payload.camera_name,
        zone=payload.zone,
        persons_detected=snap["persons"],
        helmets_detected=snap["helmets"],
        no_helmets_detected=snap["no_helmets"],
        image_file=snap["filename"],
        storage_path=snap["storage_path"],
        access_token=session.access_token,
        user_id=session.user.id,
    )
    return {
        "photo": photo,
        "detection": {
            "persons": snap["persons"],
            "helmets": snap["helmets"],
            "no_helmets": snap["no_helmets"],
            "inference_ms": snap["inference_ms"],
            "detections": snap["detections"],
        },
    }


@app.get("/api/photos/{photo_id}/image")
def get_photo_image(
    photo_id: str,
    download: bool = Query(default=False),
    session: AuthenticatedSession = Depends(get_current_session),
):
    photo = get_photo(photo_id, access_token=session.access_token)
    if not photo:
        raise HTTPException(status_code=404, detail="Captured photo not found.")
    storage_path = str(photo.get("storage_path") or f"{session.user.id}/photos/{Path(photo['image_file']).name}")
    safe_file = Path(photo.get("image_file") or "photo.jpg").name
    try:
        img_bytes, ctype = storage_download_photo(session.access_token, storage_path)
    except SupabaseError as exc:
        raise HTTPException(status_code=404, detail="Captured photo missing from Supabase Storage.") from exc

    headers = {}
    if download:
        headers["Content-Disposition"] = f'attachment; filename="{safe_file}"'
    return Response(content=img_bytes, media_type=ctype, headers=headers)


@app.delete("/api/photos/{photo_id}")
def remove_photo(
    photo_id: str,
    session: AuthenticatedSession = Depends(get_current_session),
):
    storage_path = delete_photo(photo_id, access_token=session.access_token)
    if storage_path is None:
        raise HTTPException(status_code=404, detail="Captured photo not found.")
    if storage_path:
        storage_delete_photo(session.access_token, storage_path)
    return {"deleted": True}


# ---- Reports & Analytics ----

@app.get("/api/analytics/summary")
def analytics_summary(
    period: str = Query(default="daily", pattern="^(daily|weekly|monthly)$"),
    session: AuthenticatedSession = Depends(get_current_session),
):
    return get_analytics_summary(period=period, access_token=session.access_token)


@app.get("/api/reports/export/csv")
def export_csv_report(
    period: str = Query(default="daily", pattern="^(daily|weekly|monthly)$"),
    session: AuthenticatedSession = Depends(get_current_session),
):
    summary = get_analytics_summary(period=period, access_token=session.access_token)
    csv_text = generate_csv_report(summary)
    return Response(
        content=csv_text,
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="vista_helmet_report_{period}.csv"'
        },
    )


@app.get("/api/reports/export/pdf")
def export_pdf_report(
    period: str = Query(default="daily", pattern="^(daily|weekly|monthly)$"),
    session: AuthenticatedSession = Depends(get_current_session),
):
    summary = get_analytics_summary(period=period, access_token=session.access_token)
    pdf_bytes = generate_pdf_report(
        summary,
        generated_by=f"{session.user.full_name} ({session.user.email})",
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="vista_helmet_report_{period}.pdf"'
        },
    )


# ---- Notifications ----

@app.get("/api/notifications")
def get_notifications(session: AuthenticatedSession = Depends(get_current_session)):
    return list_notifications(access_token=session.access_token)


@app.post("/api/notifications/{ntf_id}/read")
def read_notification(
    ntf_id: str,
    session: AuthenticatedSession = Depends(get_current_session),
):
    mark_notification_read(ntf_id, access_token=session.access_token)
    return {"ok": True}


@app.post("/api/notifications/read-all")
def read_all_notifications(session: AuthenticatedSession = Depends(get_current_session)):
    mark_all_notifications_read(access_token=session.access_token)
    return {"ok": True}


@app.delete("/api/notifications/{ntf_id}")
def remove_notification(
    ntf_id: str,
    session: AuthenticatedSession = Depends(get_current_session),
):
    if not delete_notification(ntf_id, access_token=session.access_token):
        raise HTTPException(status_code=404, detail="Notification not found.")
    return {"deleted": True}


# ---- Settings ----

@app.get("/api/settings")
def read_settings(session: AuthenticatedSession = Depends(get_current_session)):
    ensure_user_workspace(session.user.id, session.access_token)
    return {
        "settings": get_all_settings(
            access_token=session.access_token,
            user_id=session.user.id,
        ),
        "model_status": detection_engine.get_model_status(
            access_token=session.access_token,
            user_id=session.user.id,
        ),
    }


@app.put("/api/settings")
def save_settings(
    payload: SettingsUpdateRequest,
    session: AuthenticatedSession = Depends(get_current_session),
):
    prev_settings = get_all_settings(
        access_token=session.access_token,
        user_id=session.user.id,
    )
    updates = {k: v for k, v in payload.model_dump().items() if v is not None}
    updated = update_settings(
        updates,
        access_token=session.access_token,
        user_id=session.user.id,
    )
    if (
        "model_path" in updates and updates["model_path"] != prev_settings["model_path"]
    ) or "helmet_class_names" in updates or "no_helmet_class_names" in updates or "detection_mode" in updates:
        model_info = detection_engine.reload_model(
            access_token=session.access_token,
            user_id=session.user.id,
        )
    else:
        model_info = detection_engine.get_model_status(
            access_token=session.access_token,
            user_id=session.user.id,
        )

    return {"settings": updated, "model_status": model_info}


# ---- Recorded Footage Management (Metadata in Supabase Postgres) ----

@app.get("/api/recordings")
def get_recordings(session: AuthenticatedSession = Depends(get_current_session)):
    return {"recordings": list_recordings(access_token=session.access_token)}


@app.post("/api/recordings/upload", status_code=status.HTTP_201_CREATED)
async def upload_recording(
    file: UploadFile = File(...),
    camera_id: str = Form("cam_browser_default"),
    camera_name: str = Form("Primary Webcam"),
    zone: str = Form("Local Workstation"),
    duration_seconds: int = Form(60),
    persons_detected: int = Form(0),
    helmets_detected: int = Form(0),
    violations_count: int = Form(0),
    session: AuthenticatedSession = Depends(get_current_session),
):
    ext = Path(file.filename or "clip.webm").suffix.lower()
    if ext not in (".webm", ".mp4", ".avi", ".mkv"):
        raise HTTPException(status_code=400, detail="Unsupported recording video format.")

    database.RECORDINGS_DIR.mkdir(parents=True, exist_ok=True)
    safe_filename = f"vista_rec_{int(time.time())}_{uuid.uuid4().hex[:8]}{ext}"
    out_path = database.RECORDINGS_DIR / safe_filename

    max_bytes = 250 * 1024 * 1024
    written = 0
    try:
        with out_path.open("wb") as f_out:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                written += len(chunk)
                if written > max_bytes:
                    raise HTTPException(status_code=413, detail="Recording exceeds 250 MB limit.")
                f_out.write(chunk)
    except HTTPException:
        if out_path.exists():
            out_path.unlink()
        raise
    except Exception as exc:
        if out_path.exists():
            out_path.unlink()
        raise HTTPException(status_code=500, detail=f"Failed to save recording: {exc}") from exc

    rec = create_recording_record(
        camera_id=camera_id,
        camera_name=camera_name,
        zone=zone,
        duration_seconds=max(1, duration_seconds),
        persons_detected=persons_detected,
        helmets_detected=helmets_detected,
        violations_count=violations_count,
        video_file=safe_filename,
        access_token=session.access_token,
        user_id=session.user.id,
    )
    return {"recording": rec}


@app.get("/api/recordings/{recording_id}/video")
def get_recording_video(
    recording_id: str,
    download: bool = Query(default=False),
    session: AuthenticatedSession = Depends(get_current_session),
):
    rec = get_recording(recording_id, access_token=session.access_token)
    if not rec:
        raise HTTPException(status_code=404, detail="Recording not found.")
    safe_file = Path(rec["video_file"]).name
    file_path = database.RECORDINGS_DIR / safe_file
    if not file_path.exists():
        raise HTTPException(status_code=404, detail="Recording video file not found.")

    ext = file_path.suffix.lower()
    media_type = "video/mp4" if ext == ".mp4" else "video/webm"
    headers = {}
    if download:
        headers["Content-Disposition"] = f'attachment; filename="{safe_file}"'
    return FileResponse(str(file_path), media_type=media_type, headers=headers)


@app.delete("/api/recordings/{recording_id}")
def remove_recording(
    recording_id: str,
    session: AuthenticatedSession = Depends(get_current_session),
):
    filename = delete_recording(recording_id, access_token=session.access_token)
    if filename is None:
        raise HTTPException(status_code=404, detail="Recording not found.")
    file_path = database.RECORDINGS_DIR / Path(filename).name
    if file_path.exists():
        file_path.unlink()
    return {"deleted": True}

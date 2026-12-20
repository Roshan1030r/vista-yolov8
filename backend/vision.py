import math
import os
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np

from .database import (
    MODELS_DIR,
    create_notification,
    create_violation_record,
    get_all_settings,
    record_detection_event,
)
from .supabase_client import storage_upload_photo

PROJECT_ROOT = Path(__file__).resolve().parent.parent
ULTRALYTICS_CFG_DIR = Path(__file__).resolve().parent / "data" / "ultralytics"
ULTRALYTICS_CFG_DIR.mkdir(parents=True, exist_ok=True)
os.environ.setdefault("YOLO_CONFIG_DIR", str(ULTRALYTICS_CFG_DIR))

from ultralytics import YOLO  # noqa: E402


def _parse_class_set(csv_value: str) -> set:
    return {item.strip().lower() for item in csv_value.split(",") if item.strip()}


def _box_iou(a: Tuple[float, float, float, float], b: Tuple[float, float, float, float]) -> float:
    ax1, ay1, ax2, ay2 = a
    bx1, by1, bx2, by2 = b
    ix1, iy1 = max(ax1, bx1), max(ay1, by1)
    ix2, iy2 = min(ax2, bx2), min(ay2, by2)
    iw, ih = max(0.0, ix2 - ix1), max(0.0, iy2 - iy1)
    inter = iw * ih
    if inter <= 0.0:
        return 0.0
    area_a = max(1e-6, (ax2 - ax1) * (ay2 - ay1))
    area_b = max(1e-6, (bx2 - bx1) * (by2 - by1))
    return inter / (area_a + area_b - inter)


class CameraObjectTracker:
    """Deterministic IoU + centroid tracker per camera with confirmation and cooldown windows."""

    def __init__(self, iou_threshold: float = 0.28, max_missed_seconds: float = 2.5):
        self.iou_threshold = iou_threshold
        self.max_missed_seconds = max_missed_seconds
        self.next_id = 1
        self.tracks: Dict[str, Dict[str, Any]] = {}
        self.recent_violation_zones: List[Tuple[float, Tuple[float, float, float, float]]] = []

    def assign_uncertain_tracks(
        self,
        head_boxes: List[Tuple[float, float, float, float]],
        now: float,
        reason: str = "Trained YOLOv8 weights not loaded",
    ) -> List[Dict[str, Any]]:
        """
        Match real detected head bounding boxes to active tracks and label them
        honestly as 'Uncertain' (Yellow) when trained YOLOv8 .pt weights are unavailable.
        """
        stale_keys = [
            tid for tid, t in self.tracks.items() if now - t["last_seen"] > self.max_missed_seconds
        ]
        for tid in stale_keys:
            del self.tracks[tid]

        used_tids = set()
        results: List[Dict[str, Any]] = []

        for box in head_boxes:
            best_tid = self._match_track(box, used_tids)
            if best_tid is None:
                best_tid = f"TRK-{self.next_id}"
                self.next_id += 1
                self.tracks[best_tid] = {
                    "box": box,
                    "last_seen": now,
                    "consecutive_violation": 0,
                    "last_violation_logged": 0.0,
                    "counted_as_person": False,
                    "counted_state": None,
                }
            used_tids.add(best_tid)
            results.append(
                {
                    "x1": box[0],
                    "y1": box[1],
                    "x2": box[2],
                    "y2": box[3],
                    "status": "uncertain",
                    "label": "Uncertain",
                    "raw_class": "uncertain",
                    "is_violation": False,
                    "is_uncertain": True,
                    "confidence": 0.0,
                    "confidence_pct": 0.0,
                    "reason": reason,
                    "_prematched_tid": best_tid,
                }
            )
        return results

    def _match_track(
        self,
        box: Tuple[float, float, float, float],
        excluded_tids: set,
    ) -> Optional[str]:
        best_tid = None
        best_score = 0.0
        for tid, track in self.tracks.items():
            if tid in excluded_tids:
                continue
            iou = _box_iou(box, track["box"])
            if iou >= self.iou_threshold and iou > best_score:
                best_score = iou
                best_tid = tid

        if best_tid is None:
            cx, cy = (box[0] + box[2]) / 2.0, (box[1] + box[3]) / 2.0
            best_dist = 0.16
            for tid, track in self.tracks.items():
                if tid in excluded_tids:
                    continue
                tcx = (track["box"][0] + track["box"][2]) / 2.0
                tcy = (track["box"][1] + track["box"][3]) / 2.0
                dist = math.hypot(cx - tcx, cy - tcy)
                if dist < best_dist:
                    best_dist = dist
                    best_tid = tid
        return best_tid

    def update(
        self,
        detections: List[Dict[str, Any]],
        now: float,
        cooldown_seconds: int,
    ) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
        """Match detections to tracks and return (annotated_detections, new_unique_tracks_to_log)."""
        stale_keys = [
            tid for tid, t in self.tracks.items() if now - t["last_seen"] > self.max_missed_seconds
        ]
        for tid in stale_keys:
            del self.tracks[tid]

        self.recent_violation_zones = [
            (ts, box) for ts, box in self.recent_violation_zones if now - ts < cooldown_seconds
        ]

        matched_tracks = set()
        new_event_tracks: List[Dict[str, Any]] = []

        for det in detections:
            box = (det["x1"], det["y1"], det["x2"], det["y2"])
            prematched = det.pop("_prematched_tid", None)
            best_tid = (
                prematched
                if prematched and prematched in self.tracks and prematched not in matched_tracks
                else self._match_track(box, matched_tracks)
            )

            if best_tid is None:
                best_tid = f"TRK-{self.next_id}"
                self.next_id += 1
                self.tracks[best_tid] = {
                    "box": box,
                    "last_seen": now,
                    "consecutive_violation": 1 if det["is_violation"] else 0,
                    "last_violation_logged": 0.0,
                    "counted_as_person": False,
                    "counted_state": None,
                }
            else:
                track = self.tracks[best_tid]
                track["box"] = box
                track["last_seen"] = now
                if det["is_violation"]:
                    track["consecutive_violation"] += 1
                else:
                    track["consecutive_violation"] = 0

            matched_tracks.add(best_tid)
            track = self.tracks[best_tid]
            det["track_id"] = best_tid
            det["consecutive_violation"] = track["consecutive_violation"]

            if not det.get("is_uncertain"):
                state_label = "no_helmet" if det["is_violation"] else "helmet"
                if not track["counted_as_person"] or (
                    track["counted_state"] != state_label and state_label == "no_helmet"
                ):
                    track["counted_as_person"] = True
                    track["counted_state"] = state_label
                    new_event_tracks.append(det)

        return detections, new_event_tracks

    def can_trigger_violation(
        self,
        track_id: str,
        box: Tuple[float, float, float, float],
        now: float,
        cooldown_seconds: int,
    ) -> bool:
        track = self.tracks.get(track_id)
        if not track:
            return False
        if now - track["last_violation_logged"] < cooldown_seconds:
            return False
        for ts, prev_box in self.recent_violation_zones:
            if now - ts < cooldown_seconds and _box_iou(box, prev_box) > 0.45:
                return False
        return True

    def mark_violation_logged(
        self,
        track_id: str,
        box: Tuple[float, float, float, float],
        now: float,
    ) -> None:
        if track_id in self.tracks:
            self.tracks[track_id]["last_violation_logged"] = now
        self.recent_violation_zones.append((now, box))


class HelmetDetectionEngine:
    """
    Helmet detection engine backed by the trained Ultralytics YOLOv8 100-epoch weights
    (hemletYoloV8_100epochs.pt). Falls back to OpenCV head localization marked honestly
    as 'Uncertain' (Yellow) only when weights are missing in auto mode.
    """

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._model: Optional[YOLO] = None
        self._loaded_path: str = ""
        self._status: str = "missing"  # ready | missing | invalid_classes | error
        self._error_detail: str = ""
        self._model_classes: Dict[int, str] = {}
        self._trackers: Dict[str, CameraObjectTracker] = {}

        frontal_path = os.path.join(cv2.data.haarcascades, "haarcascade_frontalface_default.xml")
        alt2_path = os.path.join(cv2.data.haarcascades, "haarcascade_frontalface_alt2.xml")
        profile_path = os.path.join(cv2.data.haarcascades, "haarcascade_profileface.xml")
        self._frontal_cascade = cv2.CascadeClassifier(frontal_path)
        self._alt2_cascade = cv2.CascadeClassifier(alt2_path)
        self._profile_cascade = cv2.CascadeClassifier(profile_path)
        self._clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))

    def _resolve_model_candidate(self, configured_path: str) -> Optional[Path]:
        default_rels = {
            "backend/models/hemletYoloV8_100epochs.pt",
            "backend/models/helmet_best.pt",
        }
        if configured_path:
            p = Path(configured_path)
            resolved = p if p.is_absolute() else PROJECT_ROOT / p
            if resolved.exists() and resolved.is_file():
                return resolved
            if configured_path.replace("\\", "/") not in default_rels:
                return None

        for default_name in (
            "hemletYoloV8_100epochs.pt",
            "helmet_best.pt",
            "best.pt",
            "helmet.pt",
        ):
            cand = MODELS_DIR / default_name
            if cand.exists() and cand.is_file():
                return cand

        if MODELS_DIR.exists():
            pt_files = sorted(MODELS_DIR.glob("*.pt"))
            if pt_files:
                return pt_files[0]
        return None

    def reload_model(
        self,
        access_token: Optional[str] = None,
        user_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        settings = get_all_settings(access_token=access_token, user_id=user_id)
        configured_path = settings["model_path"]
        helmet_names = _parse_class_set(settings["helmet_class_names"])
        no_helmet_names = _parse_class_set(settings["no_helmet_class_names"])

        with self._lock:
            candidate = self._resolve_model_candidate(configured_path)
            if candidate is None:
                self._model = None
                self._loaded_path = ""
                self._model_classes = {}
                self._status = "missing"
                self._error_detail = (
                    f"Trained YOLO helmet detection weights were not found (checked '{configured_path}' "
                    "and 'backend/models/*.pt')."
                )
                return self.get_model_status(access_token=access_token, user_id=user_id)

            try:
                loaded_model = YOLO(str(candidate))
                names_map = {int(k): str(v) for k, v in (loaded_model.names or {}).items()}
                lowered_names = {v.strip().lower() for v in names_map.values()}
                has_helmet_cls = bool(lowered_names & helmet_names)
                has_no_helmet_cls = bool(lowered_names & no_helmet_names)

                if not (has_helmet_cls or has_no_helmet_cls):
                    self._model = None
                    self._loaded_path = str(candidate)
                    self._model_classes = names_map
                    self._status = "invalid_classes"
                    self._error_detail = (
                        f"Model '{candidate.name}' loaded classes {list(names_map.values())}, "
                        "which do not include helmet/no-helmet labels."
                    )
                    return self.get_model_status(access_token=access_token, user_id=user_id)

                self._model = loaded_model
                self._loaded_path = str(candidate)
                self._model_classes = names_map
                self._status = "ready"
                self._error_detail = ""
            except Exception as exc:
                self._model = None
                self._loaded_path = str(candidate)
                self._model_classes = {}
                self._status = "error"
                self._error_detail = f"Failed to load YOLO weights '{candidate.name}': {exc}"

            return self.get_model_status(access_token=access_token, user_id=user_id)

    def get_model_status(
        self,
        access_token: Optional[str] = None,
        user_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        settings = get_all_settings(access_token=access_token, user_id=user_id)
        mode = settings.get("detection_mode", "auto")
        yolo_ready = self._status == "ready" and self._model is not None

        if yolo_ready:
            active_engine = "yolo"
            status_val = "ready"
            ready = True
        elif mode == "yolo_strict":
            active_engine = "none"
            status_val = self._status
            ready = False
        else:
            active_engine = "opencv_uncertain"
            status_val = "weights_missing"
            ready = True

        return {
            "status": status_val,
            "yolo_status": self._status,
            "detection_mode": mode,
            "active_engine": active_engine,
            "ready": ready,
            "configured_path": settings["model_path"],
            "loaded_path": self._loaded_path if active_engine == "yolo" else "",
            "classes": (
                list(self._model_classes.values())
                if active_engine == "yolo"
                else ["Helmet Detected", "No Helmet Detected", "Uncertain"]
            ),
            "error_detail": (
                ""
                if yolo_ready
                else self._error_detail
                or "Trained YOLOv8 helmet weights (.pt) were not found in backend/models/."
            ),
            "setup_instructions": [
                "Default trained model: 'backend/models/hemletYoloV8_100epochs.pt' (classes: head=No Helmet, helmet=Helmet, person=ignored).",
                "Upload custom Ultralytics YOLOv8/YOLO11 helmet weights (.pt) in Settings if needed.",
                "Select 'Strict Trained YOLO (.pt) Only' in Settings to disable Uncertain fallback when .pt weights are absent.",
            ],
        }

    def _detect_heads_opencv(self, frame: np.ndarray) -> List[Tuple[float, float, float, float]]:
        """Detect real human faces/heads in BGR frames via OpenCV CLAHE + Haar cascades."""
        h, w = frame.shape[:2]
        max_dim = 560
        scale = min(1.0, max_dim / max(1, w))
        small = (
            cv2.resize(frame, (int(w * scale), int(h * scale)))
            if scale < 1.0
            else frame
        )
        sh, sw = small.shape[:2]
        gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
        gray = self._clahe.apply(gray)

        raw_rects: List[Tuple[int, int, int, int]] = []
        if not self._frontal_cascade.empty():
            faces = self._frontal_cascade.detectMultiScale(
                gray, scaleFactor=1.12, minNeighbors=4, minSize=(24, 24)
            )
            for (fx, fy, fw, fh) in faces:
                raw_rects.append((int(fx), int(fy), int(fw), int(fh)))

        if not raw_rects and not self._alt2_cascade.empty():
            faces_alt = self._alt2_cascade.detectMultiScale(
                gray, scaleFactor=1.12, minNeighbors=4, minSize=(24, 24)
            )
            for (fx, fy, fw, fh) in faces_alt:
                raw_rects.append((int(fx), int(fy), int(fw), int(fh)))

        if not raw_rects and not self._profile_cascade.empty():
            profiles = self._profile_cascade.detectMultiScale(
                gray, scaleFactor=1.14, minNeighbors=4, minSize=(24, 24)
            )
            for (px, py, pw, ph) in profiles:
                raw_rects.append((int(px), int(py), int(pw), int(ph)))

            if not raw_rects:
                flipped = cv2.flip(gray, 1)
                profiles_rev = self._profile_cascade.detectMultiScale(
                    flipped, scaleFactor=1.14, minNeighbors=4, minSize=(24, 24)
                )
                for (px, py, pw, ph) in profiles_rev:
                    raw_rects.append((int(sw - px - pw), int(py), int(pw), int(ph)))

        # Frame the full head & helmet region nicely above hairline down to jawline
        head_boxes: List[Tuple[float, float, float, float]] = []
        for (rx, ry, rw, rh) in raw_rects:
            x1 = max(0.0, (rx - 0.16 * rw) / max(1, sw))
            y1 = max(0.0, (ry - 0.50 * rh) / max(1, sh))
            x2 = min(1.0, (rx + 1.16 * rw) / max(1, sw))
            y2 = min(1.0, (ry + 1.00 * rh) / max(1, sh))
            cand = (x1, y1, x2, y2)
            if not any(_box_iou(cand, existing) > 0.35 for existing in head_boxes):
                head_boxes.append(cand)

        return head_boxes

    def _classify_label(
        self,
        raw_name: str,
        helmet_names: set,
        no_helmet_names: set,
    ) -> Optional[Tuple[str, bool]]:
        lowered = raw_name.strip().lower()
        if lowered in no_helmet_names:
            return ("No Helmet Detected", True)
        if lowered in helmet_names:
            return ("Helmet Detected", False)
        return None

    def _run_yolo_detections(
        self,
        frame: np.ndarray,
        conf_threshold: float,
        helmet_names: set,
        no_helmet_names: set,
    ) -> List[Dict[str, Any]]:
        """Run trained YOLOv8 inference, filter tiny background icons, and map borderline hits to Uncertain."""
        h, w = frame.shape[:2]
        uncertain_floor = 0.24
        predict_conf = min(conf_threshold, uncertain_floor)
        min_box_side = 0.025
        results = self._model.predict(frame, conf=predict_conf, iou=0.45, verbose=False)
        raw_detections: List[Dict[str, Any]] = []
        if results and len(results) > 0 and results[0].boxes is not None:
            for box in results[0].boxes:
                cls_id = int(box.cls[0].item())
                cls_name = self._model_classes.get(cls_id, str(cls_id))
                mapped = self._classify_label(cls_name, helmet_names, no_helmet_names)
                if mapped is None:
                    continue
                conf = float(box.conf[0].item())
                x1, y1, x2, y2 = box.xyxy[0].tolist()
                nx1 = max(0.0, min(1.0, x1 / max(1, w)))
                ny1 = max(0.0, min(1.0, y1 / max(1, h)))
                nx2 = max(0.0, min(1.0, x2 / max(1, w)))
                ny2 = max(0.0, min(1.0, y2 / max(1, h)))
                if (nx2 - nx1) < min_box_side or (ny2 - ny1) < min_box_side:
                    continue
                base_label, base_violation = mapped
                is_uncertain = conf < conf_threshold
                raw_detections.append(
                    {
                        "x1": nx1,
                        "y1": ny1,
                        "x2": nx2,
                        "y2": ny2,
                        "status": "uncertain" if is_uncertain else ("no_helmet" if base_violation else "helmet"),
                        "label": "Uncertain" if is_uncertain else base_label,
                        "raw_class": cls_name,
                        "is_violation": False if is_uncertain else base_violation,
                        "is_uncertain": is_uncertain,
                        "confidence": conf,
                        "confidence_pct": round(conf * 100.0, 1),
                        "reason": (
                            f"Borderline {cls_name} confidence ({conf * 100.0:.1f}% < {conf_threshold * 100.0:.0f}%)"
                            if is_uncertain
                            else f"YOLOv8 100-epoch {cls_name} detection"
                        ),
                    }
                )
        return raw_detections

    @staticmethod
    def _det_color_bgr(det: Dict[str, Any]) -> Tuple[int, int, int]:
        if det.get("is_uncertain") or det.get("status") == "uncertain":
            return (11, 158, 245)  # Amber/Yellow #F59E0B in BGR
        if det.get("is_violation") or det.get("status") == "no_helmet":
            return (68, 68, 239)  # Red #EF4444 in BGR
        return (129, 185, 16)  # Green #10B981 in BGR

    def _encode_annotated_jpeg(
        self,
        frame: np.ndarray,
        detections: List[Dict[str, Any]],
        banner_text: str,
        quality: int = 92,
    ) -> bytes:
        """Render bounding boxes and HUD timestamp header onto frame and return JPEG bytes."""
        annotated = frame.copy()
        h, w = annotated.shape[:2]

        for det in detections:
            x1 = max(0, int(det["x1"] * w))
            y1 = max(0, int(det["y1"] * h))
            x2 = min(w - 1, int(det["x2"] * w))
            y2 = min(h - 1, int(det["y2"] * h))
            color = self._det_color_bgr(det)
            cv2.rectangle(annotated, (x1, y1), (x2, y2), color, 2)
            label_txt = f"{det['label']} {det['confidence_pct']:.1f}%"
            (tw, th), _ = cv2.getTextSize(label_txt, cv2.FONT_HERSHEY_SIMPLEX, 0.55, 2)
            ty = max(th + 8, y1)
            cv2.rectangle(annotated, (x1, ty - th - 8), (x1 + tw + 10, ty), color, -1)
            cv2.putText(
                annotated,
                label_txt,
                (x1 + 5, ty - 4),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.55,
                (255, 255, 255),
                2,
                cv2.LINE_AA,
            )

        cv2.rectangle(annotated, (0, 0), (w, 28), (11, 20, 38), -1)
        cv2.putText(
            annotated,
            banner_text,
            (10, 19),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.50,
            (255, 255, 255),
            1,
            cv2.LINE_AA,
        )

        ok, buf = cv2.imencode(".jpg", annotated, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
        if not ok:
            raise RuntimeError("Failed to encode annotated JPEG frame.")
        return buf.tobytes()

    def _save_evidence_frame(
        self,
        frame: np.ndarray,
        detections: List[Dict[str, Any]],
        camera_name: str,
        *,
        user_id: Optional[str] = None,
        access_token: Optional[str] = None,
    ) -> Tuple[str, str]:
        """Draw detection boxes and upload confirmed violation evidence JPEG to Supabase Storage."""
        stamp = time.strftime("%Y-%m-%d %H:%M:%S UTC", time.gmtime())
        banner = f"VISTA EVIDENCE | {camera_name} | {stamp}"
        jpg_bytes = self._encode_annotated_jpeg(frame, detections, banner, quality=92)
        filename = f"evidence_{int(time.time())}_{uuid.uuid4().hex[:8]}.jpg"
        owner_prefix = user_id or "shared"
        storage_path = f"{owner_prefix}/evidence/{filename}"
        if access_token:
            storage_upload_photo(access_token, storage_path, jpg_bytes, content_type="image/jpeg")
        return filename, storage_path

    def save_photo_snapshot(
        self,
        frame: np.ndarray,
        camera_id: str,
        camera_name: str,
        zone: str = "Workspace",
        *,
        user_id: Optional[str] = None,
        access_token: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Analyze a snapshot frame, render detections, and upload JPEG to Supabase Storage."""
        model_info = self.get_model_status(access_token=access_token, user_id=user_id)
        settings = get_all_settings(access_token=access_token, user_id=user_id)
        conf_threshold = settings["confidence_threshold"]
        cooldown_seconds = settings["cooldown_seconds"]
        helmet_names = _parse_class_set(settings["helmet_class_names"])
        no_helmet_names = _parse_class_set(settings["no_helmet_class_names"])

        h, w = frame.shape[:2]
        t0 = time.perf_counter()

        with self._lock:
            tracker = self._trackers.setdefault(f"{user_id or 'anon'}:{camera_id}", CameraObjectTracker())
            now = time.time()

            if model_info["ready"]:
                if model_info["active_engine"] == "yolo" and self._model is not None:
                    raw_detections = self._run_yolo_detections(
                        frame, conf_threshold, helmet_names, no_helmet_names
                    )
                else:
                    head_boxes = self._detect_heads_opencv(frame)
                    raw_detections = tracker.assign_uncertain_tracks(
                        head_boxes,
                        now=now,
                        reason="Trained YOLOv8 weights (.pt) not loaded",
                    )

                tracked_detections, _ = tracker.update(
                    raw_detections, now=now, cooldown_seconds=cooldown_seconds
                )
            else:
                tracked_detections = []

        inference_ms = round((time.perf_counter() - t0) * 1000.0, 1)
        stamp = time.strftime("%Y-%m-%d %H:%M:%S UTC", time.gmtime())
        banner = f"VISTA PHOTO | {camera_name} ({zone}) | {stamp}"
        jpg_bytes = self._encode_annotated_jpeg(frame, tracked_detections, banner, quality=94)

        filename = f"photo_{int(time.time())}_{uuid.uuid4().hex[:8]}.jpg"
        owner_prefix = user_id or "shared"
        storage_path = f"{owner_prefix}/photos/{filename}"
        if access_token:
            storage_upload_photo(access_token, storage_path, jpg_bytes, content_type="image/jpeg")

        helmets_now = sum(
            1 for d in tracked_detections if not d.get("is_violation") and not d.get("is_uncertain")
        )
        no_helmets_now = sum(1 for d in tracked_detections if d.get("is_violation"))
        uncertain_now = sum(1 for d in tracked_detections if d.get("is_uncertain"))
        return {
            "filename": filename,
            "storage_path": storage_path,
            "persons": len(tracked_detections),
            "helmets": helmets_now,
            "no_helmets": no_helmets_now,
            "uncertain": uncertain_now,
            "inference_ms": inference_ms,
            "detections": tracked_detections,
        }

    def annotate_frame(self, frame: np.ndarray, detections: List[Dict[str, Any]]) -> np.ndarray:
        """Render bounding boxes onto an OpenCV frame for backend IP/USB MJPEG streams."""
        annotated = frame.copy()
        h, w = annotated.shape[:2]
        for det in detections:
            x1 = max(0, int(det["x1"] * w))
            y1 = max(0, int(det["y1"] * h))
            x2 = min(w - 1, int(det["x2"] * w))
            y2 = min(h - 1, int(det["y2"] * h))
            color = self._det_color_bgr(det)
            cv2.rectangle(annotated, (x1, y1), (x2, y2), color, 2)
            label_txt = f"{det['label']} ({det['confidence_pct']:.1f}%)"
            (tw, th), _ = cv2.getTextSize(label_txt, cv2.FONT_HERSHEY_SIMPLEX, 0.55, 2)
            ty = max(th + 8, y1)
            cv2.rectangle(annotated, (x1, ty - th - 8), (x1 + tw + 10, ty), color, -1)
            cv2.putText(
                annotated,
                label_txt,
                (x1 + 5, ty - 4),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.55,
                (255, 255, 255),
                2,
                cv2.LINE_AA,
            )
        return annotated

    def process_frame(
        self,
        frame: np.ndarray,
        camera_id: str,
        camera_name: str,
        zone: str = "Workspace",
        *,
        user_id: Optional[str] = None,
        access_token: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Run YOLO or OpenCV head tracking detection, cooldown, and upload evidence to Supabase Storage."""
        model_info = self.get_model_status(access_token=access_token, user_id=user_id)
        if not model_info["ready"]:
            return {
                "ready": False,
                "model_status": model_info,
                "detections": [],
                "persons": 0,
                "helmets": 0,
                "no_helmets": 0,
                "inference_ms": 0.0,
                "new_violations": [],
                "new_notifications": [],
            }

        settings = get_all_settings(access_token=access_token, user_id=user_id)
        conf_threshold = settings["confidence_threshold"]
        cooldown_seconds = settings["cooldown_seconds"]
        confirm_frames = settings["confirm_frames"]
        helmet_names = _parse_class_set(settings["helmet_class_names"])
        no_helmet_names = _parse_class_set(settings["no_helmet_class_names"])

        h, w = frame.shape[:2]
        t0 = time.perf_counter()

        with self._lock:
            tracker = self._trackers.setdefault(f"{user_id or 'anon'}:{camera_id}", CameraObjectTracker())
            now = time.time()

            if model_info["active_engine"] == "yolo" and self._model is not None:
                raw_detections = self._run_yolo_detections(
                    frame, conf_threshold, helmet_names, no_helmet_names
                )
            else:
                head_boxes = self._detect_heads_opencv(frame)
                raw_detections = tracker.assign_uncertain_tracks(
                    head_boxes,
                    now=now,
                    reason="Trained YOLOv8 weights (.pt) not loaded",
                )

            inference_ms = round((time.perf_counter() - t0) * 1000.0, 1)

            tracked_detections, new_event_tracks = tracker.update(
                raw_detections, now=now, cooldown_seconds=cooldown_seconds
            )

            if new_event_tracks and access_token and user_id:
                ev_helmets = sum(
                    1 for d in new_event_tracks if not d.get("is_violation") and not d.get("is_uncertain")
                )
                ev_no_helmets = sum(1 for d in new_event_tracks if d.get("is_violation"))
                avg_conf = sum(d["confidence"] for d in new_event_tracks) / len(new_event_tracks)
                record_detection_event(
                    camera_id=camera_id,
                    camera_name=camera_name,
                    persons_count=len(new_event_tracks),
                    helmet_count=ev_helmets,
                    no_helmet_count=ev_no_helmets,
                    avg_confidence=round(avg_conf, 4),
                    access_token=access_token,
                    user_id=user_id,
                )

            new_violations: List[Dict[str, Any]] = []
            new_notifications: List[Dict[str, Any]] = []

            for det in tracked_detections:
                if det.get("is_uncertain") or not det.get("is_violation"):
                    continue
                if det.get("consecutive_violation", 0) < confirm_frames:
                    continue
                box_tuple = (det["x1"], det["y1"], det["x2"], det["y2"])
                tid = det["track_id"]
                if tracker.can_trigger_violation(tid, box_tuple, now, cooldown_seconds) and access_token and user_id:
                    screenshot_file, storage_path = self._save_evidence_frame(
                        frame,
                        tracked_detections,
                        camera_name,
                        user_id=user_id,
                        access_token=access_token,
                    )
                    violation = create_violation_record(
                        camera_id=camera_id,
                        camera_name=camera_name,
                        zone=zone,
                        track_id=tid,
                        confidence=round(det["confidence"], 4),
                        screenshot_file=screenshot_file,
                        storage_path=storage_path,
                        access_token=access_token,
                        user_id=user_id,
                    )
                    tracker.mark_violation_logged(tid, box_tuple, now)
                    new_violations.append(violation)

                    if settings["notifications_enabled"]:
                        ntf = create_notification(
                            violation_id=violation["id"],
                            camera_name=camera_name,
                            title="No Helmet Detected",
                            message=(
                                f"Person ({tid}) detected without a helmet on {camera_name} "
                                f"({det['confidence_pct']:.1f}% confidence)."
                            ),
                            severity="critical",
                            access_token=access_token,
                            user_id=user_id,
                        )
                        new_notifications.append(ntf)

            helmets_now = sum(
                1 for d in tracked_detections if not d.get("is_violation") and not d.get("is_uncertain")
            )
            no_helmets_now = sum(1 for d in tracked_detections if d.get("is_violation"))
            uncertain_now = sum(1 for d in tracked_detections if d.get("is_uncertain"))

            return {
                "ready": True,
                "active_engine": model_info["active_engine"],
                "detections": tracked_detections,
                "persons": len(tracked_detections),
                "helmets": helmets_now,
                "no_helmets": no_helmets_now,
                "uncertain": uncertain_now,
                "inference_ms": inference_ms,
                "new_violations": new_violations,
                "new_notifications": new_notifications,
            }


detection_engine = HelmetDetectionEngine()

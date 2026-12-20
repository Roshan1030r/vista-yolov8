import threading
import time
from typing import Dict, Optional, Tuple

import cv2

from .database import get_camera, update_camera
from .vision import detection_engine


def _parse_opencv_source(source_type: str, source_uri: str):
    if source_type == "opencv_usb":
        try:
            return int(source_uri.strip())
        except ValueError:
            return source_uri.strip()
    return source_uri.strip()


class OpenCVCameraWorker:
    """Background OpenCV capture & YOLO inference worker for USB/IP cameras."""

    def __init__(
        self,
        camera_id: str,
        source_type: str,
        source_uri: str,
        camera_name: str,
        zone: str,
        user_id: Optional[str] = None,
        access_token: Optional[str] = None,
    ):
        self.camera_id = camera_id
        self.source_type = source_type
        self.source_uri = source_uri
        self.camera_name = camera_name
        self.zone = zone
        self.user_id = user_id
        self.access_token = access_token
        self.detecting = False
        self._stop_event = threading.Event()
        self._lock = threading.Lock()
        self._latest_jpeg: Optional[bytes] = None
        self._latest_telemetry: Dict = {
            "persons": 0,
            "helmets": 0,
            "no_helmets": 0,
            "inference_ms": 0.0,
        }
        self._thread: Optional[threading.Thread] = None
        self._cap: Optional[cv2.VideoCapture] = None

    def connect(self) -> Tuple[bool, str]:
        src = _parse_opencv_source(self.source_type, self.source_uri)
        if self.source_type == "rtsp_ip":
            cap = cv2.VideoCapture(
                src,
                cv2.CAP_FFMPEG,
                [
                    cv2.CAP_PROP_OPEN_TIMEOUT_MSEC,
                    4000,
                    cv2.CAP_PROP_READ_TIMEOUT_MSEC,
                    4000,
                ],
            )
        else:
            cap = cv2.VideoCapture(src)
        if not cap or not cap.isOpened():
            if cap:
                cap.release()
            return (
                False,
                f"Unable to open camera source '{self.source_uri}'. Check connection, permissions, or stream URL.",
            )

        ok, frame = cap.read()
        if not ok or frame is None:
            cap.release()
            return (
                False,
                f"Camera '{self.source_uri}' opened but returned no readable video frames.",
            )

        ok_enc, buf = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), 82])
        if ok_enc:
            with self._lock:
                self._latest_jpeg = buf.tobytes()

        self._cap = cap
        self._stop_event.clear()
        self._thread = threading.Thread(target=self._run_loop, daemon=True)
        self._thread.start()
        return (True, f"Connected ({frame.shape[1]}x{frame.shape[0]})")

    def _run_loop(self) -> None:
        consecutive_failures = 0
        while not self._stop_event.is_set() and self._cap is not None:
            ok, frame = self._cap.read()
            if not ok or frame is None:
                consecutive_failures += 1
                if consecutive_failures >= 25:
                    if self.access_token:
                        try:
                            update_camera(
                                self.camera_id,
                                {
                                    "status": "error",
                                    "last_error": "Camera stream disconnected or stopped sending frames.",
                                },
                                access_token=self.access_token,
                            )
                        except Exception:
                            pass
                    break
                time.sleep(0.1)
                continue

            consecutive_failures = 0
            output_frame = frame

            model_ready = detection_engine.get_model_status(
                access_token=self.access_token, user_id=self.user_id
            )["ready"]
            if self.detecting and model_ready:
                res = detection_engine.process_frame(
                    frame,
                    camera_id=self.camera_id,
                    camera_name=self.camera_name,
                    zone=self.zone,
                    user_id=self.user_id,
                    access_token=self.access_token,
                )
                if res.get("detections"):
                    output_frame = detection_engine.annotate_frame(frame, res["detections"])
                with self._lock:
                    self._latest_telemetry = {
                        "persons": res["persons"],
                        "helmets": res["helmets"],
                        "no_helmets": res["no_helmets"],
                        "inference_ms": res["inference_ms"],
                    }

            ok_enc, buf = cv2.imencode(".jpg", output_frame, [int(cv2.IMWRITE_JPEG_QUALITY), 80])
            if ok_enc:
                with self._lock:
                    self._latest_jpeg = buf.tobytes()

            time.sleep(0.03)

        if self._cap is not None:
            self._cap.release()
            self._cap = None

    def get_latest_jpeg(self) -> Optional[bytes]:
        with self._lock:
            return self._latest_jpeg

    def get_telemetry(self) -> Dict:
        with self._lock:
            return dict(self._latest_telemetry)

    def stop(self) -> None:
        self._stop_event.set()
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=1.5)
        if self._cap is not None:
            self._cap.release()
            self._cap = None


class CameraStreamManager:
    """Registry managing live OpenCV capture workers for USB and IP/RTSP cameras."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._workers: Dict[str, OpenCVCameraWorker] = {}

    def connect_camera(
        self,
        camera_id: str,
        *,
        access_token: str,
        user_id: str,
    ) -> Tuple[bool, str]:
        cam = get_camera(camera_id, access_token=access_token)
        if not cam:
            return False, "Camera not found."

        if cam["source_type"] == "browser_webcam":
            update_camera(
                camera_id,
                {"status": "connected", "last_error": ""},
                access_token=access_token,
            )
            return True, "Browser webcam marked connected."

        self.disconnect_camera(camera_id, access_token=access_token)
        worker = OpenCVCameraWorker(
            camera_id=cam["id"],
            source_type=cam["source_type"],
            source_uri=cam["source_uri"],
            camera_name=cam["name"],
            zone=cam["zone"],
            user_id=user_id,
            access_token=access_token,
        )
        ok, msg = worker.connect()
        if not ok:
            update_camera(
                camera_id,
                {"status": "error", "last_error": msg},
                access_token=access_token,
            )
            return False, msg

        with self._lock:
            self._workers[camera_id] = worker
        update_camera(
            camera_id,
            {"status": "connected", "last_error": ""},
            access_token=access_token,
        )
        return True, msg

    def disconnect_camera(
        self,
        camera_id: str,
        access_token: Optional[str] = None,
    ) -> None:
        with self._lock:
            worker = self._workers.pop(camera_id, None)
        token_to_use = access_token or (worker.access_token if worker else None)
        if worker:
            worker.stop()
        if token_to_use and get_camera(camera_id, access_token=token_to_use):
            update_camera(
                camera_id,
                {"status": "disconnected", "last_error": ""},
                access_token=token_to_use,
            )

    def set_detection(
        self,
        camera_id: str,
        enabled: bool,
        access_token: Optional[str] = None,
        user_id: Optional[str] = None,
    ) -> bool:
        with self._lock:
            worker = self._workers.get(camera_id)
            if not worker:
                return False
            if access_token:
                worker.access_token = access_token
            if user_id:
                worker.user_id = user_id
            worker.detecting = enabled
            return True

    def get_worker(self, camera_id: str) -> Optional[OpenCVCameraWorker]:
        with self._lock:
            return self._workers.get(camera_id)

    def stop_all(self) -> None:
        with self._lock:
            workers = list(self._workers.values())
            self._workers.clear()
        for worker in workers:
            worker.stop()


camera_manager = CameraStreamManager()

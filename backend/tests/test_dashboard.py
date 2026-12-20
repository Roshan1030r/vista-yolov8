import base64
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import cv2
import numpy as np
import torch
from fastapi.testclient import TestClient

from backend import cameras, database, storage, vision
from backend.main import app
from backend.tests.fake_supabase import FakeSupabaseHarness


class _FakeYoloBox:
    def __init__(self, cls_id: int, conf: float, xyxy):
        self.cls = [torch.tensor(float(cls_id))]
        self.conf = [torch.tensor(float(conf))]
        self.xyxy = [torch.tensor(xyxy, dtype=torch.float32)]


class _FakeYoloModel:
    names = {0: "helmet", 1: "no_helmet"}

    def __init__(self, scenario="no_helmet"):
        self.scenario = scenario

    def predict(self, _frame, conf=0.45, iou=0.45, verbose=False):
        if self.scenario == "helmet":
            boxes = [_FakeYoloBox(0, 0.93, [100, 60, 220, 200])]
        elif self.scenario == "mixed":
            boxes = [
                _FakeYoloBox(0, 0.94, [60, 60, 180, 200]),
                _FakeYoloBox(1, 0.89, [260, 60, 380, 200]),
            ]
        else:
            boxes = [_FakeYoloBox(1, 0.91, [140, 60, 260, 210])]
        return [SimpleNamespace(boxes=boxes)]


class TestVistaDashboardAndSupabaseStorage(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.base_dir = Path(self.tmp_dir.name)
        self.harness = FakeSupabaseHarness(confirm_required=False)
        self.patches = self.harness.install(self.base_dir)
        self.patches.extend(
            [
                patch.object(vision, "MODELS_DIR", self.base_dir / "models"),
                patch.object(vision, "PROJECT_ROOT", self.base_dir),
            ]
        )
        for p in self.patches[-2:]:
            p.start()

        storage.ensure_data_dir()
        database.init_database()
        vision.detection_engine._trackers.clear()
        vision.detection_engine.reload_model()
        self.client = TestClient(app)

    def tearDown(self):
        cameras.camera_manager.stop_all()
        for p in reversed(self.patches):
            p.stop()
        self.tmp_dir.cleanup()

    def _authenticate(self):
        res = self.client.post(
            "/api/auth/signup",
            json={
                "full_name": "Safety Engineer",
                "email": "engineer.vista@gmail.com",
                "password": "Password!234",
                "confirm_password": "Password!234",
                "security_question": "What is your childhood nickname?",
                "security_answer": "Ace",
            },
        )
        self.assertEqual(res.status_code, 201)
        return res.json()["user"]["id"]

    def _dummy_b64_frame(self):
        img = np.zeros((320, 480, 3), dtype=np.uint8)
        img[60:210, 140:260] = (90, 120, 180)
        ok, buf = cv2.imencode(".jpg", img)
        self.assertTrue(ok)
        return "data:image/jpeg;base64," + base64.b64encode(buf.tobytes()).decode("ascii")

    def test_dashboard_routes_require_authentication(self):
        for ep in (
            "/api/dashboard/overview",
            "/api/cameras",
            "/api/violations",
            "/api/photos",
            "/api/analytics/summary",
            "/api/reports/export/csv",
            "/api/reports/export/pdf",
            "/api/notifications",
            "/api/settings",
        ):
            self.assertEqual(self.client.get(ep).status_code, 401, f"Expected 401 on {ep}")

    def test_missing_model_and_camera_errors_handled(self):
        self._authenticate()

        cams = self.client.get("/api/cameras").json()["cameras"]
        self.assertEqual(len(cams), 1)
        default_cam_id = cams[0]["id"]

        ms_auto = self.client.get("/api/detection/model-status")
        self.assertEqual(ms_auto.status_code, 200)
        auto_body = ms_auto.json()
        self.assertTrue(auto_body["ready"])
        self.assertEqual(auto_body["active_engine"], "opencv_uncertain")
        self.assertNotEqual(auto_body["active_engine"], "opencv_random_demo")

        # Strict YOLO mode blocks detection when .pt weights are missing
        self.client.put("/api/settings", json={"detection_mode": "yolo_strict"})
        ms = self.client.get("/api/detection/model-status")
        self.assertEqual(ms.status_code, 200)
        body = ms.json()
        self.assertFalse(body["ready"])
        self.assertEqual(body["status"], "missing")
        self.assertGreater(len(body["setup_instructions"]), 0)

        start_res = self.client.post(f"/api/cameras/{default_cam_id}/detection/start")
        self.assertEqual(start_res.status_code, 409)

        cam_res = self.client.post(
            "/api/cameras",
            json={
                "name": "Offline RTSP Cam",
                "source_type": "rtsp_ip",
                "source_uri": "rtsp://127.0.0.1:59999/unavailable",
                "zone": "Gate 2",
            },
        )
        self.assertEqual(cam_res.status_code, 201)
        cam_id = cam_res.json()["camera"]["id"]

        conn_res = self.client.post(f"/api/cameras/{cam_id}/connect")
        self.assertEqual(conn_res.status_code, 400)
        self.assertIn("Unable to open", conn_res.json()["detail"])

    def test_opencv_head_tracking_on_real_face_image(self):
        self._authenticate()
        hero_img = Path(__file__).resolve().parent.parent.parent / "src" / "assets" / "vista-hero-feed.jpg"
        self.assertTrue(hero_img.exists())
        b64_real = "data:image/jpeg;base64," + base64.b64encode(hero_img.read_bytes()).decode("ascii")

        res = self.client.post(
            "/api/detection/frame",
            json={
                "camera_id": "cam_browser_default",
                "camera_name": "Primary Webcam",
                "zone": "Local Workstation",
                "image_base64": b64_real,
            },
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertTrue(data["ready"])
        self.assertEqual(data["active_engine"], "opencv_uncertain")
        self.assertGreaterEqual(data["persons"], 1)
        self.assertEqual(data["detections"][0]["label"], "Uncertain")
        self.assertTrue(data["detections"][0]["is_uncertain"])
        self.assertFalse(data["detections"][0]["is_violation"])

    def test_yolov8_100epochs_real_weights_detection(self):
        self._authenticate()
        real_models_dir = Path(__file__).resolve().parent.parent / "models"
        hero_img = Path(__file__).resolve().parent.parent.parent / "src" / "assets" / "vista-hero-feed.jpg"
        self.assertTrue((real_models_dir / "hemletYoloV8_100epochs.pt").exists())
        self.assertTrue(hero_img.exists())
        b64_hero = "data:image/jpeg;base64," + base64.b64encode(hero_img.read_bytes()).decode("ascii")

        with patch.object(vision, "MODELS_DIR", real_models_dir):
            st = vision.detection_engine.reload_model()
            self.assertTrue(st["ready"])
            self.assertEqual(st["active_engine"], "yolo")
            self.assertIn("helmet", st["classes"])
            self.assertIn("head", st["classes"])

            fr = self.client.post(
                "/api/detection/frame",
                json={
                    "camera_id": "cam_browser_default",
                    "camera_name": "Primary Webcam",
                    "zone": "Safety Bay",
                    "image_base64": b64_hero,
                },
            )
            self.assertEqual(fr.status_code, 200)
            data = fr.json()
            self.assertEqual(data["active_engine"], "yolo")
            self.assertGreaterEqual(data["helmets"], 1)
            self.assertGreaterEqual(data["no_helmets"], 1)
            for det in data["detections"]:
                self.assertNotEqual(det["raw_class"], "person")

    def test_websocket_detect_photo_storage_and_recordings(self):
        uid = self._authenticate()
        hero_img = Path(__file__).resolve().parent.parent.parent / "src" / "assets" / "vista-hero-feed.jpg"
        b64_real = "data:image/jpeg;base64," + base64.b64encode(hero_img.read_bytes()).decode("ascii")

        with self.client.websocket_connect("/api/ws/detect") as ws:
            ws.send_json(
                {
                    "camera_id": "cam_browser_default",
                    "camera_name": "Primary Webcam",
                    "zone": "Local Workstation",
                    "image_base64": b64_real,
                }
            )
            ws_res = ws.receive_json()
            self.assertTrue(ws_res["ready"])
            self.assertGreaterEqual(ws_res["persons"], 1)

        # Photo capture uploads JPEG into Supabase Storage bucket under <user_id>/photos/...
        cap_res = self.client.post(
            "/api/photos/capture",
            json={
                "camera_id": "cam_browser_default",
                "camera_name": "Primary Webcam",
                "zone": "Local Workstation",
                "image_base64": b64_real,
            },
        )
        self.assertEqual(cap_res.status_code, 201)
        photo_rec = cap_res.json()["photo"]
        photo_id = photo_rec["id"]
        storage_path = photo_rec["storage_path"]
        self.assertTrue(storage_path.startswith(f"{uid}/photos/"))
        self.assertIn(storage_path, self.harness.storage)

        list_photos = self.client.get("/api/photos")
        self.assertEqual(list_photos.status_code, 200)
        self.assertEqual(len(list_photos.json()["photos"]), 1)

        img_res = self.client.get(f"/api/photos/{photo_id}/image")
        self.assertEqual(img_res.status_code, 200)
        self.assertTrue(img_res.content.startswith(b"\xff\xd8\xff"))

        del_photo = self.client.delete(f"/api/photos/{photo_id}")
        self.assertEqual(del_photo.status_code, 200)
        self.assertNotIn(storage_path, self.harness.storage)

        # Recordings metadata saved in Supabase Postgres
        upload_res = self.client.post(
            "/api/recordings/upload",
            files={"file": ("clip.webm", b"WEBM_TEST_PAYLOAD", "video/webm")},
            data={
                "camera_id": "cam_browser_default",
                "camera_name": "Primary Webcam",
                "zone": "Local Workstation",
                "duration_seconds": "60",
                "persons_detected": "1",
                "helmets_detected": "1",
                "violations_count": "0",
            },
        )
        self.assertEqual(upload_res.status_code, 201)
        rec_id = upload_res.json()["recording"]["id"]
        self.assertEqual(len(self.client.get("/api/recordings").json()["recordings"]), 1)
        self.assertEqual(self.client.get(f"/api/recordings/{rec_id}/video").content, b"WEBM_TEST_PAYLOAD")
        self.assertEqual(self.client.delete(f"/api/recordings/{rec_id}").status_code, 200)

    def test_detection_tracking_cooldown_supabase_evidence_reports_and_cleanup(self):
        uid = self._authenticate()
        b64_frame = self._dummy_b64_frame()

        upd = self.client.put(
            "/api/settings",
            json={"confirm_frames": 2, "cooldown_seconds": 30},
        )
        self.assertEqual(upd.status_code, 200)

        fake_model = _FakeYoloModel("mixed")
        with patch.object(vision.detection_engine, "_model", fake_model), \
             patch.object(vision.detection_engine, "_status", "ready"), \
             patch.object(vision.detection_engine, "_model_classes", {0: "helmet", 1: "no_helmet"}):

            r1 = self.client.post(
                "/api/detection/frame",
                json={
                    "camera_id": "cam_browser_default",
                    "camera_name": "Primary Webcam",
                    "zone": "Local Workstation",
                    "image_base64": b64_frame,
                },
            )
            self.assertEqual(r1.status_code, 200)
            self.assertEqual(len(r1.json()["new_violations"]), 0)

            violations_created = []
            for _ in range(3):
                rn = self.client.post(
                    "/api/detection/frame",
                    json={
                        "camera_id": "cam_browser_default",
                        "camera_name": "Primary Webcam",
                        "zone": "Local Workstation",
                        "image_base64": b64_frame,
                    },
                )
                self.assertEqual(rn.status_code, 200)
                violations_created.extend(rn.json()["new_violations"])

            self.assertEqual(len(violations_created), 1)
            vio = violations_created[0]
            vio_id = vio["id"]
            self.assertTrue(vio["storage_path"].startswith(f"{uid}/evidence/"))
            self.assertIn(vio["storage_path"], self.harness.storage)

        ov = self.client.get("/api/dashboard/overview").json()
        self.assertEqual(ov["total_persons_detected"], 2)
        self.assertEqual(ov["helmet_detected"], 1)
        self.assertEqual(ov["no_helmet_detected"], 1)
        self.assertEqual(ov["total_violations"], 1)
        self.assertEqual(ov["safety_compliance_percentage"], 50.0)
        self.assertEqual(ov["unread_notifications"], 1)

        img_res = self.client.get(f"/api/violations/{vio_id}/image")
        self.assertEqual(img_res.status_code, 200)
        self.assertEqual(img_res.headers["content-type"], "image/jpeg")

        patch_res = self.client.patch(f"/api/violations/{vio_id}", json={"status": "confirmed"})
        self.assertEqual(patch_res.status_code, 200)
        self.assertEqual(patch_res.json()["violation"]["status"], "confirmed")

        csv_res = self.client.get("/api/reports/export/csv?period=daily")
        self.assertEqual(csv_res.status_code, 200)
        self.assertIn("Total Violations,1", csv_res.text)

        pdf_res = self.client.get("/api/reports/export/pdf?period=daily")
        self.assertEqual(pdf_res.status_code, 200)
        self.assertTrue(pdf_res.content.startswith(b"%PDF-1.4"))

        self.assertEqual(self.client.post("/api/notifications/read-all").status_code, 200)
        self.assertEqual(self.client.get("/api/notifications").json()["unread_count"], 0)

        del_res = self.client.delete(f"/api/violations/{vio_id}")
        self.assertEqual(del_res.status_code, 200)
        self.assertNotIn(vio["storage_path"], self.harness.storage)


if __name__ == "__main__":
    unittest.main()

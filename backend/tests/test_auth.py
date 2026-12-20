import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from backend import auth, storage
from backend.main import app
from backend.tests.fake_supabase import FakeSupabaseHarness


class TestVistaSupabaseAuth(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.data_dir = Path(self.tmp_dir.name)
        self.harness = FakeSupabaseHarness(confirm_required=False)
        self.patches = self.harness.install(self.data_dir)
        storage.ensure_data_dir()
        self.client = TestClient(app)

    def tearDown(self):
        for p in reversed(self.patches):
            p.stop()
        self.tmp_dir.cleanup()

    def _sample_signup(self, email="alex.vista@gmail.com"):
        return {
            "full_name": "Alex Rivera",
            "email": email,
            "password": "StrongPassword!123",
            "confirm_password": "StrongPassword!123",
            "security_question": "What was the name of your first school?",
            "security_answer": "Lincoln High",
        }

    def test_protected_routes_require_authentication(self):
        res_me = self.client.get("/api/auth/me")
        self.assertEqual(res_me.status_code, 401)

        res_dash = self.client.get("/api/dashboard/session")
        self.assertEqual(res_dash.status_code, 401)

    def test_signup_stores_profile_and_argon2_security_answer_in_supabase(self):
        res = self.client.post("/api/auth/signup", json=self._sample_signup())
        self.assertEqual(res.status_code, 201)
        body = res.json()
        self.assertFalse(body["confirmation_required"])
        self.assertEqual(body["user"]["full_name"], "Alex Rivera")
        self.assertEqual(body["user"]["email"], "alex.vista@gmail.com")
        self.assertIn("vista_session", res.cookies)

        profiles = self.harness.tables["profiles"]
        self.assertEqual(len(profiles), 1)
        profile = profiles[0]
        self.assertEqual(profile["security_question"], "What was the name of your first school?")
        self.assertTrue(profile["security_answer_hash"].startswith("$argon2"))
        self.assertTrue(auth.verify_secret(profile["security_answer_hash"], "lincoln high"))

    def test_signup_pending_email_confirmation_flow(self):
        self.harness.confirm_required = True
        res = self.client.post("/api/auth/signup", json=self._sample_signup(email="pending.vista@gmail.com"))
        self.assertEqual(res.status_code, 201)
        body = res.json()
        self.assertTrue(body["confirmation_required"])

        # Login before email confirm fails cleanly with 403
        blocked = self.client.post(
            "/api/auth/login",
            json={"email": "pending.vista@gmail.com", "password": "StrongPassword!123", "remember_me": False},
        )
        self.assertEqual(blocked.status_code, 403)

        # Simulate clicking Supabase Gmail confirmation link -> login completes security profile sync
        self.harness.users_by_email["pending.vista@gmail.com"]["confirmed"] = True
        ok_login = self.client.post(
            "/api/auth/login",
            json={"email": "pending.vista@gmail.com", "password": "StrongPassword!123", "remember_me": True},
        )
        self.assertEqual(ok_login.status_code, 200)
        profile = self.harness.tables["profiles"][0]
        self.assertTrue(auth.verify_secret(profile["security_answer_hash"], "lincoln high"))

    def test_gmail_and_password_validation(self):
        bad_email = self._sample_signup(email="alex@yahoo.com")
        res = self.client.post("/api/auth/signup", json=bad_email)
        self.assertEqual(res.status_code, 422)

        mismatch = self._sample_signup()
        mismatch["confirm_password"] = "DifferentPassword!1"
        res2 = self.client.post("/api/auth/signup", json=mismatch)
        self.assertEqual(res2.status_code, 400)

    def test_duplicate_registration_prevented(self):
        res1 = self.client.post("/api/auth/signup", json=self._sample_signup())
        self.assertEqual(res1.status_code, 201)

        res2 = self.client.post(
            "/api/auth/signup",
            json=self._sample_signup(email="Alex.Vista@Gmail.com"),
        )
        self.assertEqual(res2.status_code, 409)

    def test_login_validation_persistence_and_logout(self):
        self.client.post("/api/auth/signup", json=self._sample_signup())
        self.client.post("/api/auth/logout")

        bad_login = self.client.post(
            "/api/auth/login",
            json={"email": "alex.vista@gmail.com", "password": "WrongPassword", "remember_me": True},
        )
        self.assertEqual(bad_login.status_code, 401)

        unknown_login = self.client.post(
            "/api/auth/login",
            json={"email": "nobody@gmail.com", "password": "StrongPassword!123", "remember_me": False},
        )
        self.assertEqual(unknown_login.status_code, 401)

        good_login = self.client.post(
            "/api/auth/login",
            json={"email": "alex.vista@gmail.com", "password": "StrongPassword!123", "remember_me": True},
        )
        self.assertEqual(good_login.status_code, 200)
        session_cookie = good_login.cookies.get("vista_session")
        self.assertIsNotNone(session_cookie)

        # Simulate server restart verifying JWKS signature + persisted Supabase profile
        fresh_client = TestClient(app)
        fresh_client.cookies.set("vista_session", session_cookie)
        me_res = fresh_client.get("/api/auth/me")
        self.assertEqual(me_res.status_code, 200)
        self.assertEqual(me_res.json()["user"]["email"], "alex.vista@gmail.com")

        dash_res = fresh_client.get("/api/dashboard/session")
        self.assertEqual(dash_res.status_code, 200)

        out_res = fresh_client.post("/api/auth/logout")
        self.assertEqual(out_res.status_code, 200)
        after_logout = fresh_client.get("/api/auth/me")
        self.assertEqual(after_logout.status_code, 401)


if __name__ == "__main__":
    unittest.main()

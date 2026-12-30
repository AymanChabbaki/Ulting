"""Isolated gateway checks; no live worker or platform credentials."""
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.auth import require_session
from app.routers.social import router


class SocialGatewayTest(unittest.TestCase):
    def setUp(self):
        app = FastAPI()
        app.include_router(router)
        self.app = app
        self.client = TestClient(app)

    def test_session_required(self):
        result = self.client.get("/api/social/state")
        self.assertEqual(result.status_code, 401)

    def test_invalid_origin_and_routes_rejected(self):
        self.app.dependency_overrides[require_session] = lambda: "test"
        settings = SimpleNamespace(social_gateway_secret="test-only", cors_list=["https://reports.ultex.ma"])
        with patch("app.routers.social.get_settings", return_value=settings):
            self.assertEqual(self.client.post("/api/social/new", headers={"Origin": "https://example.com"}).status_code, 403)
            self.assertEqual(self.client.get("/api/social/unknown").status_code, 404)
            self.assertEqual(self.client.get("/api/social/new").status_code, 405)
            self.assertEqual(self.client.get("/api/social/verify/facebook").status_code, 405)
            self.assertEqual(self.client.get("/api/social/posts/00000000-0000-0000-0000-000000000000/tiktok-manual-removal").status_code, 405)
            self.assertEqual(self.client.post("/api/social/posts/00000000-0000-0000-0000-000000000000/tiktok-manual-removal", headers={"Origin": "https://example.com"}).status_code, 403)
            self.assertEqual(self.client.post("/api/social/posts/00000000-0000-0000-0000-000000000000/delete-published", headers={"Origin": "https://example.com"}).status_code, 403)

    def test_missing_gateway_secret_fails_closed(self):
        self.app.dependency_overrides[require_session] = lambda: "test"
        with patch("app.routers.social.get_settings", return_value=SimpleNamespace(social_gateway_secret="")):
            self.assertEqual(self.client.get("/api/social/state").status_code, 503)


if __name__ == "__main__":
    unittest.main()

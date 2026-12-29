"""Run with python -m unittest test_publishing_clock in the Modal CLI environment."""
import io
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import modal_app


class ClockTest(unittest.TestCase):
    def test_wake_boundary_and_repair(self):
        with tempfile.TemporaryDirectory() as root:
            marker = Path(root) / "next-publish-ms"
            self.assertTrue(modal_app.should_wake(marker, 1_000))
            for text, expected in [("idle", False), ("661001", False), ("661000", True),
                                   ("601000", True), ("301000", True),
                                   ("1", True), ("0", True), ("invalid", True)]:
                with self.subTest(text=text):
                    marker.write_text(text)
                    self.assertEqual(modal_app.should_wake(marker, 1_000), expected)

    @patch("urllib.request.urlopen")
    @patch("modal_app.web")
    @patch("modal_app.clock_data")
    @patch("modal_app.should_wake")
    def test_tick(self, wake, volume, web, request):
        wake.return_value = False
        self.assertEqual(modal_app.publishing_clock.local(), "idle")
        volume.reload.assert_called_once()
        request.assert_not_called()
        web.get_web_url.assert_not_called()

        wake.return_value = True
        web.get_web_url.return_value = "https://example.invalid/"
        request.return_value = io.BytesIO(b'{"ok":true}')
        self.assertEqual(modal_app.publishing_clock.local(), "awake")
        request.assert_called_once_with("https://example.invalid/api/health", timeout=60)
        request.return_value = io.BytesIO(b'{"ok":false}')
        with self.assertRaises(RuntimeError):
            modal_app.publishing_clock.local()

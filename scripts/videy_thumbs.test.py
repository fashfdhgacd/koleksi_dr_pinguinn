#!/usr/bin/env python3
"""Unit tests for Videy fallback posters and unplayable-file detection (no network)."""
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import videy_thumbs as v


class PosterTests(unittest.TestCase):
    def test_title_strips_site_suffix(self):
        self.assertEqual(
            v.poster_title("Bokep Videy Indo Viral 381 - koleksidrpinguin.com"),
            "Bokep Videy Indo Viral 381",
        )
        self.assertEqual(v.poster_title("Tante di kos"), "Tante di kos")
        self.assertEqual(v.poster_title("   "), "Videy")
        self.assertEqual(v.poster_title("", "AbCdEfGh1"), "Videy AbCdEfGh1")

    def test_writes_small_jpeg_and_webp(self):
        with tempfile.TemporaryDirectory() as d:
            jpg = os.path.join(d, "card.jpg")
            webp = os.path.join(d, "card.webp")
            title = "Bokep Videy Indo Viral 381 - koleksidrpinguin.com"
            self.assertTrue(v.write_poster(jpg, title, "LewxqxkD1"))
            self.assertTrue(v.write_poster(webp, title, "LewxqxkD1"))
            self.assertGreater(os.path.getsize(jpg), 500)
            self.assertGreater(os.path.getsize(webp), 500)
            self.assertLess(os.path.getsize(jpg), 80_000)
            self.assertLess(os.path.getsize(webp), 80_000)
            from PIL import Image

            with Image.open(jpg) as im:
                self.assertEqual(im.size, (640, 400))
                self.assertEqual(im.format, "JPEG")
            with Image.open(webp) as im2:
                self.assertEqual(im2.size, (640, 400))
                self.assertEqual(im2.format, "WEBP")

    def test_invalid_video_stderr(self):
        self.assertTrue(v.INVALID_VIDEO_RE.search("moov atom not found"))
        self.assertTrue(v.INVALID_VIDEO_RE.search("Error: Invalid data found when processing input"))
        self.assertTrue(v.INVALID_VIDEO_RE.search("[https] HTTP error 451 Unavailable For Legal Reasons"))
        self.assertTrue(v.INVALID_VIDEO_RE.search("Server returned 4XX Client Error, but not one of 40{0,1,3,4}"))
        self.assertFalse(v.INVALID_VIDEO_RE.search("Connection timed out"))
        self.assertFalse(v.INVALID_VIDEO_RE.search("HTTP error 503"))


if __name__ == "__main__":
    unittest.main()

#!/usr/bin/env python3
"""Unit tests for Videy unplayable-file detection and retry stop (no network)."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import videy_thumbs as v


class ThumbPipelineTests(unittest.TestCase):
    def test_no_typographic_poster_generator(self):
        # Other hosts auto-get a photographic still; Videy must not invent a title card.
        self.assertFalse(hasattr(v, "write_poster"))
        self.assertFalse(hasattr(v, "poster_title"))
        self.assertEqual(v.FAILS_BEFORE_STOP, 3)

    def test_invalid_video_stderr(self):
        self.assertTrue(v.INVALID_VIDEO_RE.search("moov atom not found"))
        self.assertTrue(v.INVALID_VIDEO_RE.search("Error: Invalid data found when processing input"))
        self.assertTrue(v.INVALID_VIDEO_RE.search("[https] HTTP error 451 Unavailable For Legal Reasons"))
        self.assertTrue(v.INVALID_VIDEO_RE.search("Server returned 4XX Client Error, but not one of 40{0,1,3,4}"))
        self.assertFalse(v.INVALID_VIDEO_RE.search("Connection timed out"))
        self.assertFalse(v.INVALID_VIDEO_RE.search("HTTP error 503"))

    def test_grab_uses_same_ffmpeg_still_as_other_hosts(self):
        # poster-backfill grabFrame: scale=640:-2, -q:v 4. Videy grab() must match.
        with open(v.__file__, encoding="utf-8") as f:
            src = f.read()
        self.assertIn('"-vf", "scale=640:-2"', src)
        self.assertIn('"-q:v", "4"', src)


if __name__ == "__main__":
    unittest.main()

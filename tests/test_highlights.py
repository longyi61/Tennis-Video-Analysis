"""Local tests. FFmpeg generates video fixtures without any network access."""
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from backend import highlights, media


class HighlightTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.folder = Path(directory.name)

    def fixture(self, duration, rate, vf="null", with_audio=False):
        src = self.folder / "本地 片段.mp4"
        cmd = [media.FF, "-nostdin", "-loglevel", "error", "-f", "lavfi", "-i",
               f"testsrc2=size=160x90:duration={duration}:rate={rate}"]
        if with_audio:
            cmd.extend(["-f", "lavfi", "-i", f"anullsrc=r=8000:cl=mono:d={duration}", "-c:a", "aac"])
        subprocess.run([*cmd, "-vf", vf, "-fps_mode", "vfr", "-c:v", "libx264",
                        "-preset", "ultrafast", "-metadata", "title=private", src],
                       timeout=30, check=True)
        return src

    def test_validation(self):
        for invalid in ([], None, [[1, 2]]*601, ['0-1'], [[0]], [['0', 1]], [[False, 1]],
                        [[0, 10**500]], [[float("nan"), 1]], [[0, float("inf")]],
                        [[-1, 1]], [[2, 2]], [[1, 8]], [[1, 2], [1.9, 3]], [[1, 2], [0, .5]]):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                highlights._ranges(invalid, 5)
        self.assertEqual(highlights._ranges([[0, 1.2], [1.2, 2]], 2), [(0, 2000000)])

    def test_reject_untrusted_files(self):
        fake = self.folder / "playlist.mp4"
        fake.write_text("#EXTM3U\ninvalid\n")
        link = self.folder / "link"
        link.symlink_to(fake)
        for src in [self.folder, self.folder/"missing", link, fake]:
            with self.assertRaises(ValueError):
                highlights.render(src, [[0, 1]])

    def test_order_length_mute_and_aspect(self):
        src = self.fixture(4, 30, "setsar=3/2", True)
        original = src.read_bytes()
        out = highlights.render(src, [[.3, .9], [1, 1.5], [3, 3.2]])
        self.assertEqual(src.read_bytes(), original)
        self.assertEqual(out.parent, src.parent)
        info = json.loads(subprocess.check_output([
            media.PROBE, *media.INPUT, "-show_entries",
            "stream=codec_name,display_aspect_ratio,nb_frames,duration:format_tags=title", "-of", "json", out]))
        stream, = info["streams"]
        self.assertEqual(stream["codec_name"], "h264")
        self.assertEqual(stream["display_aspect_ratio"], "8:3")
        self.assertEqual(int(stream["nb_frames"]), 39)
        self.assertAlmostEqual(float(stream["duration"]), 1.3, places=4)
        self.assertNotIn("private", str(info))
        # Check the visible source frames on both sides of the cuts.
        def pixels(path):
            raw = subprocess.check_output([media.FF, *media.INPUT, "-i", path, "-vf", "scale=40:24",
                "-an", "-f", "rawvideo", "-fps_mode", "passthrough", "-pix_fmt", "gray", "-"])
            return [raw[i:i+960] for i in range(0, len(raw), 960)]
        source, result = pixels(src), pixels(out)
        for i, j in [(0, 9), (17, 26), (18, 30), (32, 44), (33, 90), (38, 95)]:
            self.assertLess(sum(abs(a-b) for a,b in zip(result[i], source[j]))/960, 3)

    def test_fractional_seek_does_not_include_the_exclusive_end_frame(self):
        src = self.fixture(14, 60)
        ranges = [[.183, 2.367], [5.917, 7.567], [10.567, 12.75]]
        source = media.timestamps(src)
        for intervals in (ranges, [ranges[-1]]):
            with self.subTest(intervals=intervals):
                expected = [t for a, b in intervals for t in source if a <= t < b]
                out = highlights.render(src, intervals)
                self.assertEqual(len(media.timestamps(out)), len(expected))

    def test_variable_timing(self):
        src = self.fixture(4, 30, "select='if(lt(t,2),not(mod(n,2)),1)'")
        out = highlights.render(src, [[.2, 1.2], [2.5, 3.5]])
        stamps = media.timestamps(out)
        self.assertEqual(len(stamps), 45)
        self.assertAlmostEqual(stamps[1], 1/15, places=4)
        self.assertAlmostEqual(stamps[15], 1, places=4)
        self.assertAlmostEqual(stamps[16], 1+1/30, places=4)

    def test_many_intervals(self):
        src = self.fixture(120, 30)
        out = highlights.render(src, [[i*.2, i*.2+.1] for i in range(600)])
        stamps = media.timestamps(out)
        self.assertEqual(len(stamps), 1800)
        self.assertTrue(all(abs(t-i/30)<.0001 for i,t in enumerate(stamps)))

    def test_cleanup_on_failure(self):
        src = self.fixture(1, 30)
        with patch.object(subprocess, "run", side_effect=subprocess.TimeoutExpired("ffmpeg", 1)), \
             patch.object(media, "metadata", return_value=(160, 90, 1, 30)), self.assertRaises(ValueError):
            highlights.render(src, [[0, .5]])
        self.assertEqual(list(self.folder.iterdir()), [src])

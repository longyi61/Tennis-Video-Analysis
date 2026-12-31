"""Timing hints remain independent of the visual shot list."""
import subprocess
import unittest
from unittest.mock import patch

from backend import media


class SoundCueTests(unittest.TestCase):
    def test_echoes_silence_and_sustained_noise(self):
        levels = [10] * 280
        levels[50], levels[76] = 350, 100
        levels[130:170] = [500] * 40
        levels[230] = 800
        self.assertEqual(media.transient_times(levels), [.5, 2.3])
        self.assertEqual(media.transient_times([0] * 120), [])

    def test_video_without_audio_can_still_be_analysed(self):
        with patch('backend.media.subprocess.check_output', side_effect=subprocess.CalledProcessError(1, 'ffmpeg')):
            self.assertEqual(media.sound_cues('no-audio.mp4', 5), [])

import tempfile
import unittest
from pathlib import Path
from unittest import mock

import library


class TrackPathTests(unittest.TestCase):
    def test_rejects_path_traversal(self):
        for bad in ("../evil", "a/b", "a\\b", "..", "a b"):
            with self.subTest(track_id=bad):
                with self.assertRaises(library.DownloadError):
                    library.track_path(bad)

    def test_missing_track_is_an_error(self):
        with self.assertRaises(library.DownloadError):
            library.track_path("does-not-exist-xyz")


class AdoptTrackTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.original = library.LIBRARY
        library.LIBRARY = Path(self.tmp.name)
        library.LIBRARY.mkdir(parents=True, exist_ok=True)

    def tearDown(self):
        library.LIBRARY = self.original
        self.tmp.cleanup()

    def test_adopt_moves_audio_under_the_existing_id(self):
        (library.LIBRARY / "fresh.wav").write_bytes(b"audio")
        name = library.adopt_track("fresh", "old")
        self.assertEqual(name, "old.wav")
        self.assertFalse((library.LIBRARY / "fresh.wav").exists())
        self.assertEqual((library.LIBRARY / "old.wav").read_bytes(), b"audio")

    def test_adopt_without_a_fresh_file_is_a_noop(self):
        self.assertEqual(library.adopt_track("missing", "old"), "")
        self.assertFalse((library.LIBRARY / "old.wav").exists())


class DownloadTests(unittest.TestCase):
    """download() must never treat or lose an existing <id>.wav."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.original = library.LIBRARY
        library.LIBRARY = Path(self.tmp.name)
        self.convert_ok = True
        self.converted_from = None

    def tearDown(self):
        library.LIBRARY = self.original
        self.tmp.cleanup()

    def _fake_run(self, cmd, **_kwargs):
        result = mock.Mock(returncode=0, stderr="")
        if "yt_dlp" in cmd:
            template = cmd[cmd.index("-o") + 1]
            Path(template.replace("%(ext)s", "webm")).write_bytes(b"webm")
            Path(template.replace("%(ext)s", "info.json")).write_text(
                '{"title": "Song", "duration": 3}', encoding="utf-8")
        else:  # ffmpeg
            self.converted_from = Path(cmd[cmd.index("-i") + 1])
            if self.convert_ok:
                Path(cmd[-1]).write_bytes(b"new-audio")
            else:
                result.returncode, result.stderr = 1, "boom"
        return result

    def _download(self):
        with mock.patch.object(library.subprocess, "run", self._fake_run):
            return library.download("https://example.test/v", track_id="abc")

    def test_redownload_replaces_existing_audio(self):
        (library.LIBRARY / "abc.wav").write_bytes(b"old-audio")
        track = self._download()
        self.assertEqual(track["title"], "Song")
        self.assertEqual(self.converted_from.suffix, ".webm")
        self.assertEqual((library.LIBRARY / "abc.wav").read_bytes(), b"new-audio")
        self.assertEqual([f.name for f in library.LIBRARY.iterdir()], ["abc.wav"])

    def test_failed_conversion_keeps_existing_audio(self):
        (library.LIBRARY / "abc.wav").write_bytes(b"old-audio")
        self.convert_ok = False
        with self.assertRaises(library.DownloadError):
            self._download()
        self.assertEqual((library.LIBRARY / "abc.wav").read_bytes(), b"old-audio")
        self.assertEqual([f.name for f in library.LIBRARY.iterdir()], ["abc.wav"])


if __name__ == "__main__":
    unittest.main()

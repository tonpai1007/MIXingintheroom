import tempfile
import unittest
from pathlib import Path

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


if __name__ == "__main__":
    unittest.main()

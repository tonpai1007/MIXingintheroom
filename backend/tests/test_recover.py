import tempfile
import unittest
from pathlib import Path
from unittest import mock

import db
import library
import recover


class RecoverTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = db.DB_PATH
        self.library_path = library.LIBRARY
        db.DB_PATH = Path(self.tmp.name) / "dj.db"
        library.LIBRARY = Path(self.tmp.name) / "library"
        library.LIBRARY.mkdir(parents=True, exist_ok=True)
        self.manifest = Path(self.tmp.name) / "sources.tsv"
        self.manifest.write_text(
            "# id\ttitle\tsource_url\n"
            "one\tAlpha\thttp://x/1\n"
            "two\tBeta\t\n"
            "three\tGamma\thttp://x/3\n",
            encoding="utf-8",
        )
        (library.LIBRARY / "three.wav").write_bytes(b"audio")

    def tearDown(self):
        db.DB_PATH = self.db_path
        library.LIBRARY = self.library_path
        self.tmp.cleanup()

    def test_replays_only_missing_audio_with_a_url(self):
        def fake_download(url, track_id=None):
            fresh_id = track_id or "fresh"
            (library.LIBRARY / f"{fresh_id}.wav").write_bytes(b"audio")
            return {
                "id": fresh_id, "title": "Alpha", "uploader": "u",
                "duration": 1.0, "file": f"{fresh_id}.wav", "source_url": url,
            }

        with mock.patch.object(recover.library, "download", fake_download):
            result = recover.recover(self.manifest)
        self.assertEqual(result["restored"], ["one"])
        self.assertEqual([s["id"] for s in result["skipped"]], ["two", "three"])
        self.assertEqual(result["failed"], [])
        self.assertTrue((library.LIBRARY / "one.wav").exists())

    def test_missing_manifest_is_an_error(self):
        with self.assertRaises(FileNotFoundError):
            recover.recover(Path(self.tmp.name) / "absent.tsv")


if __name__ == "__main__":
    unittest.main()

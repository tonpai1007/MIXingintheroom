import tempfile
import unittest
from pathlib import Path

import db


class DbTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.original_path = db.DB_PATH
        db.DB_PATH = Path(self.tmp.name) / "test.db"
        db._initialized = False

    def tearDown(self):
        db.DB_PATH = self.original_path
        db._initialized = False
        self.tmp.cleanup()

    def _track(self, track_id, title, bpm=None, camelot=None):
        db.upsert_track({
            "id": track_id, "title": title, "uploader": "u",
            "duration": 10.0, "file": f"{track_id}.wav",
        })
        if bpm is not None or camelot:
            db.set_analysis(track_id, bpm, "C maj", camelot, 1)

    def test_upsert_and_get(self):
        self._track("a", "Alpha")
        self.assertEqual(db.get_track("a")["title"], "Alpha")
        self.assertIsNone(db.get_track("missing"))

    def test_sort_by_bpm(self):
        self._track("a", "Alpha", bpm=128)
        self._track("b", "Beta", bpm=120)
        self._track("c", "Gamma")
        ordered = [t["id"] for t in db.list_tracks(sort="bpm")]
        self.assertEqual(ordered, ["b", "a", "c"])

    def test_sort_by_key(self):
        self._track("a", "Alpha", bpm=120, camelot="10B")
        self._track("b", "Beta", bpm=120, camelot="2A")
        ordered = [t["id"] for t in db.list_tracks(sort="key")]
        self.assertEqual(ordered, ["b", "a"])

    def test_search(self):
        self._track("a", "Midnight City")
        self._track("b", "Other")
        found = db.list_tracks(q="midnight")
        self.assertEqual([t["id"] for t in found], ["a"])

    def test_delete_removes_track_and_jobs(self):
        self._track("a", "Alpha")
        db.create_job("j1", "a", "separate")
        db.delete_track("a")
        self.assertIsNone(db.get_track("a"))
        self.assertIsNone(db.get_job("j1"))

    def test_job_lifecycle(self):
        job = db.create_job("j1", "a", "separate")
        self.assertEqual(job["status"], "queued")
        claimed = db.claim_next_job()
        self.assertEqual(claimed["id"], "j1")
        self.assertEqual(claimed["status"], "running")
        db.finish_job("j1", "done", result={"stems": {"vocals": "x"}})
        done = db.get_job("j1")
        self.assertEqual(done["status"], "done")
        self.assertEqual(done["result"]["stems"]["vocals"], "x")


if __name__ == "__main__":
    unittest.main()

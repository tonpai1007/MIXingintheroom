import tempfile
import unittest
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

import db
import library
import main
import metadata
import stems


class ApiRouteTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = db.DB_PATH
        self.library_path = library.LIBRARY
        db.DB_PATH = Path(self.tmp.name) / "dj.db"
        library.LIBRARY = Path(self.tmp.name) / "library"
        library.LIBRARY.mkdir(parents=True, exist_ok=True)
        db._initialized = False
        self.client = TestClient(main.app)

    def tearDown(self):
        db.DB_PATH = self.db_path
        library.LIBRARY = self.library_path
        db._initialized = False
        self.tmp.cleanup()

    def _track(self, track_id="old", title="Alpha", source_url=""):
        db.upsert_track({
            "id": track_id, "title": title, "uploader": "u",
            "duration": 10.0, "file": f"{track_id}.wav", "source_url": source_url,
        })

    def test_session_state_roundtrip(self):
        state = {"cuesByTrack": {"x": {"1": 1.5}}, "cross": 0.3}
        written = self.client.post("/api/session", json=state)
        self.assertEqual(written.status_code, 200)
        self.assertEqual(written.json(), state)
        self.assertEqual(self.client.get("/api/session").json(), state)

    def test_enrich_lookup_failure_becomes_503(self):
        track = {"id": "x", "title": "Song", "artist": ""}
        with mock.patch.object(library, "get_track", return_value=track), \
             mock.patch.object(metadata, "search", side_effect=RuntimeError("busy")):
            response = self.client.post("/api/enrich/x")
        self.assertEqual(response.status_code, 503)
        self.assertIn("busy or unreachable", response.json()["detail"])

    def test_enrich_no_match_is_404(self):
        track = {"id": "x", "title": "Song", "artist": ""}
        with mock.patch.object(library, "get_track", return_value=track), \
             mock.patch.object(metadata, "search", return_value=None):
            response = self.client.post("/api/enrich/x")
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.json()["detail"], "No MusicBrainz match found")

    def test_download_adopts_metadata_only_track_and_writes_manifest(self):
        self._track()
        url = "https://youtube.example/watch?v=1"

        def fake_download(source, track_id=None):
            fresh_id = track_id or "fresh"
            (library.LIBRARY / f"{fresh_id}.wav").write_bytes(b"audio")
            return {
                "id": fresh_id, "title": "Alpha", "uploader": "u",
                "duration": 10.0, "file": f"{fresh_id}.wav", "source_url": source,
            }

        with mock.patch.object(library, "download", fake_download):
            response = self.client.post("/api/download", json={"url": url})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["id"], "old")
        self.assertEqual(db.get_track("old")["source_url"], url)
        self.assertTrue((library.LIBRARY / "old.wav").exists())
        manifest = (db.DB_PATH.parent / "sources.tsv").read_text(encoding="utf-8")
        self.assertIn(url, manifest)
        self.assertIn("Alpha", manifest)

    def test_redownload_without_saved_url_is_rejected(self):
        self._track()
        response = self.client.post("/api/redownload/old")
        self.assertEqual(response.status_code, 400)
        self.assertIn("No source URL", response.json()["detail"])

    def test_metadata_only_track_can_be_deleted(self):
        self._track()
        with mock.patch.object(stems, "delete_stems"):
            response = self.client.delete("/api/tracks/old")
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(db.get_track("old"))


if __name__ == "__main__":
    unittest.main()

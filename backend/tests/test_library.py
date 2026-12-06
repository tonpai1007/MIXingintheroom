import unittest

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


if __name__ == "__main__":
    unittest.main()

import json
import unittest
import urllib.error
from unittest import mock

import metadata


def _rec(mbid, title, artist, score=100):
    return {
        "id": mbid,
        "title": title,
        "score": score,
        "artist-credit": [{"name": artist}],
        "releases": [{"title": "Album", "date": "2024-01-02"}],
    }


class _Response:
    def __init__(self, payload):
        self.payload = payload

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def read(self):
        return json.dumps(self.payload).encode()


class CleanTitleTests(unittest.TestCase):
    def test_strips_official_video_noise(self):
        self.assertEqual(
            metadata._clean_title("Daft Punk - One More Time (Official Video)"),
            "Daft Punk - One More Time",
        )

    def test_strips_lyrics_and_audio_tags(self):
        self.assertEqual(
            metadata._clean_title("Song [Official Audio]"),
            "Song",
        )

    def test_plain_title_is_unchanged(self):
        self.assertEqual(metadata._clean_title("Just A Title"), "Just A Title")


class FetchRetryTests(unittest.TestCase):
    def test_retries_transient_503_then_succeeds(self):
        busy = urllib.error.HTTPError("http://example", 503, "busy", {}, None)
        with mock.patch.object(metadata.urllib.request, "urlopen",
                               side_effect=[busy, busy, _Response({"ok": True})]) as opener, \
             mock.patch.object(metadata.time, "sleep") as sleeper, \
             mock.patch.object(metadata, "_throttle"):
            data = metadata._fetch("http://example")
        self.assertEqual(data, {"ok": True})
        self.assertEqual(opener.call_count, 3)
        self.assertEqual([c.args[0] for c in sleeper.call_args_list], [2.0, 4.0])

    def test_gives_up_after_all_attempts(self):
        busy = urllib.error.HTTPError("http://example", 503, "busy", {}, None)
        with mock.patch.object(metadata.urllib.request, "urlopen", side_effect=busy) as opener, \
             mock.patch.object(metadata.time, "sleep"), \
             mock.patch.object(metadata, "_throttle"):
            with self.assertRaises(urllib.error.HTTPError):
                metadata._fetch("http://example", attempts=3)
        self.assertEqual(opener.call_count, 3)


class SearchTests(unittest.TestCase):
    def test_splits_artist_from_noisy_title(self):
        title, artist = metadata._split_credit(
            "Kanye West - Good Things Don't Last [TGFD]"
        )
        self.assertEqual((title, artist), ("Good Things Don't Last", "Kanye West"))

    def test_uses_artist_from_title(self):
        queries = []

        def fake(query, artist):
            queries.append((query, artist))
            return [_rec("m1", "Good Things Don't Last", "Kanye West")] \
                if artist == "Kanye West" else []

        with mock.patch.object(metadata, "_search_records", fake):
            found = metadata.search("Kanye West - Good Things Don't Last [TGFD]", "")
        self.assertEqual(found["mbid"], "m1")
        self.assertEqual(queries[0], ("Good Things Don't Last", "Kanye West"))

    def test_uploader_fallback_when_artist_credit_is_noisy(self):
        def fake(query, artist):
            if artist == "Some Writer":
                return [_rec("wrong", "In Love With Myself", "David Guetta")]
            if artist == "Petite Meller":
                return [_rec("right", "In Love With Myself", "Petite Meller")]
            return []

        with mock.patch.object(metadata, "_search_records", fake):
            found = metadata.search("In Love With Myself", "Some Writer", "Petite Meller")
        self.assertEqual(found["mbid"], "right")

    def test_never_guesses_a_title_only_match_when_artist_is_known(self):
        def fake(query, artist):
            return [_rec("wrong", "In Love With Myself", "David Guetta")] \
                if not artist else []

        with mock.patch.object(metadata, "_search_records", fake):
            self.assertIsNone(metadata.search("In Love With Myself", "Petite Meller"))

    def test_rejects_weak_and_mismatched_titles(self):
        for records in ([_rec("low", "In Love With Myself", "Petite Meller", score=40)],
                        [_rec("off", "Something Else", "Petite Meller")]):
            with self.subTest(records=records):
                with mock.patch.object(metadata, "_search_records", return_value=records):
                    self.assertIsNone(metadata.search("In Love With Myself", ""))

    def test_title_only_lookup_when_no_artist_clue(self):
        with mock.patch.object(metadata, "_search_records",
                               return_value=[_rec("only", "Unknown Song", "Someone")]):
            found = metadata.search("Unknown Song")
        self.assertEqual(found["mbid"], "only")


    def test_artist_credit_keeps_join_phrases(self):
        joined = {"artist-credit": [{"name": "A", "joinphrase": " & "}, {"name": "B"}]}
        self.assertEqual(metadata._artist_credit(joined), "A & B")
        plain = {"artist-credit": [{"name": "A"}, {"name": "B"}]}
        self.assertEqual(metadata._artist_credit(plain), "A, B")


if __name__ == "__main__":
    unittest.main()

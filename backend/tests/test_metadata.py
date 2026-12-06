import unittest

import metadata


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


if __name__ == "__main__":
    unittest.main()

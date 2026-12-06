import unittest

import harmonic


class ToCamelotTests(unittest.TestCase):
    def test_known_majors(self):
        self.assertEqual(harmonic.to_camelot("C maj"), "8B")
        self.assertEqual(harmonic.to_camelot("B maj"), "1B")
        self.assertEqual(harmonic.to_camelot("F# maj"), "2B")

    def test_known_minors(self):
        self.assertEqual(harmonic.to_camelot("A min"), "8A")
        self.assertEqual(harmonic.to_camelot("F# min"), "11A")

    def test_unknown_or_malformed(self):
        self.assertIsNone(harmonic.to_camelot(""))
        self.assertIsNone(harmonic.to_camelot("H maj"))
        self.assertIsNone(harmonic.to_camelot("C"))


class IsHarmonicTests(unittest.TestCase):
    def test_same_key(self):
        self.assertTrue(harmonic.is_harmonic("8B", "8B"))

    def test_relative_major_minor(self):
        self.assertTrue(harmonic.is_harmonic("8B", "8A"))

    def test_neighboring_same_letter(self):
        self.assertTrue(harmonic.is_harmonic("8B", "9B"))
        self.assertTrue(harmonic.is_harmonic("8B", "7B"))

    def test_wheel_wraps(self):
        self.assertTrue(harmonic.is_harmonic("1B", "12B"))
        self.assertTrue(harmonic.is_harmonic("12B", "1B"))

    def test_distant_keys(self):
        self.assertFalse(harmonic.is_harmonic("8B", "10B"))
        self.assertFalse(harmonic.is_harmonic("8B", "2A"))

    def test_missing_codes(self):
        self.assertFalse(harmonic.is_harmonic(None, "8B"))
        self.assertFalse(harmonic.is_harmonic("8B", ""))


class EnergyBoostTests(unittest.TestCase):
    def test_harmonic_needs_no_shift(self):
        self.assertEqual(harmonic.energy_boost("8B", "9B"), 0)

    def test_shortest_shift_is_bounded(self):
        shift = harmonic.energy_boost("8B", "2B")
        self.assertLessEqual(abs(shift), 6)


if __name__ == "__main__":
    unittest.main()

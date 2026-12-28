import unittest

from textkit.truncate import truncate


class TruncateTests(unittest.TestCase):
    def test_short_text_is_unchanged(self):
        self.assertEqual(truncate("hello", 10), "hello")

    def test_long_text_ends_with_an_ellipsis(self):
        self.assertTrue(truncate("hello wonderful world", 12).endswith("…"))


if __name__ == "__main__":
    unittest.main()

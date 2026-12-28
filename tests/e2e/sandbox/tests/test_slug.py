import unittest

from textkit.slug import slugify


class SlugifyTests(unittest.TestCase):
    def test_words_are_joined_with_hyphens(self):
        self.assertEqual(slugify("Hello World"), "hello-world")

    def test_runs_of_punctuation_collapse(self):
        self.assertEqual(slugify("a -- b"), "a-b")


if __name__ == "__main__":
    unittest.main()

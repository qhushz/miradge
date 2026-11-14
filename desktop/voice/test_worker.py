import unittest
from worker import format_dictation, is_wake_phrase

class VoiceTextTests(unittest.TestCase):
    def test_dictation_punctuation(self):
        self.assertEqual(format_dictation("hello comma how are you question mark new line thank you"),
                         "Hello, how are you?\nThank you.")
    def test_dictation_paragraph(self):
        self.assertEqual(format_dictation("first line new paragraph second line"),
                         "First line\n\nsecond line.")
    def test_wake_phrase_variants(self):
        self.assertTrue(is_wake_phrase("hey nixi"))
        self.assertTrue(is_wake_phrase("HEY NIXIE please listen"))
        self.assertTrue(is_wake_phrase("hey nixy"))
        self.assertFalse(is_wake_phrase("hello there"))
        self.assertFalse(is_wake_phrase("nixi"))

if __name__ == "__main__":
    unittest.main()

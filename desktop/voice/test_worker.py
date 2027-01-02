import stat
import tempfile
import unittest
import zipfile
from pathlib import Path
from worker import format_dictation, find_script_progress, is_wake_phrase, safe_extract_zip, script_tokens, strip_wake_prefix

class VoiceTextTests(unittest.TestCase):
    def test_dictation_punctuation(self):
        self.assertEqual(format_dictation("hello comma how are you question mark new line thank you"),
                         "Hello, how are you?\nThank you.")
    def test_dictation_paragraph(self):
        self.assertEqual(format_dictation("first line new paragraph second line"),
                         "First line\n\nSecond line.")
    def test_wake_phrase_variants(self):
        self.assertTrue(is_wake_phrase("hey miradge"))
        self.assertTrue(is_wake_phrase("HEY MIRADGE please listen"))
        self.assertTrue(is_wake_phrase("hey mirage"))
        self.assertTrue(is_wake_phrase("hay miradge"))
        self.assertTrue(is_wake_phrase("hi my rage"))
        self.assertTrue(is_wake_phrase("mirage"))
        self.assertTrue(is_wake_phrase("mirage open chrome"))
        self.assertEqual(strip_wake_prefix("mirage open chrome"), "open chrome")
        self.assertEqual(strip_wake_prefix("hey mirage open chrome"), "open chrome")
        self.assertFalse(is_wake_phrase("a mirage in the desert"))
        self.assertFalse(is_wake_phrase("hey nixi"))
        self.assertFalse(is_wake_phrase("hello there"))
        self.assertTrue(is_wake_phrase("miradge"))  # just the name works: the user asked for it

    def test_wake_phrase_is_removed_before_command_parsing(self):
        self.assertEqual(strip_wake_prefix("hey miradge, open Chrome"), "open Chrome")
        self.assertEqual(strip_wake_prefix("hay miradge open Chrome"), "open Chrome")
        self.assertEqual(strip_wake_prefix("hey mirage"), "")
        self.assertEqual(strip_wake_prefix("HEY MIRADGE search for birds on YouTube"), "search for birds on YouTube")
        self.assertEqual(strip_wake_prefix("hey mirage, open Chrome"), "open Chrome")
        self.assertEqual(strip_wake_prefix("hey nixi, open Chrome"), "hey nixi, open Chrome")
        self.assertEqual(strip_wake_prefix("hey miradge: open Gmail"), "open Gmail")
        self.assertEqual(strip_wake_prefix("Okay, hey miradge: open Calculator"), "open Calculator")
        self.assertEqual(strip_wake_prefix("please hey miradge open Google"), "open Google")
        self.assertEqual(strip_wake_prefix("open Chrome"), "open Chrome")

    def test_teleprompter_follows_incremental_speech_without_rewinding(self):
        script = script_tokens("Today we will build MIRADGE and make it easier for everyone.")
        progress = find_script_progress(script, script_tokens("we will build MIRADGE"), 0)
        self.assertEqual(progress, 5)
        progress = find_script_progress(script, script_tokens("today we will build MIRADGE"), progress)
        self.assertEqual(progress, 5)
        self.assertEqual(find_script_progress(script, script_tokens("make it easier"), progress), 9)

    def test_zip_extraction_rejects_path_traversal(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            archive = root / "unsafe.zip"
            destination = root / "models"
            with zipfile.ZipFile(archive, "w") as package:
                package.writestr("../escaped.txt", "not allowed")
            with self.assertRaisesRegex(RuntimeError, "unsafe path"):
                safe_extract_zip(archive, destination)
            self.assertFalse((root / "escaped.txt").exists())

    def test_zip_extraction_rejects_symlink_entries(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            archive = root / "symlink.zip"
            destination = root / "models"
            link = zipfile.ZipInfo("model-link")
            link.create_system = 3
            link.external_attr = (stat.S_IFLNK | 0o777) << 16
            with zipfile.ZipFile(archive, "w") as package:
                package.writestr(link, "../outside.txt")
            with self.assertRaisesRegex(RuntimeError, "symbolic link"):
                safe_extract_zip(archive, destination)
            self.assertFalse((destination / "model-link").exists())

if __name__ == "__main__":
    unittest.main()

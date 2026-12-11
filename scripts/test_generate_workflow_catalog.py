import importlib.util
import shutil
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path


SCRIPT = Path(__file__).with_name("generate_workflow_catalog.py")
SPEC = importlib.util.spec_from_file_location("generate_workflow_catalog", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(MODULE)


class WorkflowCatalogGeneratorTests(unittest.TestCase):
    def test_loads_all_references_with_truthful_source_metadata(self):
        root = Path(__file__).parents[1]
        entries = MODULE.load_catalog(root)

        self.assertEqual(len(entries), 57)
        self.assertEqual(entries[0]["id"], "W001")
        self.assertEqual(entries[0]["platform"], "facebook")
        self.assertEqual(entries[0]["catalogCategory"], "publish")
        self.assertEqual(entries[0]["status"], "BLOCKED")
        self.assertEqual(entries[-1]["id"], "W057")
        self.assertEqual(sum(item["status"] == "BLOCKED" for item in entries), 37)
        self.assertEqual(sum(item["status"] == "DEFERRED" for item in entries), 20)

    def test_rejects_duplicate_ids(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            phase = root / "docs/phases/P05"
            phase.mkdir(parents=True)
            source = Path(__file__).parents[1] / "docs/phases/P05"
            for path in source.glob("W*.md"):
                shutil.copy2(path, phase / path.name)
            duplicate = phase / "W002.md"
            duplicate.write_text(duplicate.read_text().replace("id: W002", "id: W001", 1))

            with self.assertRaisesRegex(ValueError, "duplicate workflow ID"):
                MODULE.load_catalog(root)

    def test_rejects_missing_or_unknown_metadata(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            phase = root / "docs/phases/P05"
            phase.mkdir(parents=True)
            source = Path(__file__).parents[1] / "docs/phases/P05"
            for path in source.glob("W*.md"):
                shutil.copy2(path, phase / path.name)
            invalid = phase / "W003.md"
            invalid.write_text(invalid.read_text().replace("catalog_category: publish\n", "", 1))

            with self.assertRaisesRegex(ValueError, "catalog_category"):
                MODULE.load_catalog(root)

    def test_rejects_platform_metadata_that_conflicts_with_reference_title(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            phase = root / "docs/phases/P05"
            phase.mkdir(parents=True)
            source = Path(__file__).parents[1] / "docs/phases/P05"
            for path in source.glob("W*.md"):
                shutil.copy2(path, phase / path.name)
            invalid = phase / "W001.md"
            invalid.write_text(invalid.read_text().replace("platform: facebook", "platform: tiktok", 1))

            with self.assertRaisesRegex(ValueError, "platform does not match title"):
                MODULE.load_catalog(root)

    def test_check_mode_detects_stale_generated_json(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            phase = root / "docs/phases/P05"
            phase.mkdir(parents=True)
            source = Path(__file__).parents[1] / "docs/phases/P05"
            for path in source.glob("W*.md"):
                shutil.copy2(path, phase / path.name)
            output = root / "src-tauri/resources/workflow_catalog.json"
            output.parent.mkdir(parents=True)
            output.write_text("[]\n")

            with redirect_stdout(StringIO()):
                result = MODULE.main(["--root", str(root), "--check"])

            self.assertEqual(result, 1)


if __name__ == "__main__":
    unittest.main()

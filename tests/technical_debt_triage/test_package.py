"""Packaging invariants and synthetic fixture grounding, not an LLM evaluator."""
import contextlib
import hashlib
import importlib.util
import io
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("build_triage", ROOT / "tools/build_triage.py")
builder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(builder)
PACKAGE = ROOT / "skills/technical-debt-triage"
FIXTURE = Path(__file__).parent / "fixtures/mixed"


class Packaging(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.copy = Path(self.tmp.name) / "package"
        shutil.copytree(PACKAGE, self.copy)

    def test_archive_extracts_to_exact_reviewed_files(self):
        data = builder.validate(self.copy)
        with zipfile.ZipFile(io.BytesIO(builder.archive_bytes(data))) as archive:
            self.assertIsNone(archive.testzip())
            self.assertEqual(set(archive.namelist()), set(builder.FILES))
            self.assertIn("SKILL.md", archive.namelist())
            for name in archive.namelist():
                self.assertFalse(name.startswith("/"))
                self.assertNotIn("..", Path(name).parts)
                self.assertEqual(archive.read(name), data[name])

    def test_reproducible_bytes(self):
        data = builder.validate(self.copy)
        self.assertEqual(builder.archive_bytes(data), builder.archive_bytes(data))

    def test_rejects_unreviewed_extra_file(self):
        (self.copy / ".env").write_text("fictional placeholder")
        with self.assertRaises(ValueError):
            builder.validate(self.copy)

    def test_rejects_missing_reference(self):
        (self.copy / "references/signals.md").unlink()
        with self.assertRaises(ValueError):
            builder.validate(self.copy)

    def test_rejects_symlink(self):
        (self.copy / "USAGE.md").unlink()
        (self.copy / "USAGE.md").symlink_to(PACKAGE / "USAGE.md")
        with self.assertRaises(ValueError):
            builder.validate(self.copy)

    def test_rejects_escaping_link(self):
        with (self.copy / "SKILL.md").open("a") as file:
            file.write("\n[bad](../outside.md)\n")
        with self.assertRaises(ValueError):
            builder.validate(self.copy)

    def test_rejects_license_loss(self):
        (self.copy / "LICENSE").write_text("MIT")
        with self.assertRaises(ValueError):
            builder.validate(self.copy)

    def test_command_is_self_contained_and_synchronized(self):
        command = builder.render_command(builder.validate(self.copy))
        self.assertEqual((ROOT / "scan-debt.md").read_text(), command)
        self.assertNotIn("](references/", command)

    def test_output_never_overwrites(self):
        output = Path(self.tmp.name) / "existing.zip"
        output.write_bytes(b"existing user data")
        old_argv = sys.argv
        self.addCleanup(setattr, sys, "argv", old_argv)
        sys.argv = ["build_triage.py", "--output", str(output)]
        with self.assertRaises(FileExistsError):
            builder.main()
        self.assertEqual(output.read_bytes(), b"existing user data")

    def test_check_cannot_write(self):
        output = Path(self.tmp.name) / "not-created.zip"
        old_argv = sys.argv
        self.addCleanup(setattr, sys, "argv", old_argv)
        for flags in (["--output", str(output)], ["--sync-command"]):
            sys.argv = ["build_triage.py", "--check", *flags]
            with contextlib.redirect_stderr(io.StringIO()):
                with self.assertRaises(SystemExit) as error:
                    builder.main()
            self.assertEqual(error.exception.code, 2)
        self.assertFalse(output.exists())


class FixtureGrounding(unittest.TestCase):
    """Execute only locally authored, reviewed toy fixture code, offline."""
    @classmethod
    def setUpClass(cls):
        cls.old_path = sys.path[:]
        sys.path.insert(0, str(FIXTURE))
        import api
        cls.api = api

    @classmethod
    def tearDownClass(cls):
        sys.path[:] = cls.old_path
        for name in ("api", "inventory"):
            sys.modules.pop(name, None)

    def test_shared_cause_affects_both_entrypoints(self):
        for entry in (self.api.reserve_http, self.api.reserve_job):
            for quantity in (-2, 0):
                with self.subTest(entry=entry.__name__, quantity=quantity):
                    stock = {"example": 5}
                    # Demonstrate the original defect, not a corrected implementation.
                    result = entry(stock, {"sku": "example", "quantity": quantity})
                    self.assertEqual(result, 5 - quantity)

    def test_ordinary_reservation_and_insufficient_stock(self):
        self.assertEqual(self.api.reserve_http({"example": 5}, {"sku": "example", "quantity": 2}), 3)
        with self.assertRaises(ValueError):
            self.api.reserve_http({"example": 1}, {"sku": "example", "quantity": 2})

    def test_cli_logging_signal_is_required_output(self):
        spec = importlib.util.spec_from_file_location("fixture_cli", FIXTURE / "cli.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            module.emit({"ok": True})
        self.assertEqual(output.getvalue(), '{"ok": true}\n')

    def test_fixtures_unchanged_by_in_memory_execution(self):
        paths = sorted(p for p in FIXTURE.rglob("*") if p.is_file() and "__pycache__" not in p.parts)
        before = {str(p): hashlib.sha256(p.read_bytes()).hexdigest() for p in paths}
        self.api.reserve_job({"example": 5}, {"sku": "example", "quantity": 2})
        self.assertEqual(before, {str(p): hashlib.sha256(p.read_bytes()).hexdigest() for p in paths})


if __name__ == "__main__":
    unittest.main()

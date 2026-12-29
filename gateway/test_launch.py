"""The offline check and an explicit data directory never need a home directory."""

from contextlib import redirect_stdout
import io
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "engine"))
import start
from registry import fixture


class StartupTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(redirect_stdout(io.StringIO()))
        self.home = self.enterContext(patch.object(Path, "home", side_effect=RuntimeError("unavailable")))
        self.enterContext(patch.object(start, "verify_renderer"))
        self.build = self.enterContext(patch.object(start, "app_at"))
        self.listener = self.enterContext(patch.object(start.server, "LocalServer"))

    def test_self_test_only_uses_temporary_state(self):
        self.build.side_effect = lambda db, _: type("Offline", (), {"registry": fixture.make_app(db)})()
        start.run(start.parse_args(["--check"]))
        self.home.assert_not_called()
        self.listener.assert_not_called()
        self.assertFalse(self.build.call_args.args[0].exists())

    def test_explicit_directory_works_without_a_profile(self):
        with TemporaryDirectory() as tmp:
            target = Path(tmp).resolve() / "isolated state"
            args = start.parse_args(["--data", str(target)])
            start.run(args)
            self.home.assert_not_called()
            self.assertTrue(target.is_dir())
            self.build.assert_called_once_with(target / "directory.sqlite", args)
            self.listener.assert_called_once()

    def test_missing_default_has_actionable_error(self):
        with self.assertRaisesRegex(ValueError, "--data"):
            start.run(start.parse_args([]))
        self.build.assert_not_called()
        self.listener.assert_not_called()

    def test_checkout_remains_excluded(self):
        with self.assertRaisesRegex(ValueError, "outside"):
            start.run(start.parse_args(["--data", str(ROOT)]))
        self.home.assert_not_called()
        self.build.assert_not_called()


if __name__ == "__main__":
    unittest.main()

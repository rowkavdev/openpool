"""Public studio snapshot reader for a host that never needs network credentials."""

from contextlib import ExitStack
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from agentkit import selection, usage
from agentkit.planner import Allowance, Planner
from registry import fixture
from registry.api import App
from registry.local import LocalDirectory
from registry.store import Directory

PATH = "/v1/repos/example/core/candidates"
ROOT = Path(__file__).resolve().parents[2]


class LocalReaderTests(unittest.TestCase):
    def setUp(self):
        ctx = ExitStack()
        self.addCleanup(ctx.close)
        self.root = Path(ctx.enter_context(TemporaryDirectory())).absolute()
        self.clock = ctx.enter_context(patch("registry.local.time.time", return_value=fixture.NOW))
        for name in ("socket.getaddrinfo", "socket.socket", "subprocess.Popen", "os.system"):
            ctx.enter_context(patch(name, side_effect=AssertionError("offline only")))
        self.path = self.root / "directory.sqlite.public"
        self.client = LocalDirectory(self.path)

    def registry(self):
        origin = fixture.Origin()
        api = App(Directory(self.path, origin, clock=origin.clock))
        status, _ = api.request("POST", "/v1/check", b'{"url":"https://github.com/example/core"}',
                                "application/json")
        self.assertEqual(status, 200)
        return api

    def test_matches_live_public_shape_but_does_not_mutate_or_refresh(self):
        registry = self.registry()
        initial = self.path.read_bytes()
        expected = registry.request("GET", PATH)
        self.assertEqual(self.client.request("GET", PATH), expected)
        self.assertEqual(expected[1]["issues"], list(range(1, 9)))
        self.assertIsNone(expected[1]["claimed"])
        self.clock.return_value += 3600
        self.assertEqual(self.client.request("GET", PATH)[0], 404)
        self.assertEqual(self.path.read_bytes(), initial)

    def test_local_public_data_to_host_recheck(self):
        self.registry()
        ledger = self.root / "account.sqlite"
        usage.initialize(ledger)
        policy = selection.loads((ROOT / "examples/selection/public-review.json").read_bytes())["approvals"]
        host = Planner(directory=self.client, ledger=ledger, approvals=lambda: policy,
                       allowance=lambda: Allowance(4000, 100, True), clock=lambda: fixture.NOW)
        self.assertEqual(len(host.offer()), 1)
        result = host.review("example/core#4")
        self.assertEqual((result["status"], result["holdCoverage"], result["authorized"]),
                         ("suggested", "unknown", False))
        host.offer()
        with sqlite3.connect(self.path) as db:
            db.execute("UPDATE projects SET visible=0")
        db.close()
        self.assertEqual(host.review("example/core#4")["reason"], "directory_unavailable")

    def test_no_sample_database(self):
        fixture.make_app(self.path)
        self.assertEqual(self.client.request("GET", PATH)[0], 503)

    def test_no_creation_or_fallback(self):
        self.assertEqual(self.client.request("GET", PATH)[0], 503)
        self.assertFalse(self.path.exists())
        self.path.write_bytes(b"wrong format")
        self.assertEqual(self.client.request("GET", PATH)[0], 503)

    def test_only_one_get_shape(self):
        for method, path in [("POST", PATH), ("GET", "/v1/search"), ("GET", PATH + "?q=test"),
                             ("GET", PATH.replace("core", "..")), ("GET", "/v1/check")]:
            self.assertEqual(self.client.request(method, path)[0], 400)
        self.assertFalse(self.path.exists())

    def test_requires_absolute_public_studio_path(self):
        for bad in ("store.sqlite.public", "//example/path/db.sqlite.public", "file:store.sqlite.public",
                    self.root / "directory.sqlite", self.root / "database.db"):
            with self.assertRaises(ValueError):
                LocalDirectory(bad)


if __name__ == "__main__":
    unittest.main()

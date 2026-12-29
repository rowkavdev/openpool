"""Exercise all operator modes without accounts, network traffic or a clock change."""
from base64 import b64encode
from contextlib import ExitStack
import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch

import server

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "engine"), str(ROOT / "engine/tests")]
from registry.github import PublicREST
from registry.fixture import NOW
from registry.observed import ObservedDirectory
from registry.scale import ServiceObservedDirectory
from scale_lab import Metered
from test_observed import A, B, DEV, SECRET_TEXT

APP = ("FakeOperatorA", "OnlyForThisTestB")
HEADER = "Basic " + b64encode(":".join(APP).encode()).decode()
FIND = "Bearer offline-operator-test"


class Operator(unittest.TestCase):
    def setUp(self):
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        self.tmp = Path(self.stack.enter_context(tempfile.TemporaryDirectory()))
        self.origin = Metered(5000)
        self.origin.add_pr(A, 34)
        self.calls = []
        self.stack.enter_context(patch.object(server, "operator_authorization", return_value=FIND))
        self.stack.enter_context(patch.object(server, "operator_public_app", return_value=APP))
        self.stack.enter_context(patch.object(PublicREST, "_get", staticmethod(self.transport)))
        self.stack.enter_context(patch("http.client.HTTPSConnection", side_effect=AssertionError("unexpected upstream")))
        self.stack.enter_context(patch("socket.create_connection", side_effect=AssertionError("no sockets needed")))

    def transport(self, target, timeout, headers):
        mode = "search" if target.startswith("/search/code?") else "data"
        self.calls.append((mode, headers.copy()))
        return self.origin(target, timeout, headers.get("If-None-Match"))

    def make(self, *, public=False, service=False, discover=False):
        app = server.make_app(ROOT / "engine", ROOT / "site", ROOT / "renderer/render.cjs",
                              shutil.which("node"), self.tmp / "test.sqlite", public=public,
                              service_reads=service, discover=discover)
        if public:
            app.registry.directory.clock = self.origin.clock
        return app

    def submit(self, app, name):
        return app.registry.request("POST", "/v1/check",
                                    json.dumps({"url":"https://github.com/"+name}).encode(), "application/json")

    def test_sample_start_no_environment_use(self):
        with patch.object(server, "operator_authorization", side_effect=AssertionError("search")), \
             patch.object(server, "operator_public_app", side_effect=AssertionError("data")):
            app = self.make()
            self.assertEqual(app.registry.directory.mode, "fixture")
            self.assertEqual(self.calls, [])
            direct = self.make(public=True)
            self.assertIs(type(direct.registry.directory), ObservedDirectory)
            self.assertEqual(self.submit(direct, A)[0], 200)
            self.assertTrue(self.calls)
            self.assertTrue(all(m == "data" and h == {} for m, h in self.calls))
            self.assertEqual(app.registry.request("GET", "/v1/repos/"+A)[1]["merged"], 14)
            self.assertEqual(direct.registry.request("GET", "/v1/repos/"+A)[1]["merged"], 1)

    def test_separation_and_expiry(self):
        app = self.make(public=True, discover=True, service=True)
        directory = app.registry.directory
        self.assertIs(type(directory), ServiceObservedDirectory)
        self.assertEqual(directory.run_due(limit=1)["discovery"], "page")
        self.assertEqual(app.registry.request("GET", "/v1/contributors/"+DEV)[1]["merged"], 1)
        self.assertEqual(self.submit(app, A)[0], 429)
        self.assertEqual(self.submit(app, B)[0], 200)
        self.assertEqual({m for m, h in self.calls}, {"search", "data"})
        self.assertTrue(all(h.get("Authorization") == (FIND if m == "search" else HEADER) for m, h in self.calls))
        self.assertTrue(all(set(h) <= ({"Authorization"} if m == "search" else {"Authorization","If-None-Match"})
                            for m, h in self.calls))
        self.origin.now += 3601
        self.assertEqual(app.registry.request("GET", "/v1/contributors/"+DEV)[0], 404)
        for db in self.tmp.iterdir():
            for private in (*APP, FIND, HEADER, SECRET_TEXT):
                self.assertNotIn(private.encode(), db.read_bytes())

    def test_service_read_without_search(self):
        app = self.make(public=True, service=True)
        self.assertEqual(app.registry.directory.mode, "unconfigured")
        self.assertEqual(self.submit(app, A)[0], 200)
        self.assertTrue(all(m == "data" and h.get("Authorization") == HEADER for m, h in self.calls))

    def test_missing_options_do_not_downgrade(self):
        for kw in (dict(discover=True), dict(service=True)):
            with self.assertRaises(ValueError):
                self.make(**kw)
        with patch.object(server, "operator_public_app", return_value=("test", "")):
            with self.assertRaises(ValueError):
                self.make(public=True, service=True)
        with patch.object(server, "operator_authorization", return_value=""):
            with self.assertRaises(ValueError):
                self.make(public=True, discover=True)
        self.assertFalse(self.calls)
        self.assertFalse(list(self.tmp.iterdir()))


if __name__ == "__main__":
    unittest.main()

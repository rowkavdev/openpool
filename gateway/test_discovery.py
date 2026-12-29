"""Explore status must be local, aggregate and free of search side effects."""
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock

import server

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "engine"))
from registry import fixture
from registry.api import App
from registry.store import Directory


class DiscoverySummaryTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name)
        self.origin = fixture.Origin()
        self.directory = Directory(self.path/"test.sqlite", self.origin, search=self.origin, clock=self.origin.clock)
        self.directory.run_due = Mock()
        self.directory.refresh_known = Mock()
        self.app = server.Gateway(App(self.directory), ROOT/"site", None, discover=True, refresh_known=True)
        self.addCleanup(self.directory.run_due.assert_not_called)
        self.addCleanup(self.directory.refresh_known.assert_not_called)

    def call(self, method="GET", **changes):
        env = dict(REQUEST_METHOD=method, PATH_INFO="/studio/discovery", QUERY_STRING="",
                   HTTP_HOST="127.0.0.1:1234", SERVER_PORT="1234", REMOTE_ADDR="127.0.0.1")
        out = {}
        body = b"".join(self.app({**env, **changes}, lambda status, headers:
                                 out.update(code=int(status[:3]), headers=dict(headers))))
        self.assertEqual(out["headers"]["Cache-Control"], "private, no-store")
        return out["code"], server.decode(body) if body else None

    def test_sample_and_unconfigured_skip_diagnostics(self):
        self.app.registry = fixture.make_app(self.path/"sample.sqlite")
        self.app.registry.directory.discovery_status = None
        self.assertEqual(self.call(), (200, {"discovery": "fixture"}))
        self.app.registry = App(self.directory)
        self.app.discover = False
        self.directory.discovery_status = None
        self.assertEqual(self.call(), (200, {"discovery": "unconfigured"}))
        self.app.discover = True
        self.directory.mode = "unconfigured"
        self.assertEqual(self.call(), (200, {"discovery": "unconfigured"}))

    def test_aggregate_only(self):
        expected = dict(discovery="limited", lastPage="none", capped=False, interrupted=False, backlog=False)
        self.assertEqual(self.call(), (200, expected))
        with self.directory.db(True) as db:
            db.execute("INSERT INTO discovery_ranges(band,observed,total) VALUES(0,?,1)", (fixture.NOW-3599,))
            db.execute("INSERT INTO state VALUES('scan_refused_marker',17)")
            db.executemany("INSERT INTO work(slug,hint,due) VALUES(?,?,0)",
                           [(f"example/item-{i}", "marker") for i in range(49)])
        expected["lastPage"] = "recent"
        self.assertEqual(self.call(), (200, expected))
        self.origin.now += 1
        with self.directory.db(True) as db:
            db.execute("UPDATE discovery_ranges SET total=1000, problem='marker'")
            db.execute("INSERT INTO work(slug,due) VALUES('example/extra',0)")
        expected.update(lastPage="older", capped=True, interrupted=True, backlog=True)
        self.assertEqual(self.call(), (200, expected))
        self.assertFalse(self.origin.calls)

    def test_retired_probe_does_not_mark_active_ranges_as_capped(self):
        with self.directory.db(True) as db:
            db.execute("INSERT INTO discovery_ranges(band,total,problem) VALUES(0,1000,'incomplete')")
            db.execute("INSERT INTO discovery_ranges(band,total) VALUES(1,20)")
        self.assertEqual(self.call(), (200, dict(discovery="limited", lastPage="none",
                                                 capped=False, interrupted=False, backlog=False)))

    def test_no_diagnostic_or_clock_leak(self):
        with self.directory.db(True) as db:
            db.execute("INSERT INTO discovery_ranges(band,observed) VALUES(0,?)", (fixture.NOW+1,))
        self.assertEqual(self.call(), (503, {"error":"unavailable"}))
        self.directory.discovery_status = Mock(side_effect=RuntimeError("marker"))
        self.assertEqual(self.call(), (503, {"error":"unavailable"}))

    def test_gateway_constraints(self):
        self.assertEqual(self.call("HEAD"), (200, None))
        self.assertEqual(self.call(QUERY_STRING="q=ignored")[0], 400)
        self.assertEqual(self.call("PUT")[0], 405)
        self.assertEqual(self.call(HTTP_SEC_FETCH_SITE="cross-site")[0], 403)
        self.assertEqual(self.call(REMOTE_ADDR="192.0.2.1")[0], 403)
        self.assertEqual(self.call(HTTP_HOST="invalid.example")[0], 403)


if __name__ == "__main__":
    unittest.main()

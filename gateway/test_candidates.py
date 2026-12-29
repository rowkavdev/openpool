"""Offline, synthetic. Run from gateway with python -B -m unittest test_candidates."""
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch
import json
import sqlite3
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/"engine"))
from registry.fixture import make_app, issue, NOW
from registry.store import TTL, HOLD_TTL
from registry.github import Refusal
import server

SLUG = "example/core"
PATH = "/v1/repos/" + SLUG + "/candidates"


class CandidateTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = str(Path(tmp.name)/"fixture.db")
        self.app = make_app(self.path)
        self.d = self.app.directory
        self.origin = self.d.public
        self.src = self.origin.repos[SLUG]

    def data(self, slug=SLUG):
        status, result = self.app.request("GET", "/v1/repos/"+slug+"/candidates")
        self.assertEqual(status, 200)
        metric = self.d.get("repo", slug)
        self.assertEqual(metric["asOf"], result["asOf"])
        self.assertEqual(metric["claimed"], result["claimed"])
        self.assertEqual(metric["available"], None if result["issues"] is None else len(result["issues"]))
        return result

    def attest(self, holds):
        with self.d.db() as db:
            rid, head = db.execute("SELECT rid,head FROM projects WHERE slug=?", (SLUG,)).fetchone()
        self.d.attest(SLUG, rid, head, self.origin.now, holds=holds)

    def test_frozen_response_no_pulls_no_writes(self):
        calls = len(self.origin.calls)
        prior = Path(self.path).read_bytes()
        self.assertEqual(self.data(), dict(schema=1, slug=SLUG, discovery="fixture",
            claimed=2, issues=[3,4,5,6,7,8], validFor=120, asOf="2026-12-29T11:00:00Z"))
        self.assertEqual(len(self.origin.calls), calls)
        self.assertEqual(Path(self.path).read_bytes(), prior)

    def test_same_read_when_another_writer_commits(self):
        with sqlite3.connect(self.path) as db:
            db.execute("PRAGMA journal_mode=wal")
        db.close()
        original = self.d.db
        calls = []
        @contextmanager
        def interleave(write=False):
            with original(write) as conn:
                def trace(sql):
                    if "FROM evidence" in sql:
                        calls.append(sql)
                        with sqlite3.connect(self.path) as other:
                            other.execute("UPDATE evidence SET holds='{}' WHERE slug=?", (SLUG,))
                        other.close()
                conn.set_trace_callback(trace)
                yield conn
        with patch.object(self.d, "db", interleave):
            self.assertEqual(self.app.request("GET", PATH)[1]["issues"], [3,4,5,6,7,8])
        self.assertEqual(len(calls),1)
        self.assertEqual(self.data()["issues"],list(range(1,9)))

    def test_unknown_is_not_empty_or_zero(self):
        self.d._verify("example/docs")
        row = self.data("example/docs")
        self.assertEqual(row["issues"],[1,2])
        self.assertIsNone(row["claimed"])
        self.src["issues"] = []
        self.d._verify(SLUG)
        self.assertEqual(self.data()["issues"], [])
        self.src["issues"] = [issue(i+1) for i in range(201)]
        self.d._verify(SLUG)
        self.assertIsNone(self.data()["issues"])

    def test_deadlines_and_scope(self):
        self.attest({1:NOW+3, 2:NOW+240, 999:NOW+100})
        self.assertEqual(self.data()["validFor"],3)
        self.origin.now += 3
        self.assertEqual(self.data()["issues"],[1,3,4,5,6,7,8])
        self.assertEqual(self.data()["claimed"],2)
        self.origin.now = NOW+HOLD_TTL
        self.assertIsNone(self.data()["claimed"])
        self.assertEqual(self.data()["issues"],list(range(1,9)))
        for now in (NOW-1,NOW+TTL):
            self.origin.now=now
            self.assertEqual(self.app.request("GET",PATH)[0],404)

    def test_changed_head_and_reassigned_issues(self):
        self.src["raw"] = b'{"openpool":1,"enabled":true}'
        self.src["issues"][2]["assignees"]=[{}]
        self.d._verify(SLUG)
        self.assertIsNone(self.data()["claimed"])
        self.assertNotIn(3,self.data()["issues"])
        self.assertEqual(self.data()["issues"],[1,2,4,5,6,7,8])

    def test_opt_out(self):
        self.src["raw"]=b'{"openpool":1,"enabled":false}'
        with self.assertRaises(Refusal):
            self.d._verify(SLUG)
        self.assertEqual(self.app.request("GET",PATH),(404,{"error":"not_found"}))

    def test_reused_slug(self):
        self.src["meta"]["id"]+=500
        with self.assertRaises(Refusal):
            self.d._verify(SLUG)
        self.assertEqual(self.app.request("GET",PATH)[0],404)

    def test_no_issue_text_persisted(self):
        self.src["issues"][3].update(title="CANARY_TITLE",body="CANARY_BODY")
        self.d._verify(SLUG)
        self.assertNotIn("CANARY",json.dumps(self.data()))
        self.assertNotIn(b"CANARY",Path(self.path).read_bytes())

    def test_observed_credits_are_separate(self):
        sys.path.insert(0, str(ROOT/"engine"/"tests"))
        from test_observed import Fake
        from registry.observed import ObservedDirectory
        from registry.api import App
        source = Fake()
        source.add_pr(SLUG, 15)
        self.d = ObservedDirectory(self.path+".observed", source, clock=source.clock)
        self.app = App(self.d)
        self.d._verify(SLUG)
        self.attest({1:NOW+15})
        before = len(source.calls)
        self.assertEqual(self.data()["issues"],[2,3,4,5,6,7,8])
        self.assertEqual(self.d.get("repo",SLUG)["merged"],1)
        self.assertEqual(len(source.calls),before)

    def test_route_shape_and_repository_named_candidates(self):
        self.origin.add("example/candidates")
        self.d._verify("example/candidates")
        self.assertEqual(self.app.request("GET","/v1/repos/example/candidates")[1]["kind"],"repo")
        self.assertEqual(self.data("example/candidates")["issues"],[1,2])
        for bad in (PATH+"/",PATH+"?n=3","/v1/contributors/sampledev/candidates"):
            self.assertNotEqual(self.app.request("GET",bad)[0],200)
        self.assertNotEqual(self.app.request("POST",PATH)[0],200)

    def test_expiration_while_reading(self):
        with patch.object(self.d,"now",side_effect=[NOW,NOW+HOLD_TTL]):
            self.assertEqual(self.app.request("GET",PATH)[0],503)

    def test_gateway_rejects_out_of_contract_data(self):
        original = self.data()
        for change in [dict(slug="example/other"),dict(issues=[True]),dict(issues=[0]),
                       dict(issues=[2,2]),dict(issues=[2**53]),dict(validFor=121),
                       dict(discovery="limited"),dict(title="extra"),dict(claimed=False)]:
            with patch.object(self.d,"candidates",return_value={**original,**change}):
                with self.assertRaises(ValueError):
                    server.registry_call(self.app,"GET",PATH,"",b"",("repo",SLUG))


if __name__ == "__main__":
    unittest.main()

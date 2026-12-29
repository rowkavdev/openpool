"""Full HTTP checks for the studio preview. All listings and counters are fictional."""

from contextlib import ExitStack
from copy import deepcopy
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import server
from test_server import listen, request

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/"engine"))
from agentkit import selection, usage, workbench
from agentkit.planner import Planner, Allowance
from registry import fixture
from registry.api import App
from registry.store import Directory


class WorkTests(unittest.TestCase):
    def setUp(self):
        ctx = ExitStack()
        self.addCleanup(ctx.close)
        self.root = Path(ctx.enter_context(TemporaryDirectory()))
        self.sample = fixture.make_app(self.root/"samples.sqlite")
        self.web = server.Gateway(self.sample, ROOT/"site", None, preview=workbench.preview)
        self.port = ctx.enter_context(listen(self.web))
        self.headers = {"Content-Type": "application/json", "Origin": f"http://127.0.0.1:{self.port}"}
        config = selection.loads((ROOT/"examples/selection/approvals.json").read_bytes())
        self.source = self.read()
        rows = [{**{k: v for k, v in item.items() if k not in ("id", "optIn")},
                 "number": int(item["id"].split("#")[1])} for item in config["issues"][:4]]
        self.base = dict(source=self.source, reviewed=rows, allowUnknownHolds=False,
                         remaining=4000, mode="agent", choice=None, strategy=None)

    def read(self, slug="example/core"):
        status, data = self.web.registry.request("GET", f"/v1/repos/{slug}/candidates")
        self.assertEqual(status, 200)
        return {key: data[key] for key in ("slug", "issues", "asOf", "claimed", "discovery")}

    def post(self, data, expected=200, headers=None):
        code, response, body = request(self.port, server.PREVIEW, "POST",
                                       data if isinstance(data, bytes) else server.encode(data),
                                       self.headers if headers is None else headers)
        self.assertEqual(code, expected)
        self.assertIn("no-store", response.get("Cache-Control"))
        return json.loads(body)

    def queue(self):
        return dict(projects=[
            dict(source=self.read(), reviewed=self.base["reviewed"], allowUnknownHolds=False),
            dict(source=self.read("example/tools"), allowUnknownHolds=False, reviewed=[
                dict(number=2, scope="tests", effort="large", cost=4000, need=4, impact=4)])],
            remaining=4000, mode="agent", choice=None, strategy=None)

    def test_queue_one_export_matches_planner_in_every_mode(self):
        data = self.queue()
        before = (self.root/"samples.sqlite").read_bytes()
        result = self.post(data)
        self.assertEqual(set(result), set(self.post(self.base)))
        self.assertEqual(result["policy"]["trusted"], ["example/core", "example/tools"])
        self.assertEqual(len(result["policy"]["issues"]), 5)
        ledger = self.root/"period.sqlite"
        usage.initialize(ledger)
        host = Planner(ledger=ledger, directory=self.sample, clock=lambda: fixture.NOW,
                       approvals=lambda: result["policy"], allowance=lambda: Allowance(4000, 0, True))
        self.assertEqual(host.offer(), result["shortlist"])
        pick = "example/tools#2"
        self.assertEqual(host.review(pick)["selected"], pick)
        self.assertEqual(host.review(pick)["status"], "held")
        manual = self.post(dict(data, mode="manual", choice=pick))
        self.assertEqual(manual["selected"], host.manual(pick)["selected"])
        winners = ["example/core#3", "example/core#4", "example/core#5", "example/core#6", pick]
        for strategy, winner in zip(selection.STRATEGIES, winners, strict=True):
            auto = self.post(dict(data, mode="auto", strategy=strategy))
            self.assertEqual(auto["selected"], winner)
            self.assertEqual(host.automatic(strategy)["selected"], winner)
            self.assertFalse(auto["authorized"])
        data["projects"].reverse()
        self.assertEqual(self.post(dict(data, mode="auto", strategy="trusted-first"))["selected"], pick)
        self.assertEqual((self.root/"samples.sqlite").read_bytes(), before)

    def test_queue_known_now_does_not_approve_unknown_later(self):
        data = self.queue()
        for project in data["projects"]:
            project["allowUnknownHolds"] = True
        policy = self.post(data)["policy"]
        self.assertNotIn("allowUnknownHolds", policy)
        ledger = self.root/"period.sqlite"
        usage.initialize(ledger)
        # The original approvals and listings are still fresh when hold evidence expires.
        self.sample.directory.clock = lambda: fixture.NOW + 120
        host = Planner(ledger=ledger, directory=self.sample, clock=self.sample.directory.clock,
                       approvals=lambda: policy, allowance=lambda: Allowance(4000, 0, True))
        self.assertEqual(host.offer(), [])
        self.assertEqual(host.last_reason, "no_eligible_issue")
        self.post(data, 409)

    def test_queue_public_unknown_coverage_and_withdrawal(self):
        origin = fixture.Origin()
        directory = Directory(self.root/"studio.sqlite.public", origin, clock=origin.clock)
        for slug in ("example/core", "example/tools"):
            directory._verify(slug)
        calls = len(origin.calls)
        self.web.registry = App(directory)
        with patch("agentkit.workbench.time.time", return_value=fixture.NOW):
            data = self.queue()
            first, second = data["projects"]
            first["allowUnknownHolds"] = True
            self.assertEqual(self.post(data)["reason"], "unknown_holds")
            second["allowUnknownHolds"] = True
            policy = self.post(data)["policy"]
            self.assertFalse(policy["fixture"])
            self.assertTrue(policy["allowUnknownHolds"])
            with directory.db() as db:
                rid, head = db.execute("SELECT rid,head FROM projects WHERE slug='example/core'").fetchone()
            directory.attest("example/core", rid, head, fixture.NOW, holds={})
            self.assertEqual(self.post(data, 409), {"error": "changed"})
            first["source"] = self.read()
            held = self.post(data)
            self.assertEqual((held["status"], held["reason"], held["policy"]), ("held", "mixed_coverage", None))
            with directory.db(write=True) as db:
                db.execute("UPDATE projects SET visible=0 WHERE slug='example/tools'")
            self.assertEqual(self.post(data, 409), {"error": "changed"})
        self.assertEqual(len(origin.calls), calls)

    def test_queue_http_limits_and_single_project_compatibility(self):
        data = self.queue()
        self.assertEqual(self.post(dict(data, projects=data["projects"][:1])), self.post(self.base))
        self.post(dict(data, mode="manual", choice=3), 400)
        self.post(dict(self.base, mode="manual", choice="example/core#3"), 400)
        self.post(dict(data, source=self.source), 400)
        padded = server.encode(data).ljust(16384)
        self.assertEqual(self.post(padded)["status"], "shortlist")
        self.post(padded+b" ", 413)
        self.post(data, 403, {"Content-Type": "application/json"})
        self.post(dict(data, projects=[]), 400)
        self.post(dict(data, projects=data["projects"]*2), 400)

    def test_policy_round_trip_to_planner(self):
        before = (self.root/"samples.sqlite").read_bytes()
        result = self.post(self.base)
        self.assertEqual(result["status"], "shortlist")
        self.assertFalse(result["authorized"])
        self.assertNotIn("snapshot", result)
        self.assertTrue(result["policy"]["fixture"])
        ledger = self.root/"period.sqlite"
        usage.initialize(ledger)
        host = Planner(ledger=ledger, directory=self.sample, clock=lambda: fixture.NOW,
                       approvals=lambda: result["policy"], allowance=lambda: Allowance(4000, 0, True))
        self.assertEqual(host.offer(), result["shortlist"])
        self.assertEqual(host.review("example/core#6")["status"], "suggested")
        self.assertEqual((self.root/"samples.sqlite").read_bytes(), before)

    def test_manual_and_automatic(self):
        data = self.post(dict(self.base, mode="manual", choice=5))
        self.assertEqual(data["selected"], "example/core#5")
        for strategy, issue in zip(selection.STRATEGIES, [3, 4, 5, 6, None]):
            result = self.post(dict(self.base, mode="auto", strategy=strategy))
            self.assertEqual(result["selected"], f"example/core#{issue}" if issue else None)
            self.assertFalse(result["authorized"])
        for remaining in (0, 610):
            self.assertIsNone(self.post(dict(self.base, remaining=remaining))["policy"])

    def test_changed_visibility_and_membership(self):
        for edit in (dict(asOf="2026-12-29T10:55:00Z"), dict(issues=self.source["issues"][:-1]),
                     dict(claimed=3), dict(discovery="limited")):
            data = self.post(dict(self.base, source=dict(self.source, **edit)), 409)
            self.assertEqual(data, {"error": "changed"})
        with self.sample.directory.db(write=True) as db:
            db.execute("UPDATE projects SET visible=0")
        self.post(self.base, 409)

    def test_public_missing_claims_needs_opt_in(self):
        origin = fixture.Origin()
        directory = Directory(self.root/"studio.sqlite.public", origin, clock=origin.clock)
        directory.submit("https://github.com/example/core")
        self.web.registry = App(directory)
        data = dict(self.base, source=self.read())
        with patch("agentkit.workbench.time.time", return_value=fixture.NOW):
            self.assertIsNone(self.post(data)["policy"])
            result = self.post(dict(data, allowUnknownHolds=True))
        self.assertFalse(result["policy"]["fixture"])
        self.assertTrue(result["policy"]["allowUnknownHolds"])
        self.assertTrue(all(row["holdCoverage"] == "unknown" for row in result["shortlist"]))
        self.assertEqual(result["policy"]["expiresAt"], fixture.NOW+3600)

    def test_no_untyped_review_fields(self):
        for change in ({"command": "not supported"}, {"mode": "other"}, {"choice": 3},
                       {"allowUnknownHolds": 1}, {"remaining": True}, {"remaining": 10000001},
                       {"remaining": 3.1}, {"reviewed": []}, {"strategy": "trusted-first"},
                       {"reviewed": self.base["reviewed"]*6}, {"reviewed": self.base["reviewed"]*2}):
            result = self.post(dict(self.base, **change), 400)
            self.assertEqual(result, {"error": "invalid_review"})
        for change in ({"number": 1}, {"cost": True}, {"scope": "other"}, {"impact": 6},
                       {"need": []}, {"effort": "high"}, {"details": "text"}):
            data = deepcopy(self.base)
            data["reviewed"][0].update(change)
            self.post(data, 400)
        self.post(b'{"remaining":1,'+server.encode(self.base)[1:], 400)

    def test_origin_and_size_only_the_preview_accepts_a_larger_body(self):
        self.assertGreater(len(server.encode(self.base)), server.BODY_LIMIT)
        self.post(self.base)
        self.post(self.base, 403, {"Content-Type": "application/json"})
        self.post(self.base, 403, dict(self.headers, Origin="https://example.com"))
        self.post(self.base, 415, {"Origin": self.headers["Origin"], "Content-Type": "text/plain"})
        self.post(b"x" * (workbench.MAX_BYTES + 1), 413)
        self.assertEqual(request(self.port, "/v1/check", "POST", server.encode(self.base), self.headers)[0], 413)
        self.assertEqual(request(self.port, "/studio/preview?x=1", "POST", b"{}", self.headers)[0], 400)
        for method in ("GET", "HEAD"):
            code, headers, _ = request(self.port, server.PREVIEW, method)
            self.assertEqual((code, headers["Allow"]), (405, "POST"))

    def test_preview_never_triggers_discovery_or_refresh(self):
        with patch.object(self.sample.directory, "run_due") as discover, \
             patch.object(self.sample.directory, "refresh_known") as refresh:
            self.web.discover = self.web.refresh_known = True
            self.post(self.base)
            discover.assert_not_called()
            refresh.assert_not_called()

    def test_studio_usage_example_equals_real_normalizer(self):
        ledger = self.root/"period.sqlite"
        for receipt in sorted((ROOT/"examples/usage").glob("*.json")):
            usage.record(ledger, usage.decode(receipt.read_bytes()))
        summary = usage.summary(ledger, budget=4000, reserved=250, by_issue=True)
        data = json.loads((ROOT/"site/work-sample.json").read_bytes())
        self.assertEqual(data, summary)
        self.assertEqual(data["remaining"], 610)
        self.assertIsNone(data["counts"]["reasoning"])
        by_issue = {}
        for row in data.pop("by_issue"):
            key = row["issue"]
            by_issue[key] = by_issue.get(key, 0) + row["known"]["total"]
        self.assertEqual(by_issue, {"example/core#7": 2750, "example/core#8": 390})
        self.assertEqual(data, usage.summary(ledger, budget=4000, reserved=250, by_model=True))


if __name__ == "__main__":
    unittest.main()

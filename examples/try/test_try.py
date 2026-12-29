"""Check the shipped table against the real host, using fictional data and a temporary ledger."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import build
from agentkit import selection, usage
from agentkit.planner import Allowance, Planner
from registry import fixture


class Directory:
    """Freeze two actual fixture responses so repeated comparisons need no directory writes."""

    def __init__(self, root):
        directory = fixture.make_app(root / "samples.sqlite")
        self.pages = {}
        for project in ("example/core", "example/tools"):
            path = f"/v1/repos/{project}/candidates"
            self.pages[path] = directory.request("GET", path)

    def request(self, method, path):
        if method != "GET":
            raise AssertionError("read only")
        return self.pages[path]


class OfflineExample(unittest.TestCase):
    def test_current(self):
        self.assertEqual((build.HERE / "outcomes.js").read_bytes(), build.render().encode())

    def test_planner(self):
        table = build.generate()
        policy = json.loads((build.EXAMPLES / "selection/approvals.json").read_bytes())
        root = Path(self.enterContext(TemporaryDirectory()))
        directory = Directory(root)
        db = root / "period.sqlite"
        usage.initialize(db)
        states = replies = 0
        for step, stage in enumerate(table["stages"]):
            pending = []
            for first, choices in stage["choices"].items():
                approved = dict(policy, trusted=[first, *[p for p in policy["trusted"] if p != first]])
                for index, reserve in enumerate(table["reserves"]):
                    allowance = Allowance(4000, reserve, True)
                    report = usage.summary(db, budget=4000, reserved=reserve)
                    self.assertEqual(stage["available"][index], report["remaining"])
                    self.assertEqual(stage["over"][index], report["over_by"])
                    self.assertEqual(stage["used"], report["counts"]["total"])

                    def host(policy=approved, limit=allowance):
                        return Planner(ledger=db, directory=directory, approvals=lambda: policy,
                                       allowance=lambda: limit, clock=lambda: fixture.NOW)

                    for method in (*selection.STRATEGIES, "agent"):
                        states += 1
                        expected = table["outcomes"][choices[method][index]]
                        planner = host()
                        if method != "agent":
                            actual = planner.automatic(method)
                            self.assertFalse(actual["authorized"])
                            for field in ("selected", "status", "reason", "excluded"):
                                self.assertEqual(expected[field], actual[field])
                            rows = actual["shortlist"]
                        else:
                            rows = planner.offer()
                            self.assertEqual(planner.last_reason, expected["reason"])
                            self.assertEqual(expected["status"], "shortlist" if rows else "held")
                            self.assertEqual(set(expected.get("replies", {})), {r["id"] for r in rows})
                            for issue, (now, later) in expected.get("replies", {}).items():
                                immediate, delayed = host(), host()
                                self.assertEqual(immediate.offer(), rows)
                                self.assertEqual(delayed.offer(), rows)
                                answer = immediate.review(issue)
                                self.assertFalse(answer["authorized"])
                                self.assertEqual(now, answer["selected"])
                                pending.append((delayed, issue, later))
                        self.assertEqual([r["id"] for r in rows], expected["ordered"])
            if step < len(build.RECEIPTS):
                name = build.RECEIPTS[step]
                entry = usage.decode((build.EXAMPLES / "usage" / (name+".json")).read_bytes())
                self.assertEqual(usage.record(db, entry), "recorded")
                self.assertEqual(usage.record(db, entry), "duplicate")
            for planner, issue, later in pending:
                answer = planner.review(issue)
                self.assertFalse(answer["authorized"])
                self.assertEqual(answer["status"], "held")
                self.assertEqual(answer["reason"], later)
                replies += 1
        self.assertEqual(states, 300)
        self.assertGreater(replies, 0)
        print(f"{states} planner states, {replies} immediate and {replies} late replies")


if __name__ == "__main__":
    unittest.main()

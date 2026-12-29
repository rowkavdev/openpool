"""Bounded private review queues. All directory responses and clocks are synthetic."""

from copy import deepcopy
from itertools import product
import json
import unittest
from unittest.mock import patch

from agentkit import workbench
from registry.fixture import NOW
from registry.store import iso


def project(name, count=1, *, unknown=False, consent=False):
    numbers = list(range(1, count+1))
    source = dict(slug=f"example/{name}", discovery="unconfigured", asOf=iso(NOW),
                  issues=numbers, claimed=None if unknown else 0)
    reviews = [dict(number=n, scope="tests", effort="small", cost=100, need=None, impact=2)
               for n in numbers]
    return dict(source=source, reviewed=reviews, allowUnknownHolds=consent)


class QueueTests(unittest.TestCase):
    def setUp(self):
        self.clock = self.enterContext(patch("agentkit.workbench.time.time", return_value=NOW))
        self.data = dict(projects=[project("tools"), project("core")], remaining=500,
                         mode="agent", strategy=None, choice=None)
        self.replies = {}
        self.reads = []

    def load(self):
        for p in self.data["projects"]:
            source = deepcopy(p["source"])
            self.replies[source["slug"]] = dict(source, schema=1, validFor=120)

    def request(self, method, path):
        self.assertEqual(method, "GET")
        slug = path.removeprefix("/v1/repos/").removesuffix("/candidates")
        self.assertEqual(path, f"/v1/repos/{slug}/candidates")
        self.reads.append(slug)
        item = self.replies.get(slug)
        return (200, deepcopy(item)) if item else (404, {"error": "not_found"})

    def preview(self, expected=200, **changes):
        raw = json.dumps(dict(self.data, **changes)).encode()
        status, body = workbench.preview(self, raw)
        self.assertEqual(status, expected, body)
        if status == 200:
            self.assertFalse(body["authorized"])
            self.assertNotIn("snapshot", body)
            if body["status"] == "held":
                self.assertIsNone(body["policy"])
                self.assertIsNone(body["selected"])
                self.assertFalse(body["shortlist"])
        else:
            self.assertEqual(body, {"error": "changed" if status == 409 else "invalid_review"})
        return body

    def test_same_issue_number_is_local_to_each_slug(self):
        self.load()
        data = self.preview()
        self.assertEqual(data["policy"]["trusted"], ["example/tools", "example/core"])
        self.assertEqual([row["id"] for row in data["shortlist"]], ["example/tools#1", "example/core#1"])
        for slug in data["policy"]["trusted"]:
            choice = slug + "#1"
            self.assertEqual(self.preview(mode="manual", choice=choice)["selected"], choice)
        self.reads.clear()
        for bad in (1, True, None, "1", "core#1", "example/other#1", "example/core#01",
                    "Example/core#1", "example/tools#2", "example/core#1\n"):
            self.preview(400, mode="manual", choice=bad)
        self.preview(400, choice="example/core#1")
        # Number 1 belongs to tools only after this edit.
        self.data["projects"][1]["source"]["issues"] = [2]
        self.preview(400)
        self.data["projects"][1]["reviewed"][0]["number"] = 2
        self.preview(400, mode="manual", choice="example/core#1")
        self.assertFalse(self.reads)

    def test_all_coverage_and_consent_combinations_include_unaffordable_rows(self):
        for a, b, x, y in product((False, True), repeat=4):
            with self.subTest(unknown=(a, b), consent=(x, y)):
                self.data["projects"] = [project("tools", unknown=a, consent=x),
                                         project("core", unknown=b, consent=y)]
                self.data["projects"][1]["reviewed"][0]["cost"] = 501
                self.load()
                result = self.preview()
                if a != b:
                    self.assertEqual((result["status"], result["reason"]), ("held", "mixed_coverage"))
                elif a and not (x and y):
                    self.assertEqual((result["status"], result["reason"]), ("held", "unknown_holds"))
                else:
                    policy = result["policy"]
                    self.assertEqual(len(policy["issues"]), 2)
                    self.assertEqual(policy.get("allowUnknownHolds"), True if a else None)
                    self.assertEqual(result["shortlist"][0]["holdCoverage"], "unknown" if a else "known")

    def test_five_projects_twenty_reviews_and_manual_beyond_first_page(self):
        self.data["projects"] = [project(str(i), 4) for i in range(5)]
        self.load()
        result = self.preview()
        self.assertEqual(len(self.reads), 9)
        self.assertEqual(len(result["shortlist"]), 10)
        self.assertTrue(result["more"])
        self.assertEqual(len(result["policy"]["issues"]), 20)
        self.assertEqual(self.preview(mode="manual", choice="example/4#4")["selected"], "example/4#4")
        self.data["projects"][-1] = project("4", 5)
        self.preview(400)
        self.preview(400, projects=[project(str(i)) for i in range(6)])

    def test_invalid_input_never_reads_the_directory(self):
        first, second = self.data["projects"]
        for projects in (None, [], [None], [first, first], [first, dict(second, reviewed=[])],
                         [dict(first, reviewed=first["reviewed"] * 2)],
                         [dict(first, allowUnknownHolds=1)], [dict(first, extra=False)]):
            self.preview(400, projects=projects)
        for edits in (dict(slug="EXAMPLE/core"), dict(slug="example/.."), dict(issues=[True]),
                      dict(issues=[1, 1]), dict(issues=[2, 1]), dict(issues=None), dict(claimed=False),
                      dict(asOf="2026-02-31T11:00:00Z"), dict(schema=1), dict(validFor=120)):
            self.preview(400, projects=[dict(first, source=dict(first["source"], **edits))])
        for edits in (dict(number=True), dict(number=2), dict(cost=0), dict(impact=6),
                      dict(id="example/core#1"), dict(scope="other"), dict(effort="other")):
            self.preview(400, projects=[dict(first, reviewed=[dict(first["reviewed"][0], **edits)])])
        self.preview(400, **first)
        self.preview(400, allowUnknownHolds=True)
        self.preview(400, mode="auto", strategy="other")
        self.preview(400, remaining=True)
        self.preview(413, padding="x"*workbench.MAX_BYTES)
        raw = b'{"projects":[],' + json.dumps(self.data).encode()[1:]
        self.assertEqual(workbench.preview(self, raw)[0], 400)
        self.assertFalse(self.reads)

    def test_refuse_changed_or_malformed_directory_even_when_python_values_compare_equal(self):
        for change in (dict(slug="example/tools"), dict(issues=None), dict(issues=[True]),
                       dict(issues=[1, 2]), dict(claimed=False), dict(asOf=iso(NOW-1)),
                       dict(discovery="fixture"), dict(schema=True), dict(schema=2),
                       dict(extra=True), dict(validFor=121), dict(validFor=0)):
            with self.subTest(change=change):
                self.load()
                self.replies["example/core"].update(change)
                self.preview(409)
        self.load()
        del self.replies["example/core"]["claimed"]
        self.preview(409)

    def test_first_listing_withdrawn_while_reading_second(self):
        self.load()
        original = self.request

        def withdraw(method, path):
            if "example/core" in path:
                del self.replies["example/tools"]
            return original(method, path)

        with patch.object(self, "request", side_effect=withdraw):
            self.preview(409)

    def test_shortest_deadline_survives_recheck_and_rollback_is_held(self):
        self.load()
        original = self.request

        def delayed(method, path):
            if "example/core" in path:
                self.clock.return_value = NOW + delay
                self.replies["example/tools"]["validFor"] = 120
            return original(method, path)

        with patch.object(self, "request", side_effect=delayed):
            for delay in (2, 3, -1):
                self.clock.return_value = NOW
                self.replies["example/tools"]["validFor"] = 3
                if delay == 2:
                    self.assertEqual(self.preview()["validFor"], 1)
                else:
                    self.preview(409)
        self.clock.return_value = NOW + 3600
        self.preview(409)
        self.clock.return_value = NOW - 1
        self.preview(409)

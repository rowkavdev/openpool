"""Bounded label fallback. Synthetic REST pages only, no HTTP client or credentials."""
from copy import deepcopy
import json
from pathlib import Path
import tempfile
import unittest
from urllib.parse import parse_qs

from registry.api import App
from registry.fixture import NOW, issue
from registry.github import Reader, Refusal, policy
from registry.scale import ServiceDirectory, ServiceObservedDirectory
from registry.store import Directory
from test_observed import Fake, SECRET_TEXT

SLUG = "example/core"
BASE = "/repos/" + SLUG
LIST = "/v1/repos/" + SLUG + "/candidates"
ONE, TWO = "Good First Issue", "Help Wanted"


def row(n, *names, **changes):
    item = issue(n)
    item.update(id=n + 80000, updated_at="2026-12-29T10:30:00Z",
                labels=[dict(name=name) for name in names], title=SECRET_TEXT, body=SECRET_TEXT)
    item.update(changes)
    return item


class Project(Fake):
    """Lazy 60% PR background. Only the labelled exceptions need to exist in memory."""
    def __init__(self, size=1000):
        super().__init__()
        self.size = size
        self.names = [ONE, TWO, "bug", "文書 📚"]
        self.items = {}
        self.adjust = None
        self.allowance = 5000
        self.repos[SLUG]["meta"]["open_issues_count"] = size

    def configure(self, *names):
        self.repos[SLUG]["raw"] = json.dumps(dict(openpool=1, labels=names)).encode()

    def set_issue(self, n, *names, **changes):
        self.items[n] = row(n, *names, **changes)

    def page_data(self, path, query, headers):
        args = parse_qs(query, strict_parsing=True)
        page = int(args.pop("page")[0])
        assert args.pop("per_page") == ["100"] and page in (1, 2)
        start = (page-1)*100
        if path == BASE + "/labels":
            assert not args
            items = [dict(id=i, name=name) for i, name in enumerate(self.names, 1)]
        else:
            label = args.pop("labels", [None])
            if label[0] is not None:
                assert args.pop("assignee") == ["none"]
            assert len(label) == 1 and args == dict(state=["open"], sort=["created"], direction=["asc"])
            if label[0] is None:
                items = range(1, self.size+1)
            else:
                # Deliberately exact, with no implicit OR, case folding or URL unquoting twice.
                assert label[0] in self.names and "," not in label[0]
                items = [item for n, item in sorted(self.items.items())
                         if not item["assignees"] and dict(name=label[0]) in item["labels"]]
        links = []
        if len(items) > start+100:
            links.extend(["next", "last"])
        if page > 1:
            links.extend(["prev", "first"])
        if links:
            headers["link"] = ", ".join(f'<https://ignored.invalid/{r}>; rel="{r}"' for r in links)
        if isinstance(items, range):
            return [deepcopy(self.items[n]) if n in self.items else
                    row(n, "bug", **({"pull_request": {}} if n % 5 < 3 else {}))
                    for n in items[start:start+100]]
        return deepcopy(items[start:start+100])

    def __call__(self, target, timeout, etag=None):
        assert 0 < timeout <= 4 and target.isascii()
        path, _, query = target.partition("?")
        if path == BASE + "/labels" or (path == BASE + "/issues" and "state=open" in query):
            self.calls.append(target)
            headers = {"x-ratelimit-reset": str(self.now+900)}
            code, data = 200, self.page_data(path, query, headers)
        else:
            code, headers, data = super().__call__(target, timeout)
        headers["x-ratelimit-remaining"] = str(self.allowance-len(self.calls))
        if self.adjust:
            self.adjust(target, headers, data)
        return code, headers, data


def sparse(size):
    p = Project(size)
    p.set_issue(43, ONE)
    p.set_issue(size-5, ONE, TWO)
    p.set_issue(size-4, ONE, locked=True)
    p.set_issue(size-3, TWO, assignees=[{}])
    p.set_issue(size-2, TWO, pull_request={})
    p.set_issue(size, TWO)
    return p


def submit(app):
    return app.request("POST", "/v1/check", b'{"url":"https://github.com/example/core"}', "application/json")


class LabelTests(unittest.TestCase):
    def inspect(self, project, expected, calls=None):
        reader = Reader(project, project.clock)
        self.assertEqual(reader.inspect(SLUG)[3], expected)
        self.assertEqual(reader.calls, len(project.calls))
        self.assertLessEqual(reader.calls, 20)
        self.assertFalse(any("ignored.invalid" in path for path in project.calls))
        self.assertEqual(project.calls[-2:], [BASE+"/git/ref/heads/main", BASE])
        if calls:
            self.assertEqual(reader.calls, calls)

    def test_small_repositories_keep_their_original_reads(self):
        for size in (99, 100, 101, 200):
            self.inspect(sparse(size), [43, size-5, size], 9 if size <= 100 else 10)
        p = Project(20)
        p.configure("a,b")
        p.set_issue(19, "a,b")
        self.inspect(p, [19], 9)

    def test_sparse_union_across_sizes(self):
        for size in (201, 1000, 10000, 50000):
            self.inspect(sparse(size), [43, size-5, size], 14)
        self.inspect(Project(), [], 14)

    def test_heavily_assigned_label(self):
        p = sparse(50000)
        for n in range(100, 1100):
            p.set_issue(n, ONE, assignees=[{}])
        self.inspect(p, [43, 49995, 50000], 14)

    def test_catalog_and_filtered_second_pages(self):
        p = sparse(50000)
        p.names = [f"extra{i}" for i in range(100)] + p.names
        for n in range(1000, 1100):
            p.set_issue(n, ONE)
        self.inspect(p, [43, *range(1000, 1100), 49995, 50000], 19)
        self.assertEqual(sum("labels=Good" in path and "page=2" in path for path in p.calls), 2)
        p = Project()
        p.names.extend(f"extra{i}" for i in range(197))
        self.inspect(p, None, 12)

    def test_exact_cap_and_overflow_never_clip(self):
        for count in (100, 200, 201):
            p = Project()
            for n in range(count):
                p.set_issue(500+n, ONE)
            self.inspect(p, None if count > 200 else list(range(500, 500+count)))
        p = Project()
        for n in range(201):
            p.set_issue(500+n, ONE if n < 100 else TWO)
        self.inspect(p, None)

    def test_single_encoding_case_and_unicode_catalog(self):
        p = Project()
        p.names = ["Straße", "C++ / #1?&page=3%2C.~", "🌈"]
        p.configure("STRASSE", p.names[1].lower())
        p.set_issue(997, p.names[0], "🌈")
        p.set_issue(998, p.names[1])
        self.inspect(p, [997, 998], 14)
        self.assertTrue(any("labels=Stra%C3%9Fe&" in x for x in p.calls))
        self.assertTrue(any("labels=C%2B%2B%20%2F%20%231%3F%26page%3D3%252C.~&" in x for x in p.calls))
        with self.assertRaisesRegex(Refusal, "invalid_config"):
            policy(json.dumps(dict(openpool=1, labels=["🌈"])).encode(), SLUG)

    def test_ambiguous_names_and_literal_commas_are_unknown(self):
        p = sparse(1000)
        p.names.append(ONE.upper())
        self.inspect(p, None)
        p = sparse(1000)
        p.configure("Good First Issue", "a,b")
        self.inspect(p, None, 10)

    def test_same_issue_must_match_both_ways(self):
        for which in ("Good", "Help"):
            for change in ("missing", "locked", "updated", "duplicate", "wrong_filter"):
                def mutate(path, headers, data):
                    if "labels="+which not in path:
                        return
                    item = next(x for x in data if x["number"] == 995)
                    if change == "missing":
                        data.remove(item)
                    if change == "locked":
                        item["locked"] = True
                    if change == "updated":
                        item["updated_at"] = "2026-12-29T10:59:00Z"
                    if change == "duplicate":
                        data.append(item)
                    if change == "wrong_filter":
                        data.append(row(999, "bug"))
                p = sparse(1000)
                p.adjust = mutate
                self.inspect(p, None)

    def test_disappearing_prefix_or_catalog_record(self):
        for change in ("prefix", "renamed", "id"):
            p = sparse(1000)

            def mutate(path, headers, data):
                if "labels=Good" in path and change == "prefix":
                    data.pop(0)
                if "/labels?" in path and p.calls.count(path) == 2 and change != "prefix":
                    data[0].update({"name": "renamed"} if change == "renamed" else {"id": 999})
            p.adjust = mutate
            self.inspect(p, None)

    def test_shift_without_a_duplicate_is_unknown(self):
        p = Project()
        for n in range(101):
            p.set_issue(n+500, ONE)

        def mutate(path, headers, data):
            if "labels=Good" in path and path.endswith("page=1") and p.calls.count(path) == 1:
                del p.items[500]
                p.set_issue(899, ONE)
        p.adjust = mutate
        self.inspect(p, None)

    def test_partial_or_malformed_pagination(self):
        for link in ('<x>; rel="next"', '<x>; rel="last"', '<x>; rel="first"',
                     '<x>; rel="prev", bad', 'bad', '', 123):
            p = sparse(1000)
            p.adjust = lambda path, h, d: h.update(link=link) if "labels=Good" in path else None
            self.inspect(p, None)

    def test_category_and_per_issue_rules_still_apply(self):
        p = Project()
        policies = json.loads(Path(__file__).with_name("project_policies.json").read_bytes())
        config = dict(policies[0], repository=SLUG)
        p.repos[SLUG]["raw"] = json.dumps(config).encode()
        a, b = "openpool:guide", "openpool:examples"
        p.names += [a, b, "security"]
        p.set_issue(77, a)
        p.set_issue(400, a, b)
        p.set_issue(500, a, "security")
        p.set_issue(600, b)
        self.inspect(p, [600])
        p = sparse(1000)
        self.assertEqual(Reader(p, p.clock).candidates(BASE, dict(labels=[ONE], allow=[995])), [995])

    def test_ten_extra_reads_or_less(self):
        for overflow in (False, True):
            p = Project()
            p.names = [f"label{i}" for i in range(8)]
            p.configure(*p.names)
            for i, label in enumerate(p.names):
                p.set_issue(400+i, label)
            if overflow:
                for n in range(100):
                    p.set_issue(n+500, p.names[-1])
            self.inspect(p, None if overflow else list(range(400,408)), 20)
        p = sparse(1000)
        p.allowance = 14
        self.inspect(p, None, 10)
        p = sparse(1000)
        p.allowance = 16
        self.inspect(p, None, 11)

    def test_slow_prefix_reserves_final_rechecks(self):
        reader = Reader(sparse(1000), lambda: NOW)
        reader.until -= 13
        self.assertIsNone(reader.inspect(SLUG)[3])
        self.assertEqual(reader.calls, 10)

    def test_unavailable_catalog_cannot_invalidate_the_opt_in_or_report_zero(self):
        p = sparse(1000)

        def missing(path, timeout):
            status, headers, data = p(path, timeout)
            if "/labels?" in path:
                return 404, headers, None
            return status, headers, data
        self.assertIsNone(Reader(missing, p.clock).inspect(SLUG)[3])
        self.assertEqual(p.calls[-2:], [BASE+"/git/ref/heads/main", BASE])

    def app(self, project, cls=Directory):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        return App(cls(Path(temp.name)/"test.sqlite", project, clock=project.clock))

    def test_sqlite_holds_unknown_and_no_prose(self):
        p = sparse(50000)
        app = self.app(p)
        self.assertEqual(submit(app)[1]["available"], 3)
        with app.directory.db() as db:
            rid, head, ids = db.execute("SELECT rid,head,issues FROM projects").fetchone()
            self.assertEqual(json.loads(ids), [43, 49995, 50000])
            self.assertNotIn(SECRET_TEXT, "".join(db.iterdump()))
        app.directory.attest(SLUG, rid, head, NOW, holds={49995: NOW+90})
        self.assertEqual(app.request("GET", LIST)[1]["issues"], [43, 50000])
        self.assertEqual(app.request("GET", "/v1/repos/"+SLUG)[1]["available"], 2)
        p.names.extend(f"extra{i}" for i in range(199))
        self.assertIsNone(submit(app)[1]["available"])
        self.assertIsNone(app.request("GET", LIST)[1]["issues"])

    def test_credit_and_service_limits(self):
        p = sparse(50000)
        p.names.append("C++ v1.0~")
        p.configure(ONE, TWO, p.names[-1])
        p.add_pr(SLUG, 60000)
        app = self.app(p, ServiceObservedDirectory)
        code, result = submit(app)
        self.assertEqual((code, result["available"], result["merged"]), (200, 3, 1))
        with app.directory.db() as db:
            self.assertEqual(db.execute("SELECT sum(n) FROM verification_load").fetchone()[0], len(p.calls))
        p = sparse(1000)
        app = self.app(p, ServiceDirectory)
        with app.directory.db(True) as db:
            db.execute("INSERT INTO verification_load VALUES ('manual',?,60)", (NOW,))
        self.assertIsNone(submit(app)[1]["available"])
        self.assertEqual(len(p.calls), 10)

    def test_rate_limit_and_head_change_are_not_optional(self):
        p = sparse(1000)
        p.adjust = lambda path, h, d: h.update({"retry-after":"120"}) if "labels=Help" in path else None
        app = self.app(p)
        self.assertEqual(submit(app)[0], 429)
        before = len(p.calls)
        self.assertEqual(submit(app)[0], 429)
        self.assertEqual(before, len(p.calls))
        p = sparse(1000)

        def change(path, headers, data):
            if "labels=Help" in path:
                p.repos[SLUG]["raw"] = b'{"openpool":1,"enabled":false}'
        p.adjust = change
        app = self.app(p)
        self.assertEqual(submit(app)[0], 409)
        self.assertEqual(app.request("GET", LIST)[0], 404)

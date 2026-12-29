"""One owner at a time, in memory. No live GitHub access."""
from contextlib import redirect_stderr, redirect_stdout
from copy import deepcopy
from io import StringIO
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from openpool.io import blob_id
from registry.api import App
from registry.find import find, main
from registry.fixture import NOW
from registry.github import POLICY, PublicREST, Refusal
from registry.observed import ObservedDirectory
from registry.store import iso
from test_observed import Fake
from test_registry import post

OWNER = "example"
CONFIG = b'{"openpool":1}'
CONTENT = "/contents/" + POLICY


class Portfolio(Fake):
    """Repository hints and the actual trees can change independently."""
    def __init__(self, count=8, hits=(8,)):
        super().__init__()
        self.rows, self.hints = [], {}
        self.adjust = None
        self.allowance = 60
        for n in range(1, count+1):
            slug = f"example/project{n}"
            repo = self.add(slug)
            raw = CONFIG if n in hits else None
            repo["raw"] = raw
            self.rows.append(dict(repo["meta"], description="openpool.json", topics=["openpool"],
                                  url="https://ignored.invalid/"))
            if raw:
                self.hints[slug] = dict(path=POLICY, type="file", sha=blob_id(raw), size=len(raw),
                                        download_url="https://ignored.invalid/", content="ignored")

    def __call__(self, path, timeout):
        assert 0 < timeout <= 4
        if path.startswith(("/orgs/", "/users/")) or path.endswith(CONTENT):
            self.calls.append(path)
            headers = {"x-ratelimit-reset": str(self.now+3600)}
            if path.endswith(CONTENT):
                data = self.hints.get(path[len("/repos/"):-len(CONTENT)])
                status = 200 if data else 404
            else:
                headers["link"] = '<https://ignored.invalid/page>; rel="next"'
                status, data = 200, self.rows[:30]
            data = deepcopy(data)
        else:
            status, headers, data = super().__call__(path, timeout)
        headers["x-ratelimit-remaining"] = str(self.allowance-len(self.calls))
        result = (status, headers, data)
        return self.adjust(path, result) if self.adjust else result

    def lookup(self, kind="org", limit=8):
        return find(kind, "Example", get=self, clock=self.clock, limit=limit)


class TestFind(unittest.TestCase):
    def setUp(self):
        for name in ("socket.socket", "socket.getaddrinfo", "http.client.HTTPSConnection"):
            self.enterContext(patch(name, side_effect=AssertionError(name)))

    def test_default_off_and_no_untrusted_targets(self):
        with patch.object(PublicREST, "_get") as transport, redirect_stdout(StringIO()) as text:
            self.assertEqual(main(["--org", "Example"]), 0)
            self.assertIn("Preview only", text.getvalue())
            with self.assertRaises(Refusal):
                find("user", "example")
            for arg in ("", "../x", "ex--ample", "other/owner", "a?x", "https://invalid.example", "é"):
                with self.assertRaises(SystemExit), redirect_stderr(StringIO()):
                    main(["--user", arg, "--public"])
            for limit in (True, 0, 9):
                with self.assertRaises(Refusal):
                    find("org", OWNER, limit=limit, allow_public_read=True)
            transport.assert_not_called()

    def test_anonymous_transport_and_handoff(self):
        p = Portfolio()
        def respond(path, timeout, headers):
            self.assertEqual(headers, {})
            return p(path, timeout)
        with patch.object(PublicREST, "_get", side_effect=respond), patch("time.time", return_value=NOW), \
                redirect_stdout(StringIO()) as output:
            self.assertEqual(main(["--public", "--user", OWNER]), 0)
        text = output.getvalue()
        self.assertIn("example/project8", text)
        self.assertIn("Nothing added", text)
        self.assertNotIn("ignored.invalid", text)
        self.assertEqual(p.calls[0], "/users/example/repos?type=owner&sort=pushed&direction=desc&per_page=30&page=1")
        self.assertEqual(len(p.calls), 17)
        self.assertFalse(any("/issues" in x or "ignored.invalid" in x for x in p.calls))

    def test_partial_page_and_no_second_signal_needed(self):
        p = Portfolio(40, (2, 8, 9, 31))
        for row in p.rows:
            row.update(description="", topics=[])
        result = p.lookup()
        self.assertEqual(p.calls[0], "/orgs/example/repos?type=public&sort=pushed&direction=desc&per_page=30&page=1")
        self.assertEqual(result["matches"], [dict(slug=f"example/project{i}",checked=iso(NOW)) for i in (2,8)])
        self.assertEqual((result["reads"],result["probed"],result["checked"]), (25,8,2))
        self.assertEqual(len(p.calls), 25)
        self.assertFalse(any("project9" in x or "project31" in x for x in p.calls))
        self.assertEqual(Portfolio(8, (1,2,3)).lookup()["stop"], "check_limit")
        self.assertEqual(Portfolio(8).lookup(limit=3)["reads"], 4)

    def test_skip_private_fork_archive_duplicate_and_wrong_owner(self):
        p = Portfolio()
        for i, change in enumerate((dict(private=True),dict(visibility="private"),dict(archived=True),
                                    dict(disabled=True),dict(fork=True),dict(mirror_url="x"),
                                    dict(full_name="other/project"))):
            p.rows[i].update(change)
        p.rows.extend([dict(p.rows[-1]), dict(p.rows[-1], full_name="../x"), None])
        self.assertEqual(p.lookup()["probed"], 0)
        self.assertEqual(len(p.calls), 1)

    def test_contents_hint_is_not_consent(self):
        for change in (dict(mode="120000"),dict(mode="100755"),dict(tree_mode="160000"),
                       dict(raw=None),dict(raw=b'{"openpool":1,"enabled":false}'),
                       dict(raw=b'{"openpool":1,"profile":true}'),dict(raw=b'{"openpool":'),
                       dict(raw=CONFIG+b"\n")):
            p = Portfolio(1, (1,))
            p.repos["example/project1"].update(change)
            self.assertEqual(p.lookup()["matches"], [])
        for change in (dict(type="dir"),dict(size=True),dict(size=65537),dict(path="openpool.json")):
            p = Portfolio(1, (1,))
            p.hints["example/project1"].update(change)
            self.assertEqual(p.lookup()["checked"], 0)

    def test_change_between_list_and_check_or_during_check(self):
        for change in (dict(id=1), dict(default_branch="other"),dict(private=True), dict(archived=True)):
            p = Portfolio(1, (1,))
            p.repos["example/project1"]["meta"].update(change)
            self.assertEqual(p.lookup()["matches"], [])
        p = Portfolio(1, (1,))
        def mutate(path, data, headers):
            if "/git/blobs/" in path:
                p.repos["example/project1"]["raw"] = None
        p.intercept = mutate
        self.assertEqual(p.lookup()["matches"], [])

    def test_throttle_including_not_found_and_malformed_responses(self):
        p = Portfolio()
        p.allowance = 15
        self.assertEqual(p.lookup()["stop"], "budget")
        self.assertEqual(len(p.calls), 3)
        for status, headers, reason in ((403, {"retry-after":"90"}, "rate_limited"),
                                        (429, {}, "rate_limited"), (200, {"age":"1"}, "unavailable"),
                                        (200, {}, "unavailable"), (404, {}, "not_found")):
            p = Portfolio()
            p.adjust = lambda path, r: (status, r[1] | headers, {"unexpected":"field"})
            report = p.lookup()
            self.assertEqual(report["stop"], reason)
            self.assertEqual(len(p.calls), 1)
        p = Portfolio()
        p.allowance = 1
        self.assertEqual(p.lookup()["retry"], iso(NOW+3600))
        self.assertEqual(len(p.calls), 1)

    def test_no_retry_or_url_following(self):
        p = Portfolio()
        p.adjust = lambda path, r: (429, r[1] | {"retry-after":"75"}, None) if path.endswith(CONTENT) else r
        self.assertEqual(p.lookup()["retry"], iso(NOW+75))
        self.assertEqual(len(p.calls), 2)

    def test_malformed_quota_deadline_and_owner_absence(self):
        p = Portfolio()
        def missing(path, result):
            result[1].pop("x-ratelimit-remaining")
            return result
        p.adjust = missing
        self.assertEqual(p.lookup()["stop"], "unavailable")
        self.assertEqual(len(p.calls), 1)
        p = Portfolio()
        with patch("time.monotonic", side_effect=[0, 0, 0, 21]):
            self.assertEqual(p.lookup()["stop"], "unavailable")
        self.assertEqual(len(p.calls), 1)
        p.rows = []
        self.assertEqual(p.lookup()["probed"], 0)

    def test_probe_redirect(self):
        p = Portfolio(1, (1,))
        p.adjust = lambda path, r: (302, r[1] | {"location":"https://ignored.invalid"}, None) if path.endswith(CONTENT) else r
        self.assertFalse(p.lookup()["matches"])
        self.assertEqual(len(p.calls), 2)

    def test_existing_studio_always_checks_again(self):
        with tempfile.TemporaryDirectory() as temp:
            p = Portfolio()
            app = App(ObservedDirectory(Path(temp)/"studio.sqlite",p,clock=p.clock))
            slug = p.lookup()["matches"][0]["slug"]
            self.assertFalse(app.directory.listing()["items"])
            p.repos[slug]["raw"] = None
            url = "https://github.com/" + slug
            self.assertEqual(post(app,url), (404, {"error":"no_config"}))
            p.repos[slug]["raw"] = CONFIG
            self.assertEqual(post(app,url)[0], 200)
            self.assertEqual(app.request("GET","/v1/repos/"+slug+"/candidates")[1]["issues"], [1,2])
            p.now += 3600
            p.calls.clear()  # New simulated anonymous quota window.
            self.assertEqual(app.request("GET","/v1/repos/"+slug)[0], 404)
            self.assertTrue(p.lookup()["matches"])
            self.assertEqual(app.request("GET","/v1/repos/"+slug)[0], 404)

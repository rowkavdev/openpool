"""Offline fixtures for the public participation snapshot."""
import base64
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "art"))
import refresh_community as c

RULE = b'{"openpool":1,"labels":["openpool"]}\n'
PROFILE = b'{"openpool":1,"profile":true}\n'


class Refresh(unittest.TestCase):
    def setUp(self):
        self.mode = "100644"
        self.issue_pages = []
        self.incomplete = False
        self.duplicate = False
        self.moved = False
        self.n = 0

    def read(self, path, public=False):
        repo = dict(id=1, owner=dict(login="example", type="Organization", id=100),
                    full_name="example/doc", has_issues=True, default_branch="main",
                    archived=False, fork=False, disabled=False, mirror_url=None, private=False, visibility="public")
        if path.startswith("/orgs/"):
            self.assertTrue(public)
            return [repo, dict(repo, full_name="example/fork", fork=True)]
        if path.startswith("/search/code"):
            return {"incomplete_results": self.incomplete, "total_count": 3,
                    "items": [dict(repository=dict(full_name=slug, private=False), path=".github/openpool.json")
                              for slug in ("Example/doc", "june/june", "nobody/nobody")]}
        if path == "/repos/nobody/nobody":
            self.assertTrue(public)
            return None
        if path == "/repos/june/june":
            self.assertTrue(public)
            return dict(repo, full_name="june/june", id=2, owner=dict(login="june", type="User", id=13))
        self.assertFalse(public)
        data = PROFILE if path.startswith("/repos/june/june/") else RULE
        if path.endswith("/branches/main"):
            self.n += 1
            return dict(commit=dict(sha=("d" if self.moved and self.n == 2 else "a")*40))
        if path.endswith("/git/trees/" + "a"*40):
            return dict(truncated=False, tree=[dict(path=".github", type="tree", mode="040000", sha="b"*40)])
        if path.endswith("/git/trees/" + "b"*40):
            file = dict(path="openpool.json", type="blob", mode=self.mode, sha="c"*40, size=len(data))
            return dict(truncated=False, tree=[file, dict(file, path="OPENPOOL.JSON")] if self.duplicate else [file])
        if path.endswith("/git/blobs/" + "c"*40):
            return dict(sha="c"*40, encoding="base64", content=base64.b64encode(data).decode())
        if path.endswith("/labels/openpool"):
            return dict(name="openpool", id=7)
        if "/issues?" in path:
            self.issue_pages.append(path)
            if path.endswith("&page=2"):
                return []
            row = dict(id=1, labels=[dict(name="openpool", id=7)], locked=False, assignees=[], state="open",
                       repository_url="https://api.github.com/repos/example/doc")
            return [row, row, dict(row, locked=True, id=2), dict(row, pull_request={}, id=3),
                    dict(row, assignees=[1], id=4), dict(row, labels=[], id=5)] + [dict(row, state="closed")]*94
        raise AssertionError(path)

    def test_scoped_totals_and_minimal_output(self):
        result = c.collect(self.read, "example")
        self.assertEqual(result["profiles"], 1)
        self.assertEqual([p["repo"] for p in result["projects"]], ["example/doc"])
        self.assertEqual(result["projects"][0]["issues"], 1)
        self.assertEqual(len(self.issue_pages), 2)
        self.assertNotIn("june", json.dumps(result))
        self.assertNotIn("nobody", json.dumps(result))

    def test_invalid_opt_ins(self):
        for bad in (b'{"openpool":true}', RULE.replace(b'1,', b'1,"openpool":1,'),
                    RULE.replace(b'1,', b'1,"enabled":false,'), PROFILE, RULE.replace(b'["openpool"]', b'["other"]')):
            self.assertIsNone(c.opt_in(bad, False))
        self.assertEqual(c.opt_in(PROFILE, True), "profile")

    def test_symlinks_and_case_collisions_do_not_count(self):
        self.mode = "120000"
        self.assertEqual(c.collect(self.read, "example")["projects"], [])
        self.mode = "100644"
        self.duplicate = True
        self.assertEqual(c.collect(self.read, "example")["profiles"], 0)

    def test_failed_checks_prevent_publication(self):
        self.incomplete = True
        with self.assertRaises(ValueError):
            c.collect(self.read, "example")
        self.incomplete, self.moved = False, True
        with self.assertRaises(ValueError):
            c.collect(self.read, "example")

    def test_daily_history(self):
        result = c.collect(self.read, "example")
        with tempfile.TemporaryDirectory() as directory:
            out = Path(directory) / "community.json"
            for date in ("2026-05-01", "2026-05-01", "2026-05-02"):
                c.save(dict(result, asOf=date + "T03:00:00Z"), out)
            history = json.loads(out.read_text(encoding="utf-8"))["history"]
            self.assertEqual(len(history), 2)
            self.assertEqual(history[0]["issues"], 1)


if __name__ == "__main__":
    unittest.main()

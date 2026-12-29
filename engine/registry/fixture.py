"""Frozen fictional REST origin. It cannot contact GitHub or resolve arbitrary URLs."""

import base64
from datetime import datetime, timezone
import hashlib
import json
from urllib.parse import parse_qs

from openpool.io import blob_id
from .api import App
from .github import PAGE
from .store import Directory

NOW = int(datetime(2026, 12, 29, 11, tzinfo=timezone.utc).timestamp())


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()[:40]


def issue(n, label="good first issue"):
    return dict(number=n, state="open", locked=False, assignees=[], labels=[{"name": label}])


def credit(pr, author):
    return dict(pr=pr, author=author, merged=True, linked=True, authorized=True)


class Origin:
    def __init__(self):
        self.now = NOW
        self.calls = []
        self.repos = {}
        self.indexed = []
        for name in ("core", "tools", "web", "docs", "missing", "disabled", "broken"):
            self.add("example/" + name)
        self.repos["example/missing"]["raw"] = None
        self.repos["example/disabled"]["raw"] = b'{"openpool":1,"enabled":false}'
        self.repos["example/broken"]["raw"] = b'{"openpool":'
        self.repos["example/tools"]["raw"] = b'{"openpool":1,"enabled":true,"labels":["help wanted"]}'
        self.repos["example/core"]["issues"] = [
            *[issue(n) for n in range(1, 8)], issue(8, "help wanted"),
            dict(issue(9), pull_request={}), dict(issue(10), assignees=[{}]),
            issue(11, "bug"), dict(issue(12), locked=True)]
        self.indexed = ["example/core", "example/tools", "example/web"]

    def clock(self):
        return self.now

    def add(self, slug):
        self.repos[slug] = dict(meta=dict(full_name=slug, id=83000+len(self.repos), private=False,
            visibility="public", default_branch="main", archived=False, disabled=False,
            mirror_url=None, fork=False, has_issues=True), raw=b'{"openpool":1}',
            issues=[issue(1), issue(2, "help wanted")], mode="100644", tree_mode="040000")
        return self.repos[slug]

    def __call__(self, target, timeout):
        self.calls.append(target)
        path, _, query = target.partition("?")
        page = int(parse_qs(query).get("page", ["1"])[0])
        headers = {"x-ratelimit-remaining":"100", "x-ratelimit-reset":str(self.now + 900)}
        if path == "/search/code":
            hits = []
            for slug in self.indexed[(page-1)*PAGE:page*PAGE]:
                item = self.repos[slug]
                hits.append(dict(repository=item["meta"], path=".github/openpool.json",
                                 sha=blob_id(item["raw"] or b"")))
            return 200, headers, dict(total_count=len(self.indexed), items=hits, incomplete_results=False)
        _, kind, owner, name, *parts = path.split("/")
        assert kind == "repos"
        slug = owner + "/" + name
        r = self.repos.get(slug)
        if not r:
            return 404, headers, None
        meta, raw = r["meta"], r["raw"]
        oid = blob_id(raw or b"")
        tree, folder, head = [digest(slug+oid+x) for x in ("tree", "folder", "head")]
        branch = "heads/" + meta["default_branch"]
        data = {
            "": meta,
            "git/ref/"+branch: dict(ref="refs/"+branch, object=dict(type="commit", sha=head)),
            "git/commits/"+head: dict(sha=head, tree=dict(sha=tree)),
            "git/trees/"+tree: dict(sha=tree, truncated=False, tree=[
                dict(path=".github", type="tree", mode=r["tree_mode"], sha=folder)]),
            "git/trees/"+folder: dict(sha=folder, truncated=False, tree=[] if raw is None else [
                dict(path="openpool.json", type="blob", mode=r["mode"], sha=oid, size=len(raw))]),
            "git/blobs/"+oid: dict(sha=oid, size=len(raw or b""), encoding="base64",
                                  content=base64.encodebytes(raw or b"").decode()),
            "issues": r["issues"][(page-1)*100:page*100]
        }
        key = "/".join(parts)
        if key == "issues" and len(r["issues"]) > page*100:
            headers["link"] = '<https://api.github.com/ignored>; rel="next"'
        if key not in data:
            return 404, headers, None
        return 200, headers, json.loads(json.dumps(data[key]))


def make_app(path):
    """Seed a fresh database through the reader and the operator-only evidence interface."""
    origin = Origin()
    directory = Directory(path, origin, search=origin, clock=origin.clock, fixture=True)
    with directory.db() as db:
        populated = db.execute("SELECT 1 FROM projects LIMIT 1").fetchone()
    if not populated:
        directory.run_due(limit=2)
        directory.run_due()
        directory.attribution(["sampledev"])
        for slug in origin.indexed:
            core = slug == "example/core"
            authors = ["sampledev"] * (4 if core else 2)
            if core:
                authors += ["demo-a","demo-b","demo-c","demo-d"] * 2 + ["demo-a","demo-b"]
            with directory.db() as db:
                rid, head = db.execute("SELECT rid,head FROM projects WHERE slug=?", (slug,)).fetchone()
            directory.attest(slug, rid, head, NOW, holds={1:NOW+600, 2:NOW+900} if core else {},
                             accepted=[credit(n, a) for n,a in enumerate(authors, 101)])
    return App(directory)

"""Exercise website/run on isolated mock HTTPS origins, with Chrome network disabled.

Run: python check_run.py [PATH_TO_WEBSITE]
Requires Python 3.10+, Playwright, Chrome and Git. No accounts or servers.
"""
import base64
import copy
import hashlib
import json
import os
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

SITE = "https://openpool.invalid/"
API = "https://api.github.com/repos/example/demo"
LABEL = "openpool: readme"
HEAD = "a" * 40
ROOT = "b" * 40
STAGES = "repository head commit tree config issue readme verify verify verify".split()
DOC = "# Project guide\n\n[Guide](docs/GUIDE.md)\n"
DONE = DOC.replace("GUIDE", "guide")
PLAIN = DOC.replace("GUIDE.md", "guide")
ASSETS = {"openpool.svg": "image/svg+xml", "run/index.html": "text/html", "run/run.css": "text/css"}
ASSETS.update({"run/" + x + ".js": "text/javascript" for x in ["read", "repair", "diff", "log", "choose", "attempts", "submit", "run"]})


def responses(name, text):
    def blob(path, content):
        raw = content.encode()
        digest = hashlib.sha1(b"blob %d\0" % len(raw) + raw, usedforsecurity=False).hexdigest()
        entry = dict(path=path, type="blob", mode="100644", size=len(raw), sha=digest)
        data = dict(encoding="base64", size=len(raw), sha=digest, content=base64.encodebytes(raw).decode())
        return entry, (API + "/git/blobs/" + digest, data)

    repo = dict(id=301, full_name="Example/Demo", name="Demo", owner=dict(id=11, type="Organization", login="Example"),
                default_branch="trunk", archived=False, disabled=False, private=False, fork=False,
                visibility="public", mirror_url=None, has_issues=True)
    branch = (API + "/git/ref/heads/trunk", dict(ref="refs/heads/trunk", object=dict(type="commit", sha=HEAD)))
    commit = (API + "/git/commits/" + HEAD, dict(sha=HEAD, tree=dict(sha=ROOT)))
    policy = {"openpool": 1, "labels": [LABEL]}
    if name == "disabled":
        policy["enabled"] = False
    rule, config = blob(".github/openpool.json", json.dumps(policy))
    readme, doc = blob("README.md", text)
    guide, _ = blob("docs/guide.md", "# Guide\n")
    folder = dict(type="tree", mode="040000", sha="c"*40)
    entries = [dict(folder, path=".github"), rule, readme, dict(folder, path="docs"), guide]
    if name == "missing":
        entries.remove(rule)
    types = {"file": ("100644", "blob"), "folder": ("040000", "tree"),
             "symlink": ("120000", "blob"), "submodule": ("160000", "commit")}
    if name in types:
        mode, kind = types[name]
        entries.append(dict(path="docs/guide", type=kind, mode=mode, sha="d"*40))
        if name == "folder":
            entries.append(blob("docs/guide/index.js", "// inert")[0])
    tree = (API + "/git/trees/" + ROOT + "?recursive=1", dict(sha=ROOT, truncated=False, tree=entries))

    def issue(n, **extra):
        return dict(id=1000+n, number=n, repository_url=API, url=API + f"/issues/{n}",
                    state="open", locked=False, assignees=[], updated_at="2026-01-01T00:00:00Z",
                    labels=[dict(id=12, name=LABEL)], user=dict(login="PRIVATE_LOGIN"),
                    title="PRIVATE_TITLE", body="PRIVATE_BODY <img src='https://forbidden.invalid'>", **extra)

    chosen = issue(42)
    rows = [issue(1, pull_request={}), issue(2, assignee={"login": "PRIVATE_OTHER"}), chosen]
    if name == "empty":
        rows.pop()
    issues = (API + "/issues?state=open&labels=openpool%3A%20readme&sort=created&direction=asc&per_page=30", rows)
    check, ref, final = copy.deepcopy((chosen, branch, repo))
    if name == "assigned":
        check["assignees"] = [{"login": "PRIVATE_NEW"}]
    if name == "moved":
        ref[1]["object"]["sha"] = "e"*40
    if name == "replaced":
        final["owner"]["id"] += 1
    return [(API, repo), branch, commit, tree, config, issues, doc, (chosen["url"], check), ref, (API, final)]


def download(page, selector, filename):
    with page.expect_download() as event:
        page.locator(selector).click()
    file = event.value
    assert file.suggested_filename == filename
    payload = file.path().read_bytes()
    assert b"PRIVATE_" not in payload
    return payload


def verify_patch(payload, before):
    assert payload.startswith(b"diff --git a/README.md b/README.md\n") and payload.count(b"diff --git") == 1
    with TemporaryDirectory() as tmp:
        path = Path(tmp) / "README.md"
        path.write_bytes(before.encode())
        for opts, wanted in [([], DONE), (["--reverse"], before)]:
            subprocess.run(["git", "-c", "core.autocrlf=false", "apply", "--no-index", "--whitespace=error", *opts],
                           input=payload, cwd=tmp, check=True, env=dict(os.environ, GIT_CONFIG_GLOBAL=os.devnull,
                                                                       GIT_CONFIG_NOSYSTEM="1"))
            assert path.read_bytes() == wanted.encode()


def scenario(browser, assets, name, reads, code=None, text=DOC, edits=1):
    # Every call is fulfilled, failed, or parked for cancellation. No pass-through.
    ctx = browser.new_context(offline=True, service_workers="block", accept_downloads=True)
    ctx.set_default_timeout(3500)
    ctx.add_cookies([dict(name="synthetic", value="must_not_send", url="https://api.github.com",
                          sameSite="None", secure=True)])
    steps, seen, held, errors, downloads = responses(name, text), [], [], [], []
    headers = {"access-control-allow-origin": "*", "x-ratelimit-remaining": "50",
               "x-ratelimit-reset": str(int(time.time()) + 3600),
               "access-control-expose-headers": "x-ratelimit-remaining,x-ratelimit-reset"}

    def intercept(route):
        req = route.request
        if req.url in assets and req.method == "GET":
            mime, body = assets[req.url]
            route.fulfill(content_type=mime, body=body)
            return
        i = len(seen)
        if (i >= len(steps) or req.url != steps[i][0] or req.method != "GET" or req.post_data is not None or
                any(h in req.all_headers() for h in ("cookie", "authorization", "referer", "proxy-authorization"))):
            errors.append(f"unexpected request at step {i+1}")
            route.abort()
            return
        seen.append(req.url)
        if i == 5 and name in {"cancel", "leave"}:
            held.append(route)
        elif i == 5 and name == "offline":
            route.abort("internetdisconnected")
        elif i == 7 and name == "gone":
            route.fulfill(status=404, headers=headers, json={"message": "PRIVATE_GONE"})
        elif i == 3 and name == "limit":
            route.fulfill(status=429, headers=headers, json={"message": "PRIVATE_LIMIT"})
        else:
            route.fulfill(headers=headers, json=steps[i][1])

    ctx.route("**/*", intercept)
    ctx.route_web_socket("**/*", lambda ws: (errors.append("unexpected WebSocket"), ws.close()))
    p = ctx.new_page()
    p.on("pageerror", lambda e: errors.append("page error: " + str(e)))
    p.on("download", lambda download: downloads.append(download.suggested_filename))
    p.clock.install()
    p.goto(SITE + "run/index.html#Example/Demo")
    expect(p.locator("#repo")).to_have_value("example/demo")
    expect(p.locator("#review")).to_be_hidden()
    if name == "save":
        p.clock.fast_forward(121000)
        p.locator("#start").dispatch_event("submit", {"cancelable": True})
        expect(p.locator("#intro")).to_be_visible()
    assert not seen and not errors
    if name == "invalid":
        p.locator("#repo").fill("https://github.com/example/demo?extra=123")
        p.locator("#run").click()
        expect(p.locator("#repo")).to_have_attribute("aria-invalid", "true")
        expect(p.locator("#intro")).to_be_visible()
    else:
        p.locator("#run").click()
        if name in {"cancel", "leave"}:
            expect(p.locator("#read-count")).to_have_text("6")
            expect(p.locator("#download")).to_be_disabled()
            assert len(held) == 1
            p.locator("#cancel" if name == "cancel" else "#back").click()
            held[0].fulfill(headers=headers, json=steps[5][1])
        if name == "leave":
            expect(p.locator("#intro")).to_be_visible()
            expect(p.locator("#review")).to_be_hidden()
            p.clock.fast_forward(130000)
        else:
            expect(p.locator("#progress")).to_be_hidden()
            expect(p.locator("#read-count")).to_have_text(str(reads))
            if name == "expired":
                expect(p.locator("#patch")).to_be_visible()
                p.clock.fast_forward(121000)
            if name == "wake":
                p.locator("#patch").focus()
                p.clock.set_system_time(datetime.now(timezone.utc) + timedelta(seconds=130))
                p.keyboard.press("Enter")
            if code:
                expect(p.locator("#issue")).to_be_hidden()
                expect(p.locator("#help")).to_be_visible()
                expect(p.locator("#patch")).to_be_hidden()
                expect(p.locator("#edits")).to_be_empty()
            else:
                expect(p.locator("#project")).to_have_text("example/demo #42")
                expect(p.locator("#on-github")).to_have_attribute("href", "https://github.com/example/demo/issues/42")
                if edits:
                    expect(p.locator("#result")).to_have_text("One fix ready.")
                    expect(p.locator("#edits del")).to_have_text(text.splitlines()[-1])
                    expect(p.locator("#edits ins")).to_have_text("[Guide](docs/guide.md)")
                    payload = download(p, "#patch", "openpool-readme.patch")
                    expect(p.locator("#patch")).to_be_disabled()
                    verify_patch(payload, text)
                else:
                    expect(p.locator("#result")).to_have_text("No safe fixes found.")
                    expect(p.locator("#patch")).to_be_hidden()
            raw = download(p, "#download", "openpool-activity.json")
            assert b"docs/" not in raw and b"Project guide" not in raw
            record = json.loads(raw)
            assert record["status"] == ("stopped" if code else "exported" if edits else "ready")
            assert record["code"] == code and record["sample"] is False
            actual = [(e["count"], e["stage"]) for e in record["events"]]
            assert actual == list(enumerate(STAGES[:reads], 1))
            scope = record["permissions"]
            assert all(scope[k] == 0 for k in ("commands", "repositoryWrites", "providerTokens"))
            assert scope["commentsRead"] is scope["externalModel"] is scope["issueTextUsed"] is False
            verified = record["verified"]
            if code and code != "stale":
                assert verified is None
            else:
                assert {k: v for k, v in verified.items() if k != "skipped"} == dict(
                    slug="example/demo", issue=42, head=HEAD, edits=edits)
    expected = [] if name in ("invalid", "leave") else ["openpool-activity.json"]
    if not code and edits and expected:
        expected.insert(0, "openpool-readme.patch")
    assert downloads == expected, (name, downloads)
    assert "PRIVATE_" not in p.content()
    assert not p.evaluate("localStorage.length + sessionStorage.length")
    assert not errors and len(seen) == reads, (name, errors, len(seen))
    ctx.close()
    print(name, len(seen), code or "ok", flush=True)


def main(site):
    assets = {SITE+path: (mime, (site/path).read_bytes()) for path, mime in ASSETS.items()}
    with sync_playwright() as pw:
        b = pw.chromium.launch(channel="chrome", headless=True,
                               args=["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"])
        scenario(b, assets, "save", 10)
        scenario(b, assets, "invalid", 0)
        scenario(b, assets, "cancel", 6, "cancelled")
        scenario(b, assets, "leave", 6)
        scenario(b, assets, "assigned", 8, "changed")
        scenario(b, assets, "gone", 8, "changed")
        scenario(b, assets, "moved", 9, "changed")
        scenario(b, assets, "replaced", 10, "changed")
        scenario(b, assets, "expired", 10, "stale")
        scenario(b, assets, "wake", 10, "stale")
        scenario(b, assets, "missing", 4, "missing")
        scenario(b, assets, "disabled", 5, "disabled")
        scenario(b, assets, "empty", 6, "issue")
        scenario(b, assets, "offline", 6, "unavailable")
        scenario(b, assets, "limit", 4, "limited")
        scenario(b, assets, "extensionless", 10, text=PLAIN)
        for name in ("file", "folder", "symlink", "submodule"):
            scenario(b, assets, name, 10, text=PLAIN, edits=0)
        scenario(b, assets, "typo", 10, text=DOC.replace("GUIDE", "guied"), edits=0)
        b.close()


if __name__ == "__main__":
    main(Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[1] / "website")

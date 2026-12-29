"""Compare Check and Run on one synthetic snapshot. Run with Python, Playwright and Chrome."""
import base64
import hashlib
import time
from collections import deque
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from check_run import API, ASSETS, DOC, LABEL, SITE, responses

ROOT = Path(__file__).resolve().parents[1]
PAGE = API + "/issues?state=open&sort=created&direction=desc&per_page=100"
RULE = b'{"openpool":1,"labels":["openpool: readme"]}'
OFF = b'{"openpool":1,"enabled":false,"labels":["openpool: readme"]}'


def snapshots(name, raw):
    run = responses("save", DOC)
    entries = run[3][1]["tree"]
    folder, policy, readme = entries[:3]
    digest = hashlib.sha1(f"blob {len(raw)}\0".encode() + raw, usedforsecurity=False).hexdigest()
    policy.update(sha=digest, size=len(raw))
    blob = dict(sha=digest, size=len(raw), encoding="base64", content=base64.b64encode(raw).decode())
    run[4] = (API + "/git/blobs/" + digest, blob)
    if name.endswith("no README"):
        entries.remove(readme)
    branch = "release/Docs"
    for i in (0, 9):
        run[i][1].update(default_branch=branch, has_issues=name != "issues off")
    for i in (1, 8):
        run[i][1]["ref"] = "refs/heads/" + branch
        run[i] = (API + "/git/ref/heads/" + branch, run[i][1])
    rows = run[5][1]
    chosen, detail = rows[-1], run[7][1]
    if name.startswith("generic"):
        chosen["labels"][0]["name"] = "Help Wanted"
    if name == "issue case":
        chosen["labels"][0]["name"] = LABEL.upper()
    if name == "extra label":
        chosen["labels"].append(dict(id=13, name="docs"))
        detail["labels"] = chosen["labels"][::-1]
    if name == "issue replaced":
        detail["id"] += 1
    if name == "label replaced":
        detail["labels"][0]["id"] += 1
    if name == "branch changed":
        run[9][1]["default_branch"] = "other"
    if name == "head changed":
        run[8][1]["object"]["sha"] = "e" * 40

    # Check reads two nonrecursive trees, then rechecks the policy after Find issues.
    def tree(sha, items):
        return API + "/git/trees/" + sha, dict(sha=sha, truncated=False, tree=items)

    root = tree(run[3][1]["sha"], [item for item in entries if "/" not in item["path"]])
    sub = tree(folder["sha"], [dict(policy, path="openpool.json")])
    check = run[:3] + [root, sub, run[4], run[1], run[0]]
    lookup = [(PAGE, rows[::-1]), run[4], *run[8:]]
    return check, lookup, run


def exercise(browser):
    assets = {**ASSETS, "check/index.html": "text/html", "check/check.js": "text/javascript",
              "check/check.css": "text/css"}
    static = {SITE + key: (mime, (ROOT / "website" / key).read_bytes()) for key, mime in assets.items()}
    ctx = browser.new_context(offline=True, service_workers="block")
    pending, errors = deque(), []

    def respond(route):
        req = route.request
        if req.method == "GET" and req.url in static:
            mime, data = static[req.url]
            return route.fulfill(content_type=mime, body=data)
        if (req.method != "GET" or not pending or req.url != pending[0][0] or
                {"cookie", "referer", "authorization"} & req.all_headers().keys()):
            errors.append(req.url)
            return route.abort()
        route.fulfill(json=pending.popleft()[1], headers={
            "access-control-allow-origin": "*", "x-ratelimit-remaining": "50",
            "access-control-expose-headers": "x-ratelimit-remaining,x-ratelimit-reset",
            "x-ratelimit-reset": str(int(time.time()) + 3600)})

    ctx.route("**/*", respond)
    ctx.route_web_socket("**/*", lambda ws: (errors.append("WebSocket"), ws.close()))
    page = ctx.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    get = page.locator

    def case(name, code, reads, raw=RULE, *, guide=True, find=True):
        check, lookup, run = snapshots(name, raw)
        page.goto(SITE + "check/index.html#example/demo")
        pending.extend(check)
        get("#submit").click()
        expect(get("#result")).to_have_attribute("data-state", "disabled" if raw == OFF else "active")
        assert not pending and not errors, (name, errors)
        assert get("#guide").is_visible() == guide and get("#find").is_visible() == find, name
        if guide:
            expect(get("#guide")).to_have_attribute("href", "../run/index.html#example/demo")
        if find:
            pending.extend(lookup[:3] if name == "head changed" else lookup)
            get("#find").click()
            if name in ("branch changed", "head changed"):
                expect(get("#result")).to_have_attribute("data-state", "changed")
                expect(get("#guide")).to_be_hidden()
                expect(get("#matches li a")).to_have_count(0)
            else:
                expect(get("#matches")).to_be_visible()
                expect(get("#matches li a")).to_have_attribute("href", "https://github.com/example/demo/issues/42")
        assert not pending and not errors, (name, errors)

        page.goto(SITE + "run/index.html#example/demo")
        pending.extend(run[:reads])
        get("#run").click()
        expect(get("#progress")).to_be_hidden()
        assert not errors, (name, errors)
        if code:
            expect(get("#issue")).to_be_hidden()
            expect(get("#events li").last).to_have_text("Stopped · " + code)
            if code == "disabled":
                expect(get("#join")).to_be_hidden()
                assert get("#join").get_attribute("href") is None
            elif code == "label":
                expect(get("#join")).to_be_visible()
        else:
            expect(get("#patch")).to_be_visible()
            expect(get("#on-github")).to_have_attribute("href", "https://github.com/example/demo/issues/42")
        assert not pending, name
        print(name, "ok", reads, code or "ready", flush=True)

    case("disabled", "disabled", 5, OFF, guide=False, find=False)
    case("disabled no README", "disabled", 5, OFF, guide=False, find=False)
    case("active no README", "readme", 5)
    case("generic no README", "label", 5, b'{"openpool":1}\n', guide=False)
    case("exact", None, 10)
    case("explicit", None, 10, b'{"openpool":1,"enabled":true,"labels":["openpool: readme"]}')
    case("extra label", None, 10)
    case("generic", "label", 5, b'{"openpool":1}\n', guide=False)
    case("multiple", "label", 5, b'{"openpool":1,"labels":["openpool: readme","docs"]}', guide=False)
    case("policy case", "label", 5, b'{"openpool":1,"labels":["OpenPool: README"]}', guide=False)
    case("issue case", "issue", 6)
    case("issues off", "ineligible", 1, guide=False, find=False)
    case("branch changed", "changed", 10)
    case("head changed", "changed", 9)
    case("issue replaced", "changed", 8)
    case("label replaced", "changed", 8)
    ctx.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        chrome = pw.chromium.launch(channel="chrome", args=["--disable-background-networking",
                                                            "--host-resolver-rules=MAP * ~NOTFOUND"])
        try:
            exercise(chrome)
        finally:
            chrome.close()

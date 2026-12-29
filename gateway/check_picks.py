"""Exercise Check → issues → Plan offline, using the studio's simple label filter."""
import base64
import subprocess
import sys
import tempfile
import time
from collections import deque
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from check_site import API, REPO, ROOT, fits_viewport, public_check

sys.path.insert(0, str(ROOT / "engine"))
from registry.github import eligible, issue_facts, policy


PAGE = "/issues?state=open&sort=created&direction=desc&per_page=100"


def issue(number, **changes):
    return dict(number=number, id=1000 + number, state="open", repository_url=API,
                url=f"{API}/issues/{number}", locked=False, assignees=[],
                labels=[{"name": "AGENT Candidate"}], title="NOT_FOR_DISPLAY") | changes


def exercise(page, root, pending):
    get = page.locator
    check = (root / "check/index.html").as_uri()
    page.goto(check + "#example/demo")
    expect(get("#url")).to_have_value(REPO)
    setup = "../../site/index.html" if root.name == "website" else "../setup/index.html"
    expect(get("#starter a")).to_have_attribute("href", setup)
    expect(get("#find")).to_be_hidden()
    missing = public_check()
    missing[3][1]["tree"] = []
    pending.extend(missing[:4] + missing[-2:])
    get("#url").press("Enter")
    expect(get("#actions a").first).to_have_attribute("href", setup + "#example/demo")
    assert not pending

    disabled = public_check()
    for index in (0, -1):
        disabled[index] = ("", dict(disabled[index][1], has_issues=False))
    pending.extend(disabled)
    get("#url").press("Enter")
    expect(get("#reason")).to_contain_text("Issues is turned off")
    expect(get("#find")).to_be_hidden()
    assert not pending

    def verify():
        pending.extend(public_check())
        get("#url").press("Enter")
        expect(get("#find")).to_be_visible()
        assert not pending

    def lookup(steps):
        pending.extend(steps)
        get("#find").press("Enter")
        expect(get("#find")).to_be_hidden()
        assert not pending

    rows = [issue(n, locked=n % 7 == 0, assignees=[{}] if n % 11 == 0 else [])
            for n in range(100, 0, -1)]
    rows[0] = issue(100, pull_request={})
    rows[1] = issue(99, labels=[{"name": "wrong"}])
    filters = policy(base64.b64decode(public_check()[5][1]["content"]), "example/demo")
    expected = [f"{REPO}/issues/{row['number']}" for row in rows if eligible(*issue_facts(row), filters)]
    steps = [(PAGE, rows)] + public_check()[5:]
    verify()
    get("#find").evaluate("button => button.click()")
    expect(get("#find")).to_have_text("Find issues")
    lookup(steps)
    expect(get("#matches")).to_be_visible()
    expect(get("#claims")).to_contain_text("unknown")
    expect(get("#coverage")).to_contain_text("100")
    expect(get("#coverage")).to_contain_text("Older issues may be missing")
    assert "NOT_FOR_DISPLAY" not in page.content()
    assert get("#matches li a").evaluate_all("links => links.map(a => a.href)") == expected
    fits_viewport(page)

    get("#copy").press("Enter")
    expect(get("#copied")).to_contain_text("10 links copied")
    copied = page.evaluate("window.copied")
    assert copied.splitlines() == expected[:10]
    get("#transfer a").press("Enter")
    expect(page).to_have_url((root / "plan/index.html").as_uri())
    expect(get("#links")).to_have_value("")
    get("#links").fill(copied)
    get("#add").press("Enter")
    expect(get("#rows > li")).to_have_count(10)

    page.goto(check + "#example/demo")
    verify()
    lookup([(PAGE, [issue(1)])] + public_check()[5:])
    page.evaluate("() => { navigator.clipboard.writeText = () => Promise.reject() }")
    get("#copy").press("Enter")
    expect(get("#manual")).to_have_value(REPO + "/issues/1")
    get("#url").fill(REPO + "-other")
    expect(get("#manual")).to_have_value("")
    expect(get("#matches li")).to_have_count(0)
    get("#url").fill(REPO)

    # A project can have open items on GitHub but no open issues.
    for sample, expected_text in [
        ([], "no open issues or pull requests"),
        ([issue(1, pull_request={}, locked=True), issue(2, pull_request={})],
         "2 pull requests and no issues"),
        ([issue(1, locked=True, assignees=[{}]), issue(2, assignees=[{}]), issue(3, labels=[])],
         "1 locked issue, 1 assigned issue, 1 issue without a matching label"),
    ]:
        verify()
        lookup([(PAGE, sample)] + public_check()[5:])
        expect(get("#coverage")).to_contain_text(expected_text)
        expect(get("#claims")).to_contain_text("Maintainers can invite help")
        expect(get("#transfer")).to_be_hidden()
        expect(get("#matches li")).to_have_count(0)
        fits_viewport(page)

    # A middle click can race a delayed expiry timer after a sleeping tab wakes.
    verify()
    lookup([(PAGE, [issue(1)])] + public_check()[5:])
    blocked = get("#first a").evaluate("""link => {
        const now = Date.now;
        Date.now = () => now() + 121000;
        const event = new MouseEvent("auxclick", {bubbles:true, cancelable:true, button:1});
        link.dispatchEvent(event);
        Date.now = now;
        return event.defaultPrevented;
    }""")
    assert blocked
    expect(get("#matches li")).to_have_count(0)

    blob, head, meta = public_check()[5:]
    for sequence in [
        [(PAGE, [issue(1, repository_url=API + "-other")])],
        [(PAGE, [issue(1), issue(1)])],
        [(PAGE, [issue(1), issue(2, id=1001)])],
        [(PAGE, rows + [issue(101)])],
        [(PAGE, rows), (blob[0], dict(blob[1], content="AA=="))],
        [(PAGE, rows), blob, (head[0], dict(head[1], object=dict(type="commit", sha="d" * 40)))],
        [(PAGE, rows), blob, head, ("", dict(meta[1], id=3))],
        [(PAGE, rows), blob, head, ("", dict(meta[1], owner=dict(meta[1]["owner"], id=3)))],
        [(PAGE, rows), blob, head, ("", dict(meta[1], has_issues=False))],
    ]:
        verify()
        lookup(sequence)
        expect(get("#result")).to_be_visible()
        assert get("#result").get_attribute("data-state") in {"changed", "failed"}
        expect(get("#matches li, #actions a")).to_have_count(0)

    for payload, state in [(429, "limited"), ([issue(1, title="x" * (4 * 1024 * 1024))], "large")]:
        verify()
        lookup([(PAGE, payload)])
        expect(get("#result")).to_have_attribute("data-state", state)
        expect(get("#matches li, #actions a")).to_have_count(0)

    # The second click must not restart the original two-minute validity window.
    verify()
    page.clock.fast_forward(70000)
    lookup([(PAGE, [issue(2)])] + public_check()[5:])
    expect(get("#matches li")).to_have_count(1)
    page.clock.fast_forward(51000)
    expect(get("#result")).to_be_hidden()
    expect(get("#matches li")).to_have_count(0)

    verify()
    lookup([(PAGE, [])] + public_check()[5:])
    expect(get("#matches")).to_be_visible()
    expect(get("#transfer")).to_be_hidden()
    page.evaluate("""() => {
        Object.defineProperty(document, "hidden", {value:true, configurable:true});
        document.dispatchEvent(new Event("visibilitychange"));
        delete document.hidden;
    }""")
    expect(get("#result")).to_be_hidden()
    expect(get("#labels li")).to_have_count(0)


def run(browser, root, width):
    pending, errors = deque(), []
    context = browser.new_context(offline=True, service_workers="block", viewport={"width": width, "height": 780})

    def respond(route):
        request = route.request
        if request.method == "GET" and request.url.startswith(root.as_uri() + "/"):
            return route.continue_()
        if pending and request.method == "GET" and request.url == API + pending[0][0] and not (
                {"cookie", "referer", "authorization"} & request.all_headers().keys()):
            payload = pending.popleft()[1]
            return route.fulfill(status=429 if payload == 429 else 200, json=payload, headers={
                "Access-Control-Allow-Origin": "*",
                "Access-Control-Expose-Headers": "X-RateLimit-Remaining, X-RateLimit-Reset",
                "X-RateLimit-Remaining": "50", "X-RateLimit-Reset": str(int(time.time()) + 3600),
            })
        errors.append("Unexpected request " + request.url)
        route.abort()

    context.route("**/*", respond)
    context.add_init_script("""Object.defineProperty(navigator, "clipboard", {
        value: {writeText: async text => window.copied = text}
    })""")
    page = context.new_page()
    page.clock.install()
    page.on("pageerror", lambda error: errors.append(str(error)))
    try:
        exercise(page, root, pending)
    finally:
        context.close()
        assert not errors, errors


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
        export = Path(tmp).resolve() / "static export"
        subprocess.run([sys.executable, "-IB", ROOT / "tools/build_site.py", export], check=True)
        browser = pw.chromium.launch(channel="chrome", args=["--disable-background-networking",
                                                            "--host-resolver-rules=MAP * ~NOTFOUND"])
        try:
            run(browser, ROOT / "website", 320)
            run(browser, export, 1280)
        finally:
            browser.close()
        print("Passed issue checks and Plan handoff in the source ZIP layout and built site.")

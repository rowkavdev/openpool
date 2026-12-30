"""Walk the built site from disk and a nested HTTP mount. No GitHub access."""
import base64
import hashlib
import json
import struct
import subprocess
import sys
import tempfile
import time
from collections import deque
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urljoin
from xml.etree import ElementTree
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
API = "https://api.github.com/repos/example/demo"
REPO = "https://github.com/example/demo"


def public_check():
    """Exact GET sequence for one opt-in, including the closing identity checks."""
    policy = b'{"openpool":1,"labels":["agent candidate"]}'
    size = len(policy)
    blob = hashlib.sha1(f"blob {size}\0".encode() + policy, usedforsecurity=False).hexdigest()
    commit, root, folder = ("a" * 40, "b" * 40, "c" * 40)
    meta = dict(id=1, owner=dict(id=2, login="Example", type="User"), name="Demo",
                full_name="Example/Demo", default_branch="trunk", has_issues=True,
                visibility="public", private=False, fork=False, archived=False,
                disabled=False, mirror_url=None)
    ref = dict(ref="refs/heads/trunk", object=dict(type="commit", sha=commit))
    directory = dict(path=".github", type="tree", mode="040000", sha=folder)
    file = dict(path="openpool.json", type="blob", mode="100644", size=size, sha=blob)
    return [
        ("", meta),
        ("/git/ref/heads/trunk", ref),
        ("/git/commits/" + commit, dict(sha=commit, tree=dict(sha=root))),
        ("/git/trees/" + root, dict(sha=root, truncated=False, tree=[directory])),
        ("/git/trees/" + folder, dict(sha=folder, truncated=False, tree=[file])),
        ("/git/blobs/" + blob, dict(sha=blob, size=size, encoding="base64",
                                    content=base64.b64encode(policy).decode())),
        ("/git/ref/heads/trunk", ref),
        ("", meta),
    ]


def fits_viewport(page):
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), page.url


def reserve(page, home):
    get = page.locator
    for key, offered in [("ArrowRight", 15), ("Home", 0), ("End", 19)]:
        page.goto(home)
        page.get_by_role("slider").press(key)
        expect(get("#offer")).to_have_text(f"{offered}%")
        expect(get("#kept")).to_have_text(f"{19 - offered}%")
        expect(get("#try-plan")).to_have_attribute("href", f"./codex/index.html#sample={offered}")
        get("#try-plan").press("Enter")
        expect(get("#example-note")).to_be_visible()
        expect(get("#week-offer")).to_have_value(str(offered))
        fits_viewport(page)
        get("#lock-plan").press("Enter")
        if offered:
            expect(get("#issue-panel")).to_be_visible()
        else:
            expect(get("#lock-error")).not_to_be_empty()
            expect(get("#issue-panel")).to_be_hidden()
    # The old token planner remains a separate advanced option.
    for keep, count, cost in [(1250,1,1000), (0,2,3000), (4000,0,0)]:
        page.goto(home)
        page.goto(urljoin(home, "plan/index.html#sample=" + str(keep)))
        expect(get("#demo")).to_be_visible()
        expect(get("#total")).to_have_value("4000")
        expect(get("#reserve")).to_have_value(str(keep))
        expect(get("#rows > li")).to_have_count(5)
        expect(get("#chosen > li")).to_have_count(count)
        expect(get("#cost")).to_have_text(f"{cost:,}")
        expect(get("#left")).to_have_text(f"{4000 - keep - cost:,}")
        fits_viewport(page)
        get("#clear").press("Enter")
        expect(get("#total")).to_have_value("")
        expect(get("#rows > li")).to_have_count(0)
    for bad in ("0000", "1251", "4250", "0&repo=example/demo"):
        page.goto(home)  # force a fresh document, not a same-page fragment change
        page.goto(urljoin(home, "plan/index.html#sample=" + bad))
        expect(get("#total")).to_be_visible()
        expect(get("#total")).to_have_value("")
        expect(get("#demo")).to_be_hidden()


def invitation(page):
    expect(page.locator("#repo")).to_have_value("example/demo")
    fits_viewport(page)
    snippet = page.locator("#code").input_value()
    assert REPO in snippet
    with page.expect_download() as download:
        page.locator("#kit").press("Enter")
    with ZipFile(download.value.path()) as archive:
        assert archive.testzip() is None and len(archive.namelist()) == 5
        folder = "openpool-invite/"
        guide = archive.read(folder + "snippets.txt").decode()
        assert snippet in guide and "127.0.0.1" not in guide and "file:" not in guide
        for tone in ("light", "dark"):
            svg = ElementTree.fromstring(archive.read(folder + tone + ".svg"))
            png = archive.read(folder + tone + "@3x.png")
            assert "example/demo" in svg.attrib["aria-label"]
            assert png.startswith(b"\x89PNG\r\n\x1a\n")
            dimensions = tuple(3 * int(svg.attrib[k]) for k in ("width", "height"))
            assert struct.unpack(">II", png[16:24]) == dimensions
    page.locator("#repo").fill("invalid/path/extra")
    expect(page.locator("#kit")).to_be_disabled()
    expect(page.locator("#code")).to_have_value("")


def journey(page, home, pending):
    get = page.locator
    page.goto(home)
    page.get_by_text("Advanced planning tools", exact=True).press("Enter")
    get("main a[href$='/try/index.html']").press("Enter")
    expect(get("#answer")).not_to_be_empty()
    fits_viewport(page)
    get("a[href$='/setup/index.html']").press("Enter")
    expect(get("#offline-steps")).to_be_visible()
    get("#impact > summary").press("Enter")
    get("#impact-try").press("Enter")
    expect(get("#impact-change")).to_contain_text("#41, #42")
    get("#impact-narrow").press("Enter")
    expect(get("#impact-change")).to_contain_text("#43")
    fits_viewport(page)
    with page.expect_download() as download:
        get("#save-zip").press("Enter")
    with ZipFile(download.value.path()) as archive:
        assert archive.namelist() == [".github/openpool.json"]
        assert json.loads(archive.read(".github/openpool.json")) == {"openpool": 1, "labels": ["agent candidate"]}

    page.goto(urljoin(home, "setup/index.html#example/demo"))
    expect(get("#check-project")).to_have_attribute("href", "../check/index.html#example/demo")
    expect(get("#headline")).to_have_text("Set up a repository")
    get('input[name="setup"][value="project"]').press("ArrowRight")
    expect(get("#profile")).to_be_checked()
    expect(get("#check-project")).to_have_attribute("href", "../check/index.html")
    get(".brand").press("Enter")
    get("main a[href$='/find/index.html']").press("Enter")
    page.wait_for_load_state()
    get("#query").fill("Example/deMO")
    fits_viewport(page)
    get("#query").press("Enter")
    expect(get("#url")).to_have_value(REPO)
    expect(get("#result")).to_be_hidden()
    get("#submit").evaluate("button => button.click()")  # untrusted activation must do nothing
    expect(get("#submit")).to_have_text("Check file")
    for attempt in range(2):
        pending.extend(public_check())
        get("#url").press("Enter")
        expect(get("#result")).to_have_attribute("data-state", "active")
        expect(get("#verdict")).to_be_visible()
        expect(get("#labels li")).to_have_text(["agent candidate"])
        fits_viewport(page)
        assert not pending
        if not attempt:
            get("#url").fill(REPO + "-changed")
            expect(get("#result")).to_be_hidden()
            expect(get("#verdict")).to_be_empty()
            expect(get("#stamp")).to_be_empty()
            expect(get("#actions a")).to_have_count(0)
            get("#url").fill(REPO)
    page.get_by_role("link", name="Preview cards").press("Enter")
    invitation(page)


def badge(page, base, pending):
    get = page.locator
    page.goto(base + "cards/invite/index.html#example/demo")
    expect(get("#url")).to_have_value(REPO)
    expect(get("#offer")).to_be_hidden()
    pending.extend(public_check())
    get("#url").press("Enter")
    expect(get("#offer")).to_be_visible()
    assert not pending
    fits_viewport(page)
    get("#copy").press("Enter")
    expect(get("#feedback")).to_contain_text("copied")
    assert page.evaluate("window.copied") == f"[Explore example/demo on GitHub]({REPO})"
    for tone in ("light", "dark"):
        get(f'input[value="{tone}"]').press("Space")
        with page.expect_download() as download:
            get("#save").press("Enter")
        assert download.value.path().read_bytes() == (ROOT / f"website/cards/invite/{tone}.svg").read_bytes()
    get("#url").fill("example/other")
    expect(get("#offer")).to_be_hidden()
    expect(get("#save")).to_be_disabled()


def decision(page, base):
    get = page.locator
    page.goto(base + "plan/index.html#sample=250")
    get("#ask").press("Enter")
    get("#agent").press("Enter")
    get("#priority").select_option("impact")
    get("#prepare").press("Enter")
    expect(get("#exchange")).to_be_visible()
    packet = json.loads(get("#request").input_value())
    assert set(packet) == {"v", "offer", "instruction", "options"} and packet["v"] == 1
    assert all(set(row) == {"id", "cost", "impact"} for row in packet["options"])
    assert "example/" not in json.dumps(packet)
    best = max(packet["options"], key=lambda row: row["impact"])
    answer = dict(v=1, offer=packet["offer"], id=best["id"])
    get("#reply").fill(json.dumps(answer))
    get("#verify").press("Enter")
    expect(get("#issue")).to_have_text("example/core#6")
    fits_viewport(page)
    get("#again").press("Enter")
    get("#prepare").press("Enter")
    get("#reply").fill(json.dumps(answer))
    get("#verify").press("Enter")
    expect(get("#warning")).to_contain_text("rejected")
    get("#dismiss").press("Enter")


def personal_tools(page, base):
    """Exercise the real folder picker and real export format without a project checkout."""
    get = page.locator
    page.goto(base + "index.html")
    get('main a[href$="/local/index.html"]').first.press("Enter")
    expect(get("#pick")).to_be_enabled()
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        (root / "docs").mkdir()
        (root / "docs" / "guide.md").write_bytes(b"# Guide")
        (root / "docs" / "extra.md").write_bytes(b"# Extra")
        (root / "other").write_bytes(b"not shared")
        source = b"# Notes\r\n\r\n[First](docs/Guide.md)\r\n[More](docs/extra)"
        (root / "README.md").write_bytes(source)
        get("#folder").set_input_files(root)
        expect(get("#review")).to_be_visible()
        expect(get("#patch")).to_be_disabled()
        get("#approve").check()
        with page.expect_download() as saved:
            get("#copy").press("Enter")
        assert saved.value.suggested_filename == "README.fixed.md"
        assert saved.value.path().read_bytes() == source.replace(b"Guide", b"guide").replace(b"extra)", b"extra.md)")
        assert (root / "README.md").read_bytes() == source
        fits_viewport(page)
        get("#clear").click()
        expect(get("#result")).to_be_hidden()
        assert not get("#patch-text").text_content()
    page.goto(base + "run/index.html#example")
    with page.expect_download() as review:
        get("#patch").press("Enter")
    expect(get("#activity-title")).to_be_focused()
    get("#activity-title").press("Tab")
    expect(get("#download")).to_be_focused()
    with page.expect_download() as record:
        get("#download").press("Enter")
    data = record.value.path().read_bytes()
    assert json.loads(data)["sample"] is True
    page.goto(base + "history/index.html")
    fixture = dict(name="openpool-example.json", mimeType="application/json", buffer=data)
    get("#files").set_input_files([fixture, fixture])
    expect(get("#results")).to_be_visible()
    expect(get("#tried")).to_have_text("0")
    expect(get("#turns")).to_have_text("0")
    fits_viewport(page)
    get("#clear").click()
    expect(get("#results")).to_be_hidden()
    assert not get("#projects").text_content()


def walk(browser, base, width):
    problems, pending = [], deque()

    def intercept(route):
        req = route.request
        if req.method == "GET" and req.url == base + "openpool.svg":
            return route.continue_()
        if req.method == "GET" and req.url.startswith(base) and req.resource_type in {
                "document", "script", "stylesheet", "image", "font"}:
            return route.continue_()
        if pending and req.method == "GET" and req.url == API + pending[0][0] and not (
                {"authorization", "cookie", "referer"} & req.all_headers().keys()):
            return route.fulfill(json=pending.popleft()[1], headers={
                "Access-Control-Allow-Origin": "*",
                "Access-Control-Expose-Headers": "X-RateLimit-Remaining, X-RateLimit-Reset",
                "X-RateLimit-Remaining": "50", "X-RateLimit-Reset": str(int(time.time()) + 3600),
            })
        problems.append(f"Unexpected {req.method} {req.url}")
        route.abort()

    context = browser.new_context(viewport={"width": width, "height": 800}, is_mobile=width < 600,
                                  has_touch=width < 600, service_workers="block")
    context.add_init_script("""Object.defineProperty(navigator, 'clipboard', {value: {
        writeText: async text => { window.copied = text; }
    }});""")
    context.route("**/*", intercept)
    context.route_web_socket("**/*", lambda ws: (problems.append("Unexpected WebSocket"), ws.close()))
    context.on("response", lambda r: problems.append(r.url) if r.status >= 400 else None)
    page = context.new_page()
    page.on("pageerror", lambda e: problems.append(str(e)))
    page.on("console", lambda msg: problems.append(msg.text) if msg.type == "error" else None)
    page.set_default_timeout(5000)
    try:
        personal_tools(page, base)
        reserve(page, base + "index.html")
        journey(page, base + "index.html", pending)
        badge(page, base, pending)
        decision(page, base)
        assert not page.evaluate("localStorage.length + sessionStorage.length")
    finally:
        context.close()
        assert not problems, problems


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as playwright:
        site = Path(tmp).resolve() / "docs with spaces" / "pool"
        site.parent.mkdir()
        subprocess.run([sys.executable, "-IB", ROOT / "tools/build_site.py", site], check=True)
        with ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=tmp)) as server:
            local = f"http://127.0.0.1:{server.server_port}"
            # Even an unhandled external URL hits a loopback server that cannot proxy.
            browser = playwright.chromium.launch(channel="chrome", args=[
                "--proxy-server=" + local, "--proxy-bypass-list=127.0.0.1",
                "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"])
            Thread(target=server.serve_forever, daemon=True).start()
            try:
                for base in (site.as_uri() + "/", local + "/docs%20with%20spaces/pool/"):
                    for width in (390, 1280):
                        walk(browser, base, width)
            finally:
                server.shutdown()
                browser.close()
        print("Passed the thirteen-page site from disk and HTTP, on mobile and desktop. GitHub reads were simulated.")

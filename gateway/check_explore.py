"""Exercise owner search, card downloads and expiry on a temporary local directory."""
from datetime import datetime, timezone
from pathlib import Path
import tempfile
import time
from unittest.mock import patch
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

from test_owner import Portfolio, PublicREST, studio
from test_server import listen


def exercise(page, base, app, upstream):
    def find(name):
        return page.locator("#" + name)

    page.add_init_script("""
        Object.defineProperty(navigator, "clipboard", {value: {
            writeText: async text => { window.copied = text; }
        }});
    """)
    slug = "example/project8"
    path = "/v1/repos/" + slug
    page.clock.install(time=datetime.fromtimestamp(upstream.now, timezone.utc))
    page.goto(base)
    find("owner-toggle").click()
    find("owner-name").fill("example")
    assert not upstream.calls
    find("owner-find").click()
    results = find("owner-results").locator("button")
    expect(results).to_have_text(["example/project2", slug])
    reads = len(upstream.calls)
    assert 0 < reads <= 25
    results.last.focus()
    page.keyboard.press("Enter")
    expect(find("direct-name")).to_have_value(slug)
    expect(find("direct-check")).to_be_focused()
    assert app.registry.request("GET", path)[0] == 404 and len(upstream.calls) == reads
    page.keyboard.press("Enter")
    expect(find("download")).to_be_enabled()
    assert app.registry.request("GET", path)[0] == 200 and len(upstream.calls) > reads
    reads = len(upstream.calls)
    target = "https://github.com/" + slug
    expect(find("code")).to_contain_text(target)
    with page.expect_download() as event:
        find("kit").click()
    with ZipFile(event.value.path()) as kit:
        assert kit.testzip() is None
        guide, = (kit.read(n).decode() for n in kit.namelist() if n.endswith(".md"))
        assert guide.count(target) == 2 and "127.0.0.1" not in guide
    find("zoom").click()
    expect(find("large")).to_be_visible()
    upstream.now += 3601
    page.clock.fast_forward(3601000)
    assert app.registry.request("GET", path)[0] == 404
    expect(find("large")).to_be_hidden()
    for name in ("copy", "share", "download"):
        expect(find(name)).to_be_disabled()
    expect(find("code")).not_to_contain_text(target)
    expect(find("frame").locator("img")).to_have_count(0)
    expect(find("review-project")).to_be_hidden()
    expect(find("recheck")).to_be_focused()
    page.set_viewport_size({"width": 320, "height": 740})
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.keyboard.press("Enter")
    expect(find("direct-name")).to_have_value(slug)
    expect(find("direct-check")).to_be_focused()
    assert len(upstream.calls) == reads
    page.keyboard.press("Enter")
    expect(find("download")).to_be_enabled()
    assert app.registry.request("GET", path)[0] == 200 and len(upstream.calls) > reads

    # A missing file opens an editor, never a GitHub write or another check.
    project = "example/project1"
    find("query").fill(project)
    find("check").click()
    find("new-project").click()
    reads = len(upstream.calls)
    expect(find("project-root")).to_have_attribute("href", "https://github.com/" + project)
    find("copy-path").click()
    assert page.evaluate("window.copied") == ".github/openpool.json"
    find("copy-project").click()
    assert page.evaluate("JSON.parse(window.copied)") == {"openpool": 1}
    expect(find("jump")).to_have_text("Back to Check")
    find("jump").click()
    expect(find("check")).to_be_focused()
    expect(find("query")).to_have_value(project)
    assert len(upstream.calls) == reads
    find("query").fill(slug)
    expect(find("new-project")).to_be_hidden()
    assert find("project-root").get_attribute("href") is None
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")


def main():
    upstream = Portfolio(40, (2, 8, 9, 31))
    upstream.now = int(time.time())
    errors = []

    def read(path, timeout, headers):
        assert not headers
        return upstream(path, timeout)

    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as driver, \
            patch.object(PublicREST, "_get", staticmethod(read)):
        app = studio(Path(tmp))
        app.registry.directory.clock = lambda: upstream.now
        with listen(app) as port:
            base = f"http://127.0.0.1:{port}"
            # Preserve native same-origin headers on the POSTs. The only GitHub
            # transport is replaced above and the browser cannot resolve remote hosts.
            browser = driver.chromium.launch(channel="chrome", headless=True, args=[
                "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"])
            try:
                page = browser.new_page(service_workers="block")
                page.set_default_timeout(7000)
                page.on("pageerror", lambda err: errors.append(str(err)))
                page.on("request", lambda r: None if r.url.startswith((base + "/", "blob:", "data:"))
                        else errors.append("unexpected request"))
                exercise(page, base, app, upstream)
                assert not errors, errors
            finally:
                browser.close()
    print("Passed owner lookup, separate check, linked README, expiry, explicit renewal and project setup.")


if __name__ == "__main__":
    main()

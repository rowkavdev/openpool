"""Exercise Work against a temporary loopback studio with fictional data only."""
import json
import re
import sys
import tempfile
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

import server
from test_server import listen

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "engine"))
from agentkit import workbench
from registry import fixture


def exercise(page, origin, posts):
    def field(name):
        return page.locator("#" + name)

    def request():
        field("preview").click()
        field("askChat").click()
        expect(field("copyRequest")).to_be_focused()
        page.keyboard.press("Enter")
        expect(field("chatReply")).to_be_focused()
        raw = page.evaluate("window.copied")
        assert raw == field("requestText").input_value()
        data = json.loads(raw)
        assert set(data) == {"v", "offer", "instruction", "options"}
        assert data["v"] == 1 and re.fullmatch("[0-9a-f]{32}", data["offer"])
        assert len(data["options"]) == 5
        assert all(set(row) == {"id", "scope", "effort"} for row in data["options"])
        return data

    def submit(raw):
        field("chatReply").fill(raw)
        field("reviewChat").click()

    page.goto(origin + "/work.html")
    field("addProject").click()
    field("sampleProject").click()
    expect(field("slug")).to_have_value("example/tools")
    field("addProject").click()
    field("queueLabel").click()
    field("picker").select_option("agent")
    first = request()
    chosen = "example/core#5"
    assert chosen in [row["id"] for row in first["options"]]
    answer = json.dumps(dict(v=1, offer=first["offer"], id=chosen))
    page.evaluate("hide(true); hide(false)")
    submit(answer)
    result = field("result")
    expect(result).to_contain_text("Chat suggestion · " + chosen)
    assert len(posts) == 2 and posts[1] == dict(posts[0], mode="manual", choice=chosen)
    assert first["offer"] not in json.dumps(posts)
    cost = next(r["cost"] for r in posts[0]["projects"][0]["reviewed"] if r["number"] == 5)
    expect(result).to_contain_text(f"{cost:,} estimated tokens")
    expect(result).to_contain_text(f"{4000 - cost:,} tokens left")
    expect(field("downloads")).to_be_hidden()

    # A valid past reply and a duplicate key both consume the new ticket locally.
    for replay in (True, False):
        current = request()
        assert current["offer"] != first["offer"] and current["options"] == first["options"]
        before = len(posts)
        duplicate = '{"v":1,' + answer.replace(first["offer"], current["offer"])[1:]
        submit(answer if replay else duplicate)
        expect(result).to_contain_text("rejected")
        assert len(posts) == before
        expect(field("askChat")).to_be_hidden()

    # Start a separate ordinary policy export, then load it as unconfirmed ratings.
    field("preview").click()
    with page.expect_download() as event:
        field("download").click()
    policy = event.value.path()
    assert len(json.loads(policy.read_bytes())["issues"]) == 5
    page.reload()
    field("openPrevious").click()
    with page.expect_file_chooser() as event:
        field("choosePrevious").click()
    event.value.set_files({"name": "policy.json", "mimeType": "application/json",
                           "buffer": policy.read_bytes()})
    expect(field("previousInfo")).to_be_visible()
    field("previousCheck").click()
    expect(page.locator("[data-revisit]")).to_have_count(5)
    expect(field("previousAdd")).to_be_disabled()
    page.locator(f'[data-revisit="{chosen}"]').click()
    expect(field("ownership")).not_to_be_checked()
    expect(field("consent")).not_to_be_checked()
    field("ownership").check()
    field("consent").check()
    page.locator("#reviewForm [type=submit]").click()
    expect(field("previousAdd")).to_be_disabled()
    expect(field("omitText")).to_have_text("Leave out 4 unconfirmed issues.")
    field("omit").check()
    field("previousAdd").click()
    expect(field("remaining")).to_have_value("")
    expect(field("preview")).to_be_disabled()
    field("remaining").fill("4000")
    field("preview").click()
    expect(result.locator("li")).to_have_count(1)
    expect(result).to_contain_text(chosen)
    assert len(posts[-1]["projects"]) == len(posts[-1]["projects"][0]["reviewed"]) == 1
    assert not page.evaluate("localStorage.length + sessionStorage.length")


def main():
    if not __debug__:
        raise SystemExit("Run without -O so Python assertions are active.")
    posts, errors = [], []

    def preview(directory, body):
        posts.append(json.loads(body))
        return workbench.preview(directory, body)

    with tempfile.TemporaryDirectory() as folder, sync_playwright() as playwright:
        app = fixture.make_app(Path(folder) / "fixture.sqlite")
        gateway = server.Gateway(app, ROOT / "site", None, preview=preview)
        with listen(gateway) as port:
            origin = f"http://127.0.0.1:{port}"
            browser = playwright.chromium.launch(channel="chrome", headless=True)
            context = browser.new_context(service_workers="block")

            def intercept(route):
                if route.request.url.startswith(origin + "/"):
                    route.continue_()
                else:
                    errors.append("unexpected request")
                    route.abort()

            context.route("**/*", intercept)
            # Keep the system clipboard untouched and simulate a background tab.
            context.add_init_script("""
                Object.defineProperty(navigator, "clipboard", {value: {
                    writeText: async text => { window.copied = text; }
                }});
                window.hide = hidden => {
                    Object.defineProperty(document, "hidden", {value:hidden, configurable:true});
                    document.dispatchEvent(new Event("visibilitychange"));
                };
            """)
            page = context.new_page()
            page.set_default_timeout(6000)
            page.on("pageerror", lambda exc: errors.append(str(exc)))
            exercise(page, origin, posts)
            assert not errors, errors
            context.close()
            browser.close()
    print("Passed chat handoff, replay, duplicate keys and selective review import.")


if __name__ == "__main__":
    main()

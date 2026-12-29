"""Check the public issue preview with synthetic data, in a local browser only."""
import json
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def check(page):
    errors, external = [], []
    page.set_default_timeout(3000)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda req: external.append(req.url) if req.url.startswith(("http:", "https:")) else None)
    page.goto((Path(__file__).resolve().parents[1] / "site/index.html").as_uri())

    def el(name):
        return page.locator("#" + name)

    def paste(rows):
        data = rows if isinstance(rows, str) else json.dumps(rows)
        el("impact-paste").evaluate("""(field, data) => {
            const clipboardData = new DataTransfer();
            clipboardData.setData("text/plain", data);
            field.dispatchEvent(new ClipboardEvent("paste", {clipboardData, cancelable:true}));
        }""", data)
        assert el("impact-paste").input_value() == ""

    def issue(n, *names, **kwargs):
        return dict(number=n, labels=[{"name": name} for name in names], state="open",
                    assignees=[], locked=False, repository_url="https://api.github.com/repos/Example/Tool",
                    body="<img src='https://invalid.test/' onerror='alert(1)'>", title="NO_PUBLIC_TEXT", **kwargs)

    def upload(data):
        el("impact-file").set_input_files({"name": "issues.json", "mimeType": "application/json", "buffer": data})
        assert el("impact-file").input_value() == ""

    status, change = el("impact-status"), el("impact-change")
    el("impact").locator("summary").first.click()
    el("impact-try").click()
    expect(status).to_contain_text("Fictional sample · 6 rows · 2 eligible")
    expect(change).to_have_text("Still included #41, #42")
    el("impact-narrow").click()
    assert json.loads(el("minimum").inner_text()) == {"openpool": 1, "labels": ["agent candidate"]}
    expect(change).to_have_text("Newly included #43 Removed #41, #42")
    assert not change.locator("a").count()
    el("impact-narrow").click()
    assert json.loads(el("minimum").inner_text()) == {"openpool": 1}
    el("impact-import").locator("summary").click()
    project = el("impact-project")
    for bad in ("../path", "https://bad.test/other/tool", "https://github.com/org/repo?key=value", "org/..", "org--name/repo", "org/repo.git"):
        project.fill(bad)
        assert el("impact-link").get_attribute("href") is None
    project.fill("example/tool")
    assert el("impact-link").get_attribute("href") == "https://api.github.com/repos/example/tool/issues?state=open&per_page=100"
    rows = [issue(7, "GOOD FIRST ISSUE", "help wanted"), issue(8, "help wanted", pull_request={}),
            issue(9, "help wanted") | {"locked": True}, issue(10, "help wanted") | {"assignees": [{}]},
            issue(11, "docs"), issue(12, "GOOD FIRſT ISSUE"), issue(13, "agent candidate")]
    paste(rows)
    expect(status).to_contain_text("Example/Tool · 7 rows · 2 eligible")
    expect(change).to_have_text("Still included #7, #12")
    assert change.locator("a").first.get_attribute("href") == "https://github.com/Example/Tool/issues/7"
    assert "NO_PUBLIC_TEXT" not in page.content()
    el("label-input").fill("docs")
    expect(el("impact-report")).to_be_hidden()
    expect(el("save-config")).to_be_disabled()
    el("label-add").click()
    expect(change).to_have_text("Newly included #11 Still included #7, #12")
    with page.expect_download() as download:
        el("save-config").click()
    assert json.loads(download.value.path().read_bytes()) == {"openpool": 1, "labels": ["good first issue", "help wanted", "docs"]}
    for bad in ("bad", None, {}, [rows[0]] * 2, [issue(2**53)], [issue(1) | {"labels": [None]}],
                [issue(1) | {"repository_url": "https://api.github.com/repos/other/tool"}],
                [issue(1) | {"state": "closed"}], [issue(1) | {"assignees": None}], [issue(1) | {"locked": 0}],
                [issue(1) | {"repository_url": ["https://api.github.com/repos/example/tool"]}],
                json.dumps([issue(1)]).replace('"locked":', r'"l\u006fcked": true, "locked":'),
                json.dumps([issue(1, "docs")]).replace('"name":', '"name": "ignored", "name":'),
                [issue(i + 1) for i in range(101)]):
        paste(bad)
        expect(status).to_contain_text("Use one unmodified")
        expect(el("impact-report")).to_be_hidden()
        assert not change.inner_text()
    paste([])
    expect(status).to_contain_text("Empty page")
    upload(b"\xff")
    expect(status).to_contain_text("Use one unmodified")
    upload(b" " * 4194305)
    expect(status).to_contain_text("Use one unmodified")
    upload(json.dumps(rows).encode())
    expect(status).to_contain_text("3 eligible")
    page.evaluate("""() => {
        const read = File.prototype.arrayBuffer;
        File.prototype.arrayBuffer = function () {
            File.prototype.arrayBuffer=read;
            return new Promise(resolve => window.finishRead=() => resolve(read.call(this)));
        };
    }""")
    upload(json.dumps(rows).encode())
    el("impact-clear").click()
    page.evaluate("() => window.finishRead()")
    expect(el("impact-report")).to_be_hidden()
    expect(status).to_be_empty()
    page.evaluate("""() => {
        const read = File.prototype.arrayBuffer;
        File.prototype.arrayBuffer = function () {
            File.prototype.arrayBuffer=read;
            return new Promise((resolve, reject) => window.failRead=() => reject(Error()));
        };
    }""")
    upload(json.dumps(rows).encode())
    paste([issue(15, "docs", assignee={"login": "example"}) | {"body": 'A quote " and a colon: {}'}])
    expect(status).to_contain_text("0 eligible")
    page.evaluate("() => window.failRead()")
    expect(status).to_contain_text("0 eligible")
    el("example-config").click()
    el("apply-config").click()
    paste(rows)
    expect(status).to_contain_text("Listing disabled · 0 in original")
    el("listing-enabled").check()
    expect(change).to_have_text("Newly included #11")
    el("return-config").click()
    el("apply-config").click()
    expect(status).to_be_empty()
    el("open-config").click()
    el("config-paste").fill('{"openpool":1,"labels":["docs"]}')
    el("apply-config").click()
    paste(rows)
    el("label-reset").click()
    expect(change).to_have_text("Newly included #7, #12 Removed #11")
    el("listing-enabled").uncheck()
    expect(change).to_have_text("Removed #11")
    el("listing-enabled").check()
    project.fill("")
    paste([issue(i + 1, "HELP WANTED") for i in range(100)])
    expect(status).to_contain_text("100 eligible")
    expect(change).to_contain_text("#100")
    for width in (320, 375, 768, 1080, 1440):
        page.set_viewport_size({"width": width, "height": 840})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
    assert not external and not errors, (external, errors)


if __name__ == "__main__":
    with sync_playwright() as playwright:
        chrome = playwright.chromium.launch(channel="chrome", args=["--disable-background-networking"])
        try:
            check(chrome.new_page(offline=True))
            print("Passed the issue preview checks offline.")
        finally:
            chrome.close()

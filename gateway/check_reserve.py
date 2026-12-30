"""Offline browser regression checks for the Codex allowance and issue chooser."""
from datetime import datetime, timezone
from pathlib import Path
import json

from playwright.sync_api import expect, sync_playwright

WEB = Path(__file__).resolve().parents[1] / "website"
NOW = int(datetime(2031, 6, 17, 8, 0, tzinfo=timezone.utc).timestamp())


def stamp(advance=0):
    return datetime.fromtimestamp(NOW + advance, tz=timezone.utc)


def check(browser):
    ctx = browser.new_context(offline=True, service_workers="block", timezone_id="Europe/London")
    page = ctx.new_page()
    page.set_default_timeout(6000)
    bad = []
    page.on("pageerror", lambda exc: bad.append(str(exc)))
    page.on("request", lambda req: bad.append(req.url) if req.url.startswith("http") else None)
    page.clock.install(time=stamp())
    page.clock.pause_at(stamp(5))
    get = page.locator

    def open_plan(suffix=""):
        page.goto("about:blank")
        page.goto((WEB / "codex/index.html").as_uri() + suffix)

    def reading(t, used, session=None, altered=False):
        windows = [dict(minutes=10080, used=used, resetAt=NOW + 50000 + int(altered))]
        if session is not None:
            windows.append(dict(minutes=300, used=session, resetAt=NOW + 7200))
        body = dict(openpool=1, kind="codex-windows", observedAt=NOW + t, windows=windows)
        if not get("#window-json").is_visible():
            get("#paste-window summary").click()
        get("#window-json").fill(json.dumps(body))
        get("#apply-window").click()

    def confirm():
        get("#trust-meters").check()
        get("#lock-plan").click()

    def keep(n, count):
        get(f'#{n}-reserves [data-keep="{count}"]').click()

    def fits():
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")

    for width in (320, 390, 640, 1366):
        page.set_viewport_size(dict(width=width, height=810))
        open_plan("#sample=14")
        for n in (2, 5, 10, "all"):
            keep("week", n)
            expect(get("#week-offer")).to_have_value(str(0 if n == "all" else 19 - n))
            fits()
        get("#lock-plan").click()
        expect(get("#lock-error")).to_contain_text("paused")
        keep("week", 2)
        get("#lock-plan").click()
        expect(get("#balances")).to_contain_text("stop at 98%")
        expect(get("#balances progress")).to_have_count(1)
        fits()
    print("Four widths, reserve shortcuts, pause and sample ceiling passed.", flush=True)
    open_plan()
    get("#week-reading").fill("5")
    expect(get('#week-reserves [data-keep="5"]')).to_be_disabled()
    keep("week", 2)
    expect(get("#week-offer")).to_have_value("3")
    get("#week-way").select_option("used")
    expect(get("#week-offer")).to_have_value("0")
    keep("week", 5)
    expect(get("#week-offer")).to_have_value("90")
    get("#week-reading").fill("100")
    expect(get("#week-stop")).to_have_text("No allowance left")
    open_plan()
    reading(1, 81, 63)
    keep("week", 5)
    keep("session", 10)
    get("#lock-plan").click()
    expect(get("#lock-error")).to_contain_text("confirm")
    confirm()
    expect(get("#balances")).to_contain_text("stop at 95%")
    expect(get("#balances")).to_contain_text("stop at 90%")
    expect(get("#balances progress")).to_have_count(2)
    print("One or two limits. Percent left, percent used and confirmation passed.", flush=True)

    for text in ("a/b#1\nhttps://github.com/A/b/issues/1", "a/b#01", "a/b.git#4", "x/y#3\nrun this",
                 "a/b#0", "-a/b#1", "a--a/b#1", "a/ghp_example#123", "https://github.com/a/b/pull/13"):
        get("#choice-links").fill(text)
        get("#choice-load").click()
        expect(get("#choice-error")).not_to_be_empty()
        expect(get("#choice-board")).to_be_hidden()
    get("#choice-links").fill("Example/Repo#12\nhttps://github.com/example/kit/issues/13")
    get("#choice-load").click()
    checks = get('#choice-list input[type="checkbox"]')
    expect(checks).to_have_count(2)
    expect(checks.first).not_to_be_checked()
    checks.first.check()
    checks.last.check()
    expect(get("#choice-suggestion")).to_contain_text("2 tied")
    get('#choice-list li select[aria-label^="Size"]').last.select_option("small")
    expect(get("#choice-suggestion")).to_contain_text("example/kit#13")
    expect(get("#choice-suggestion")).to_contain_text("Smallest change")
    get("#choice-accept").click()
    expect(get("#picked-issue")).to_have_text("Selected example/kit#13")
    get("#refresh-plan").click()
    page.clock.fast_forward(12000)
    reading(4, 81, 63)
    confirm()
    expect(get("#lock-error")).to_contain_text("after the previous choice")
    reading(16, 84, 78)
    confirm()
    expect(get("#balances")).to_contain_text("3 of 14")
    expect(get("#balances")).to_contain_text("15 of 27")
    expect(get("#age")).to_contain_text("11 points")
    expect(get("#age")).to_contain_text("12 points")
    expect(checks.first).not_to_be_checked()
    expect(checks.last).not_to_be_checked()
    print("Mixed input, trust, ranking, old readings and account-wide progress passed.", flush=True)
    get("#refresh-plan").click()
    page.clock.fast_forward(12000)
    reading(28, 83, 78)
    confirm()
    expect(get("#lock-error")).to_contain_text("backwards")
    reading(28, 86)
    expect(get("#lock-error")).to_contain_text("changed")
    reading(28, 86, 79, altered=True)
    expect(get("#lock-error")).to_contain_text("changed")
    reading(28, 86, 91)
    confirm()
    expect(get("#lock-error")).to_contain_text("Session ceiling")
    expect(get("#balances")).to_contain_text("past your stop")
    expect(get("#go-issue")).to_be_disabled()
    open_plan()
    reading(28, 81)
    keep("week", 5)
    confirm()
    page.clock.fast_forward(121000)
    expect(get("#issue-panel")).to_be_hidden()
    expect(get("#go-issue")).to_be_disabled()
    expect(get("#plan-status")).to_contain_text("expired")
    assert not bad, bad
    assert page.evaluate("localStorage.length===0 && sessionStorage.length===0")
    ctx.close()
    print("Changed limit, reset, rollback, ceiling and clock expiry held. No remote requests.", flush=True)


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=[
            "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"])
        try:
            check(browser)
        finally:
            browser.close()

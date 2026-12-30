"""Isolated portable builder tests. Use --browser for the optional offline Chrome smoke test."""
from contextlib import contextmanager, redirect_stderr
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_portable as portable
import build_site


def unpack(data):
    text = data.decode("utf-8")
    prefix = "const {pages, assets, icon} = "
    return json.JSONDecoder().raw_decode(text, text.index(prefix) + len(prefix))[0]


@contextmanager
def changed(path, replacement):
    old = path.read_bytes() if path.exists() else None
    path.write_bytes(replacement)
    try:
        yield
    finally:
        if old is None:
            path.unlink()
        else:
            path.write_bytes(old)


def fixture(root, name, helpers):
    """Only touch our disposable export. Exercise the optional contracts independently."""
    folder = root / name
    folder.mkdir()
    scripts = "\n".join(f'<script defer src="{src}"></script>' for src in [*helpers, name + ".js"])
    title = "Local test" if name == "local" else "History test"
    page = f"""<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; script-src 'self'; style-src 'self'; connect-src 'none'">
<title>{title}</title>
<link rel="stylesheet" href="{name}.css">
{scripts}
</head><body><a href="../index.html">Home</a>
<a id="review" href="../run/index.html#example">Review</a>
<output id="ready"></output></body></html>"""
    (folder / "index.html").write_text(page, encoding="utf-8")
    (folder / (name + ".css")).write_text("output {display: block}", encoding="utf-8")
    if name == "local":
        value = ('PoolDiff.create(PoolRepair.propose("[Guide](Docs.md)\\n", '
                 '["README.md", "docs.md"])).includes("+[Guide](docs.md)") && "local"')
    elif helpers:
        (folder / "history-data.js").write_text('window.fixtureData = "history";', encoding="utf-8")
        value = "window.fixtureData"
    else:
        value = '"history"'
    (folder / (name + ".js")).write_text(
        f'document.getElementById("ready").textContent = {value};', encoding="utf-8")


def add_fixtures(root, data=True):
    for key in ("local", "history"):
        folder = root / key
        if folder.exists():
            # Keep the real export untouched. Replace only the disposable copies.
            folder.rename(root.parent / (root.name + " original " + key))
    fixture(root, "local", ["../run/repair.js", "../run/diff.js"])
    fixture(root, "history", ["history-data.js"] if data else [])
    for source, target in [("run", "local"), ("join", "history")]:
        page = root / source / "index.html"
        control = f'<a id="fixture-link" href="../{target}/index.html#fixture">Open {target}</a>'
        page.write_bytes(page.read_bytes().replace(b"<body>", b"<body>" + control.encode(), 1))


class PortableTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(cls.enterClassContext(TemporaryDirectory())).resolve()
        cls.site = cls.tmp / "public files"
        build_site.build(cls.site)
        cls.data = portable.render(cls.site)
        cls.pack = unpack(cls.data)
        cls.extra = cls.tmp / "test export"
        shutil.copytree(cls.site, cls.extra)
        add_fixtures(cls.extra)

    def reject(self, path, data, *, root=None):
        out = self.tmp / "should never appear.html"
        root = root or self.site
        with changed(root / path, data):
            with self.assertRaises((ValueError, OSError)):
                portable.build(root, out)
            self.assertFalse(out.exists())

    def test_reproducible_and_no_network(self):
        with patch("socket.socket", side_effect=AssertionError("Unexpected socket")), \
                patch("socket.getaddrinfo", side_effect=AssertionError("Unexpected DNS")):
            out = self.tmp / "Double click me.html"
            size, checksum = portable.build(self.site, out)
            self.assertEqual(out.read_bytes(), self.data)
            self.assertEqual(size, len(self.data))
            self.assertEqual(checksum, hashlib.sha256(self.data).hexdigest())
            self.assertIn((self.site / "LICENSE").read_text(encoding="utf-8").strip().splitlines()[2],
                          self.data.decode("utf-8"))

    def test_scripts_match_source_and_order(self):
        for key, page in self.pack["pages"].items():
            directory = self.site if key == "home" else self.site / key
            source = (directory / "index.html").read_text(encoding="utf-8")
            ordered = re.findall(r'<script\b[^>]*\bsrc="([^"]+)"', source)
            expected = [(directory / n).resolve().relative_to(self.site).as_posix() for n in ordered]
            if key == "setup":
                expected.remove("setup/shell.js")
            self.assertEqual(page["js"], expected)
        for name, text in self.pack["assets"].items():
            if name == "setup/app.js":
                self.assertNotRegex(text, r"\bfetch\s*\(|/studio/|/v1/|XMLHttpRequest")
                self.assertIn("const fileMode = true;", text)
            elif name != "note.css":
                self.assertEqual(text, (self.site / name).read_text(encoding="utf-8"), name)

    def test_two_policies_and_no_other_readers(self):
        text = self.data.decode("utf-8")
        self.assertEqual(text.count("<script>"), 1)
        self.assertEqual(text.count("</script>"), 1)
        boot = text.split("<script>")[1].split("</script>")[0]
        outer = text.split('Content-Security-Policy" content="')[1].split('"')[0]
        self.assertIn(portable.digest(boot), outer)
        pages, assets = self.pack["pages"], self.pack["assets"]
        self.assertTrue(set(portable.PAGES) <= set(pages))
        self.assertEqual({k for k, p in pages.items() if p["reader"]}, {"check", "run", "cards/invite"})
        for page in pages.values():
            policy = page["policy"]
            for p in [outer, policy]:
                self.assertIn("default-src 'none'", p)
                self.assertNotRegex(p, r"unsafe-|nonce-|'self'|\*|blob:")
            for kind, directive in [("js", "script-src"), ("css", "style-src")]:
                actual = policy.split(directive + " ")[1].split(";")[0].split()
                self.assertEqual(actual, [portable.digest(assets[name]) for name in page[kind]])
                for digest in actual:
                    self.assertIn(digest, outer)
            target = "https://api.github.com/repos/" if page["reader"] else "'none'"
            self.assertTrue(policy.endswith("connect-src " + target))

    def test_history_requires_trusted_types(self):
        history = self.pack["pages"]["history"]["policy"]
        self.assertIn("require-trusted-types-for 'script'; trusted-types 'none';", history)
        name = "history/index.html"
        content = (self.site / name).read_bytes()
        self.assertIn(b"trusted-types 'none'", content)
        self.reject(name, content.replace(b"trusted-types 'none'", b"trusted-types *"))

    def test_optional_routes(self):
        pages = unpack(portable.render(self.extra))["pages"]
        self.assertEqual(len(pages), 13)
        self.assertEqual(pages["local"]["js"], ["run/repair.js", "run/diff.js", "local/local.js"])
        self.assertEqual(pages["history"]["js"], ["history/history-data.js", "history/history.js"])
        for name in ["local", "history"]:
            self.assertFalse(pages[name]["reader"])
            self.assertIn("connect-src 'none'", pages[name]["policy"])
            self.assertEqual(pages["home"]["links"][name + "/index.html"], name)
            self.assertEqual(pages[name]["links"]["../run/index.html"], "run")

    def test_optional_directories_are_independent(self):
        for omitted, kept in [("local", "history"), ("history", "local")]:
            folder = self.extra / omitted
            outside = self.tmp / ("withheld " + omitted)
            folder.rename(outside)
            try:
                self.assertEqual(set(portable.inventory(self.extra)), set(portable.PAGES) | {kept})
                # The fixture still links to the withheld page. Don't silently drop the handoff.
                with self.assertRaises(ValueError):
                    portable.render(self.extra)
            finally:
                outside.rename(folder)

    def test_history_without_data(self):
        folder = self.tmp / "history without data"
        shutil.copytree(self.site, folder)
        add_fixtures(folder, data=False)
        self.assertEqual(unpack(portable.render(folder))["pages"]["history"]["js"], ["history/history.js"])

    def test_reject_partial_or_expanded_optional_pages(self):
        self.reject("history/extra.js", b"void 0", root=self.extra)
        for key in ("local", "history"):
            path = key + "/index.html"
            data = (self.extra / path).read_bytes()
            for bad in (data.replace(b"connect-src 'none'", b"connect-src https://api.github.com"),
                        data.replace((key + ".js").encode(), b"../run/read.js"),
                        data.replace(b"<body>", b'<body><img src="https://invalid.example/">')):
                self.reject(path, bad, root=self.extra)
        self.reject("history/index.html", (self.extra / "history/index.html").read_bytes().replace(
            b'<script defer src="history-data.js"></script>', b""), root=self.extra)

    def test_no_unexpected_files_or_incomplete_exports(self):
        self.reject("private.json", b"{}")
        self.reject("run/other.js", b"void 0")
        self.reject("LICENSE", b"MIT License")
        with TemporaryDirectory(dir=self.site):
            with self.assertRaises(ValueError):
                portable.render(self.site)
        for data in [b"", b"\x00", b"\xff", b"x" * (portable.MAX_ASSET + 1)]:
            self.reject("home.js", data)

    def test_refuse_unreviewed_html(self):
        page = (self.site / "index.html").read_bytes()
        for bad in (b'<script>alert(1)</script>', b'<button onclick="x()">x</button>',
                    b'<meta http-equiv="refresh" content="0">', b'<style>body{}</style>',
                    b'<base href="https://example.invalid/">', b'<a href="javascript:void(0)">bad</a>',
                    b'<a href="https://github.com.invalid/">bad</a>', b'<a href="//example.invalid/">bad</a>',
                    b'<a href="?page=run">bad</a>', b'<a href="../other/index.html">bad</a>'):
            with self.subTest(bad=bad):
                self.reject("index.html", page.replace(b"<body>", b"<body>" + bad))
        for bad in (b"connect-src *", b"connect-src 'none'; connect-src 'none'",
                    b"connect-src 'none'; script-src-elem 'unsafe-inline'"):
            self.reject("index.html", page.replace(b"connect-src 'none'", bad))
        self.reject("index.html", page.replace(b'home.js', b'home.js?new'))
        self.reject("home.css", b'@import "https://example.invalid/";')

    def test_setup_boundaries(self):
        code = (self.site / "setup/app.js").read_bytes()
        self.reject("setup/app.js", code.replace(b"const fileMode = true;", b"const fileMode = false;"))
        self.reject("setup/app.js", code.replace(b"function setupHint()", b"function changed()"))

    def test_script_text_cannot_end_container(self):
        code = b'const text = "</script><script>";'
        with changed(self.site / "home.js", code):
            html = portable.render(self.site)
        self.assertEqual(html.count(b"</script>"), 1)
        self.assertEqual(unpack(html)["assets"]["home.js"], code.decode())

    def test_refuse_hardlinks(self):
        link = self.tmp / "other"
        os.link(self.site / "home.css", link)
        try:
            with self.assertRaises(ValueError):
                portable.render(self.site)
        finally:
            link.unlink()

    def test_output_guards(self):
        out = self.tmp / "existing.html"
        out.write_bytes(b"preserve")
        for path in (out, self.site / "in.html", self.tmp / "out.htm", self.tmp / "absent" / "out.html"):
            with self.assertRaises((ValueError, OSError)):
                portable.build(self.site, path)
        self.assertEqual(out.read_bytes(), b"preserve")
        with redirect_stderr(io.StringIO()) as errors, self.assertRaises(SystemExit) as exit_code:
            portable.main([str(self.site), str(out)])
        self.assertEqual(exit_code.exception.code, 1)
        self.assertNotIn("Traceback", errors.getvalue())

    def test_interrupted_publish(self):
        output = self.tmp / "failed.html"
        before = set(self.tmp.iterdir())
        operation = "pathlib.Path.rename" if os.name == "nt" else "os.link"
        with patch(operation, side_effect=OSError("synthetic")), self.assertRaises(OSError):
            portable.build(self.site, output)
        self.assertEqual(set(self.tmp.iterdir()), before)

    def test_destination_created_during_render(self):
        out = self.tmp / "concurrent.html"

        def concurrent_writer(root):
            out.write_bytes(b"other writer")
            return self.data

        with patch.object(portable, "render", concurrent_writer), self.assertRaises(FileExistsError):
            portable.build(self.site, out)
        self.assertEqual(out.read_bytes(), b"other writer")

    def test_malformed_declaration_is_a_clean_cli_error(self):
        out = self.tmp / "invalid.html"
        with patch.object(portable.Inspect, "feed", side_effect=AssertionError("malformed")), \
                redirect_stderr(io.StringIO()) as errors, self.assertRaises(SystemExit) as exit_code:
            portable.main([str(self.site), str(out)])
        self.assertEqual(exit_code.exception.code, 1)
        self.assertIn("Malformed HTML", errors.getvalue())
        self.assertFalse(out.exists())


def smoke():
    """Exercise file URLs with a fresh browser context and only synthetic responses."""
    from playwright.sync_api import expect, sync_playwright

    with TemporaryDirectory() as tmp, sync_playwright() as pw:
        root = Path(tmp).resolve()
        site, out = root / "static site", root / "OpenPool test.html"
        build_site.build(site)
        portable.build(site, out)
        fixture_file = root / "Optional test.html"
        add_fixtures(site)
        portable.build(site, fixture_file)
        browser = pw.chromium.launch(channel="chrome", headless=True, args=[
            "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"])
        try:
            ctx = browser.new_context(offline=True, service_workers="block", accept_downloads=True)
            errors, requests = [], []
            api = "https://api.github.com/repos/example/demo"

            def intercept(route):
                request = route.request
                if request.url.split("?")[0].split("#")[0] in (out.as_uri(), fixture_file.as_uri()):
                    route.continue_()
                elif request.url == api and request.method == "GET":
                    requests.append(request.url)
                    route.fulfill(status=404, headers={"Access-Control-Allow-Origin": "*"}, json={})
                else:
                    errors.append("Unexpected request")
                    route.abort()

            ctx.route("**/*", intercept)
            ctx.route_web_socket("**/*", lambda ws: (errors.append("WebSocket"), ws.close()))
            page = ctx.new_page()
            page.set_default_timeout(6000)
            page.on("pageerror", lambda e: errors.append(str(e)))
            get = page.locator
            pages = unpack(out.read_bytes())["pages"]
            for key, entry in pages.items():
                page.goto(out.as_uri() + "?page=" + key)
                expect(page).to_have_title(entry["title"])
                assert get("body script").count() == len(entry["js"]), key
            page.goto(out.as_uri() + "?page=history")
            get("#example").click()
            expect(get("#title")).to_be_visible()
            expect(get(".totals")).to_contain_text("2,920")
            page.goto(out.as_uri() + "?page=local")
            page.get_by_role("button", name="Review both example fixes").click()
            expect(get("#heading")).to_be_visible()
            page.goto(out.as_uri())
            page.get_by_role("link", name="Try a fix").click()
            expect(get("#edits ins")).to_have_count(2)
            with page.expect_download() as patch_download:
                get("#patch").click()
            assert b"docs/guide.md" in patch_download.value.path().read_bytes()
            assert not requests and not errors, errors
            for source, key in (("run", "local"), ("join", "history")):
                page.goto(fixture_file.as_uri() + "?page=" + source)
                get("#fixture-link").click()
                expect(get("#ready")).to_have_text(key)
                assert page.url == fixture_file.as_uri() + "?page=" + key + "#fixture"
                expect(get("#review")).to_have_attribute("href", "?page=run#example")
                # Negative controls. Even an allowed repository URL must be
                # blocked before the browser's request handler on these pages.
                blocked = page.evaluate("""async url => {
                    const el = document.createElement('script');
                    let typeBlocked = false;
                    try {
                        el.textContent = "window.unapproved = true";
                        document.body.append(el);
                    } catch (e) {
                        if (!(e instanceof TypeError) || !window.trustedTypes) throw e;
                        typeBlocked = true;
                    }
                    if (window.trustedTypes && location.search === "?page=history" && !typeBlocked) return false;
                    let denied = false;
                    try { await fetch(url); } catch { denied = true; }
                    return denied && !window.unapproved;
                }""", api)
                assert blocked and not requests and not errors, (key, errors)
                get("#review").click()
                expect(get("#edits ins")).to_have_count(2)
            for bad in ("?page=constructor", "?page=run&next=check", "?page=../run", "?page=%72un"):
                page.goto(out.as_uri() + bad)
                expect(page).to_have_title(pages["home"]["title"])
            page.goto(out.as_uri() + "?page=find")
            get("#query").fill("Example/Demo")
            get("#query").press("Enter")
            expect(get("#url")).to_have_value("https://github.com/example/demo")
            assert page.url == out.as_uri() + "?page=check#example/demo"
            get("#submit").dispatch_event("click")
            assert not requests
            with page.expect_response(lambda r: r.url == api):
                get("#submit").click()
            assert requests == [api] and not errors, errors
            print("Passed file routes, example patch, optional pages, CSP and one mocked GitHub read.")
        finally:
            browser.close()


if __name__ == "__main__":
    if sys.argv[1:] == ["--browser"]:
        smoke()
    else:
        unittest.main()

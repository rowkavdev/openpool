"""Offline, isolated checks. Run python -B tools/test_build_site.py."""

from contextlib import redirect_stderr, redirect_stdout
from html.parser import HTMLParser
from io import StringIO
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))  # Direct execution with -I.
from build_site import ROOT, SETUP, TRY, WEB, build, main
import catalog
from registry.fixture import Origin


def fixture(root):
    # Exercise the actual two tools with a minimal stand-in for the other pages.
    for name in ["LICENSE", *("site/" + n for n in SETUP), *("examples/try/" + n for n in TRY)]:
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes((ROOT / name).read_bytes())
    for name in WEB:
        path = root / "website" / name
        path.parent.mkdir(parents=True, exist_ok=True)
        body = b""
        if name == "index.html":
            body = b'<a href="try/index.html">Try</a><a href="setup/index.html">Setup</a>'
        elif name == "find/index.html":
            body = catalog.MARKER.encode()
        elif name.endswith(".html"):
            body = b'<a href="../index.html">Home</a>'
        path.write_bytes(body)


def snapshot(folder):
    return {p.relative_to(folder).as_posix(): p.read_bytes()
            for p in folder.rglob("*") if p.is_file()}


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.refs = []

    def handle_starttag(self, tag, attrs):
        for key, value in attrs:
            if key in ("href", "src") and value and not value.startswith("#"):
                self.refs.append(value)


class StaticBuild(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name).resolve()
        self.root = self.base / "source"
        self.out = self.base / "public"
        fixture(self.root)

    def test_exact_outputs_relative_routes_and_repeatability(self):
        (self.root / ".env").write_bytes(b"private")
        (self.root / "site/work.js").write_bytes(b"private")
        expected = {"LICENSE", *WEB, *("setup/" + n for n in SETUP), *("try/" + n for n in TRY)}
        before = snapshot(self.root)
        self.assertEqual(build(self.out, self.root), len(expected))
        files = snapshot(self.out)
        self.assertEqual(set(files), expected)
        self.assertEqual(files["LICENSE"], before["LICENSE"])
        for name in WEB:
            self.assertEqual(files[name], before["website/" + name])
        for name in ("try.js", "try.css", "outcomes.js"):
            self.assertEqual(files["try/" + name], before["examples/try/" + name])
        for name in ("setup/index.html", "try/index.html"):
            self.assertIn(b"connect-src 'none'", files[name])
            page = Links()
            page.feed(files[name].decode())
            self.assertIn("../index.html", page.refs)
            for ref in page.refs:
                self.assertFalse(ref.startswith("/"))
                self.assertTrue((self.out / name).parent.joinpath(ref).resolve().is_file(), ref)
        self.assertIn(b'const fileMode = true;', files["setup/app.js"])
        self.assertIn(b'link.href="../try/index.html";', files["setup/app.js"])
        second = self.base / "second"
        build(second, self.root)
        self.assertEqual(snapshot(second), files)
        self.assertEqual(snapshot(self.root), before)

    def test_unbuilt_sources_and_export_links(self):
        build(self.out)
        for folder in (ROOT / "website", self.out):
            for name in WEB:
                if not name.endswith(".html"):
                    continue
                page = Links()
                page.feed((folder / name).read_text(encoding="utf-8"))
                for ref in page.refs:
                    if ref.startswith("https://"):
                        continue
                    self.assertFalse(ref.startswith(("/", "\\")), ref)
                    path = ((folder / name).parent / ref.split("#")[0]).resolve()
                    self.assertTrue(path.is_relative_to(ROOT if folder != self.out else self.out), ref)
                    self.assertTrue(path.is_file(), (name, ref))

    def test_source_drift_or_unexpected_public_input(self):
        extra = self.root / "website/check/.env"
        extra.write_bytes(b"unexpected")
        with self.assertRaises(ValueError):
            build(self.out, self.root)
        extra.unlink()
        (self.root / "site/app.js").write_bytes(b"changed")
        with self.assertRaises(ValueError):
            build(self.out, self.root)
        self.assertFalse(self.out.exists())

    def test_refuse_to_replace_or_write_into_sources(self):
        self.out.mkdir()
        private = self.out / "private"
        private.write_bytes(b"keep")
        for target in [self.out, private, self.root / "site/out", self.root / "website/sub"]:
            with self.assertRaises((OSError, ValueError)):
                build(target, self.root)
        self.assertEqual(snapshot(self.out), {"private": b"keep"})

    def test_refuse_hard_link(self):
        os.link(self.root / "LICENSE", self.base / "copy")
        with self.assertRaises(ValueError):
            build(self.out, self.root)
        self.assertFalse(self.out.exists())

    def test_refuse_symlink_sources_and_destination_parents(self):
        link = self.base / "linked"
        try:
            link.symlink_to(self.root, target_is_directory=True)
        except OSError:
            self.skipTest("Directory symlinks unavailable")
        with self.assertRaises(ValueError):
            build(link / "out", self.root)
        with self.assertRaises(ValueError):
            build(self.out, link)
        self.assertFalse(self.out.exists())


class FindBuild(unittest.TestCase):
    def setUp(self):
        self.base = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.out = self.base / "public site"
        self.origin = Origin()
        self.enterContext(patch("http.client.HTTPSConnection", side_effect=AssertionError("Offline tests only")))
        self.enterContext(patch("build_site.time", side_effect=self.origin.clock))
        self.public = self.enterContext(patch.object(catalog, "PublicREST", return_value=self.origin))
        self.search = self.enterContext(patch.object(catalog, "CodeSearchREST", return_value=self.origin))
        self.log = self.enterContext(redirect_stdout(StringIO()))
        self.enterContext(redirect_stderr(self.log))

    def run_cli(self, *flags):
        main([str(self.out), *flags])

    def test_offline_and_explicit_modes(self):
        self.run_cli()
        self.assertEqual(len(snapshot(self.out)), 1 + len(WEB) + len(TRY) + len(SETUP))
        self.assertIn(catalog.MARKER.encode(), snapshot(self.out)["find/index.html"])
        with self.assertRaises(SystemExit):
            self.run_cli("--public", "--discover")
        self.out = self.base / "other"
        for flags in (["--public"], ["--repo", "example/core"], ["--discover"],
                      ["--pub", "--discover"], ["--public", "--discover", "--repo", "example/core"]):
            with self.subTest(flags=flags), self.assertRaises(SystemExit):
                self.run_cli(*flags)
        self.public.assert_not_called()
        self.search.assert_not_called()
        for bad in ("a/a", "example/</template>", "example/\u212a", "example/core"):
            with self.assertRaises(SystemExit):
                self.run_cli("--public", "--repo", "Example/Core", "--repo", bad)
        self.assertFalse(self.out.exists())
        self.assertEqual(self.origin.calls, [])

    def test_only_the_verified_payload_changes(self):
        baseline = self.base / "offline"
        build(baseline)
        expected = snapshot(baseline)
        self.run_cli("--public", "--repo", "Example/Tools", "--repo", "example/core",
                     "--repo", "example/disabled", "--repo", "example/missing")
        self.search.assert_not_called()
        self.public.assert_called_once_with(allow_public_read=True)
        payload = f'[{self.origin.now},[&quot;example/core&quot;,&quot;example/tools&quot;]]'
        expected["find/index.html"] = expected["find/index.html"].replace(
            catalog.MARKER.encode(), catalog.MARKER.replace("null", payload).encode())
        self.assertEqual(snapshot(self.out), expected)
        self.assertIn("Coverage is partial", self.log.getvalue())

    def test_discovery_rechecks_hints_and_rebuilds_empty(self):
        self.origin.indexed = ["example/core", "example/tools"]

        def search(path, timeout):
            response = self.origin(path, timeout)
            response[2]["items"][0]["sha"] = "a" * 40
            return response

        self.search.return_value = search
        self.run_cli("--public", "--discover")
        self.search.assert_called_once()
        self.assertTrue(self.origin.calls[0].startswith("/search/code?q=is%3Apublic+"))
        self.assertEqual(len(self.origin.calls), 17)
        page = snapshot(self.out)["find/index.html"]
        self.assertNotIn(b"example/core", page)
        self.assertIn(b"example/tools", page)
        self.origin.repos["example/tools"]["raw"] = None
        self.out = self.base / "fresh"
        self.run_cli("--public", "--discover")
        self.assertIn(f"[{self.origin.now},[]]".encode(), snapshot(self.out)["find/index.html"])

    def test_only_canonical_confirmed_projects_reach_the_template(self):
        for names in (["example/</template>"], ["example/core", "example/core"],
                      ["Example/Core"], ["example/other"], ["example/example"]):
            bad = [self.origin.now, names]
            with self.subTest(names=names), patch.object(catalog, "collect", return_value=(bad, 8, False)):
                with self.assertRaisesRegex(ValueError, "Unexpected Find"):
                    build(self.out, public=True, repos=["example/core"])
        self.assertFalse(self.out.exists())

    def test_clock_rollback_before_publication(self):
        future = [self.origin.now + 1, ["example/core"]]
        with patch.object(catalog, "collect", return_value=(future, 8, False)):
            with self.assertRaisesRegex(ValueError, "clock changed"):
                build(self.out, public=True, repos=["example/core"])
        self.assertEqual(list(self.base.iterdir()), [])

    def test_completed_search_stops_at_read_budget(self):
        self.origin.indexed = [f"example/task-{n}" for n in range(10)]
        for name in self.origin.indexed:
            self.origin.add(name)
        self.run_cli("--public", "--discover")
        self.assertEqual(len(self.origin.calls), 41)
        self.assertEqual(snapshot(self.out)["find/index.html"].count(b"example/task-"), 5)
        self.assertIn("Coverage is partial", self.log.getvalue())

    def test_interrupted_after_one_success_and_failed_search_publish_nothing(self):
        def interrupt(path, timeout):
            if len(self.origin.calls) == 8:
                return 429, {}, None
            return self.origin(path, timeout)

        self.public.return_value = interrupt
        with self.assertRaises(SystemExit):
            self.run_cli("--public", "--repo", "example/core", "--repo", "example/tools")
        self.assertEqual(len(self.origin.calls), 8)
        self.search.return_value = lambda *_: (403, {}, None)
        with self.assertRaises(SystemExit):
            self.run_cli("--public", "--discover")
        self.assertEqual(list(self.base.iterdir()), [])

    def test_preloaded_source_stops_before_read(self):
        root = self.base / "source"
        fixture(root)
        (root / "website/find/index.html").write_text('<template id="catalog">[1,[]]</template>')
        for public in (True, False):
            with self.assertRaises(ValueError):
                build(self.out, root, public=public, discover=public)
        self.search.assert_not_called()
        self.public.assert_not_called()
        self.assertFalse(self.out.exists())

    def test_destination_created_during_checks_is_preserved(self):
        def concurrent(path, timeout):
            if not self.origin.calls:
                self.out.mkdir()
                (self.out / "keep").write_bytes(b"untouched")
            return self.origin(path, timeout)

        self.public.return_value = concurrent
        with self.assertRaises(FileExistsError):
            build(self.out, public=True, repos=["example/core"])
        self.assertEqual(snapshot(self.out), {"keep": b"untouched"})
        self.assertEqual(list(self.base.iterdir()), [self.out])

    def test_expiry_during_staging_and_failed_write_are_atomic(self):
        original = Path.open

        def late(path, *args, **kw):
            if args == ("xb",):
                self.origin.now += catalog.TTL
            return original(path, *args, **kw)

        with patch.object(Path, "open", late), self.assertRaisesRegex(ValueError, "expired"):
            build(self.out, public=True, repos=["example/core"])
        self.assertEqual(list(self.base.iterdir()), [])

        def fail(path, *args, **kw):
            if args == ("xb",) and path.name == "home.css":
                raise OSError("write failed")
            return original(path, *args, **kw)

        with patch.object(Path, "open", fail), self.assertRaisesRegex(OSError, "write failed"):
            build(self.out)
        self.assertEqual(list(self.base.iterdir()), [])

        with patch.object(Path, "rename", side_effect=KeyboardInterrupt), self.assertRaises(KeyboardInterrupt):
            build(self.out)
        self.assertEqual(list(self.base.iterdir()), [])


if __name__ == "__main__":
    unittest.main()

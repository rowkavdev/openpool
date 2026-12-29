"""Offline, isolated checks. Run python -B tools/test_build_site.py."""

from html.parser import HTMLParser
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from build_site import ROOT, SETUP, TRY, WEB, build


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


if __name__ == "__main__":
    unittest.main()

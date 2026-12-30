"""Exercise the static Vercel project without an account, network or deployment."""

import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).absolute().parent))

import build_site
import build_vercel


class VercelTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.project = self.tmp / "review"
        self.enterContext(patch("socket.socket", side_effect=AssertionError("Unexpected network")))
        self.enterContext(patch("socket.getaddrinfo", side_effect=AssertionError("Unexpected DNS")))

    def test_blank_project(self):
        written = build_vercel.build(self.project)
        self.assertEqual({p.name for p in self.project.iterdir()}, {"vercel.json", "public"})
        site = self.project / "public"
        files = {p.relative_to(site).as_posix(): p.read_bytes() for p in site.rglob("*") if p.is_file()}
        original = build_site.collect(build_vercel.ROOT)
        self.assertEqual(written, len(files))
        self.assertEqual(files.pop("LICENSE.txt"), original.pop("LICENSE"))
        self.assertTrue(files.pop("social.png").startswith(b"\x89PNG\r\n\x1a\n"))
        home = files.pop("index.html")
        self.assertIn(b'property="og:title"', home)
        self.assertNotIn(b'property="og:image"', home)
        self.assertNotIn(b"vercel.app", home)
        original.pop("index.html")
        self.assertEqual(original, files)
        self.assertIn(b'<template id="catalog">null</template>', files["find/index.html"])

    def test_routes(self):
        build_vercel.build(self.project)
        config = json.loads((self.project / "vercel.json").read_bytes())
        self.assertEqual(set(config), {"$schema", "framework", "installCommand", "buildCommand",
                                       "outputDirectory", "cleanUrls", "trailingSlash", "headers"})
        self.assertIsNone(config["framework"])
        self.assertFalse(config["cleanUrls"])
        self.assertTrue(config["trailingSlash"])
        self.assertEqual(config["outputDirectory"], "public")
        for key in ("installCommand", "buildCommand"):
            self.assertEqual(config[key], "")
        common, *policies = config["headers"]
        self.assertEqual(common["source"], "/(.*)")
        self.assertEqual({h["key"]: h["value"] for h in common["headers"]}["Referrer-Policy"], "no-referrer")
        found = set()
        for rule in policies:
            path, values = rule["source"], rule["headers"]
            self.assertNotIn(path, found)
            found.add(path)
            self.assertEqual(len(values), 1)
            self.assertEqual(values[0]["key"], "Content-Security-Policy")
            policy = values[0]["value"].split("; ")
            permitted = path.removesuffix("index.html") in {"/check/", "/cards/invite/", "/run/"}
            connect = "https://api.github.com" if permitted else "'none'"
            self.assertEqual([v for v in policy if v.startswith("connect-src")], ["connect-src " + connect])
            for directive in ("default-src", "frame-ancestors", "base-uri", "form-action", "object-src"):
                self.assertIn(directive + " 'none'", policy)
        self.assertEqual(found, {"/" + folder + page for folder in (
            "", "local/", "history/", "run/", "codex/", "join/", "plan/", "try/", "setup/", "check/", "find/", "cards/", "cards/invite/"
        ) for page in ("", "index.html")})

    def test_explicit_stable_address(self):
        host = "https://openpool-example.vercel.app"
        build_vercel.build(self.project, origin=host)
        public = self.project / "public"
        self.assertIn(f'<meta property="og:image" content="{host}/social.png">',
                      (public / "index.html").read_text("utf8"))
        for script in ("cards/invitation.js", "join/share.js"):
            self.assertIn(f'new Set(["{host}/"])', (public / script).read_text("utf8"))
        self.assertEqual(build_vercel.permanent_home(host + "/"), host + "/")

    def test_invalid_origins_do_not_write(self):
        for value in ("", False, "https://localhost", "https://localhost:443/", "https://127.0.0.1/",
                      "https://user@a.vercel.app", "https://a.vercel.app/?q", "https://a.vercel.app/#x",
                      "https://app.vercel.app/dir", "https://a.vercel.app.example.org", "https://x.y.vercel.app",
                      "http://test.vercel.app", "https://xn--example.vercel.app", "https://x.vercel.app\n",
                      "https://-x.vercel.app", "https://x-.vercel.app", "https://a.vercel.app:443/",
                      "https://a.vercel.app/\"<script>"):
            with self.subTest(origin=value), self.assertRaises(ValueError):
                build_vercel.build(self.project, origin=value)
            self.assertFalse(self.project.exists())

    def test_never_merge(self):
        self.project.mkdir()
        private = self.project / "file"
        private.write_text("keep")
        with self.assertRaises(FileExistsError):
            build_vercel.build(self.project)
        self.assertEqual(list(self.project.iterdir()), [private])
        self.assertEqual(private.read_text(), "keep")

    def test_unknown_image_stops_export(self):
        source = build_site.source
        with patch.object(build_site, "source", side_effect=lambda root, name:
                          b"unknown" if name == "hosting/social.png" else source(root, name)):
            with self.assertRaisesRegex(ValueError, "social preview"):
                build_vercel.build(self.project)
        self.assertFalse(self.project.exists())


if __name__ == "__main__":
    unittest.main()

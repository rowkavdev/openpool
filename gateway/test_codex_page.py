"""Optional reset assets, using the gateway in memory without opening a port."""
from pathlib import Path
import shutil
import stat
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import server


HOME = "/codex/index.html"
LINK = b'href="/codex/index.html"'
PAGE = (b'<!doctype html><head><link rel="icon" href="../openpool.svg"></head>'
        b'<a href="../index.html">Home</a><img src="../openpool.svg">')


def get(app, url, method="GET", **headers):
    path, _, query = url.partition("?")
    env = dict(PATH_INFO=path, QUERY_STRING=query, REQUEST_METHOD=method,
               REMOTE_ADDR=server.HOST, SERVER_PORT="12345", HTTP_HOST=server.HOST + ":12345")
    reply = []
    body = b"".join(app(env | headers, lambda status, h: reply.extend((int(status[:3]), dict(h)))))
    return *reply, body


class OptionalPlanner(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.site = Path(tmp.name) / "site"
        self.web = self.site.parent / "website"
        # Use the real navigation markup so a renamed anchor fails the test.
        shutil.copytree(Path(__file__).resolve().parents[1] / "site", self.site)

    def fixture(self):
        (self.web / "codex").mkdir(parents=True)
        for name in ("index.html", "budget.js", "choice.js", "receipt.js", "reset.js",
                     "choice.css", "receipt.css", "reset.css"):
            (self.web / "codex" / name).write_bytes(PAGE if name == "index.html" else name.encode())
        (self.web / "openpool.svg").write_bytes(b"<svg/>")

    def gateway(self):
        return server.Gateway(None, self.site, None)

    def absent(self):
        app = self.gateway()
        self.assertEqual(set(app.assets), set(server.ASSETS))
        for name in ("index.html", "work.html"):
            self.assertEqual(get(app, "/" + name)[2], (self.site / name).read_bytes())
        self.assertEqual(get(app, HOME)[0], 404)

    def test_navigation_headers_and_exact_routes(self):
        self.fixture()
        (self.web / "codex/private.txt").write_bytes(b"not published")
        app = self.gateway()
        self.assertEqual(len(app.assets), len(server.ASSETS) + 9)
        for name in ("/", "/index.html", "/work.html"):
            self.assertEqual(get(app, name)[2].count(LINK), 1)
        status, headers, page = get(app, HOME)
        self.assertEqual(status, 200)
        self.assertTrue(dict(server.SECURITY).items() <= headers.items())
        self.assertIn(b"connect-src 'none'", page)
        self.assertIn(b'href="/index.html"', page)
        self.assertEqual(page.count(b"../openpool.svg"), 2)
        self.assertEqual(get(app, HOME, "HEAD"), (200, headers, b""))
        self.assertEqual(get(app, "/codex/choice.js")[2], b"choice.js")
        self.assertEqual(get(app, "/choice.js")[2], (self.site / "choice.js").read_bytes())
        self.assertEqual(get(app, "/openpool.svg")[1]["Content-Type"], "image/svg+xml; charset=utf-8")
        self.assertEqual(get(app, HOME, HTTP_SEC_FETCH_SITE="cross-site")[0], 403)
        self.assertEqual(get(app, HOME, HTTP_HOST="unknown")[0], 403)
        for bad in (HOME+"?x=1", "/codex/", "/codex/private.txt", "/codex/../index.html",
                    "/codex/%2e%2e/index.html", "/website/codex/index.html", "/codex/INDEX.html"):
            self.assertIn(get(app, bad)[0], (400, 404), bad)
        # No request can read a revised file after startup.
        (self.web / "codex/choice.js").write_bytes(b"changed")
        self.assertEqual(get(app, "/codex/choice.js")[2], b"choice.js")
        self.assertEqual((self.web / "codex/index.html").read_bytes(), PAGE)

    def test_missing_incomplete_and_malformed(self):
        self.absent()
        self.fixture()
        entry = self.web / "codex/index.html"
        for content in (b"", b"x" * (2**20 + 1), b"<head></head>", PAGE * 2):
            entry.write_bytes(content)
            self.absent()
        entry.write_bytes(PAGE)
        (self.web / "codex/receipt.css").unlink()
        self.absent()

    def test_linked_paths(self):
        self.fixture()
        script = self.web / "codex/reset.js"
        # Simulate a Windows junction or linked file even without symlink privileges.
        original = Path.lstat
        for target in (self.web, self.web / "codex", script):
            def linked(path):
                if path != target:
                    return original(path)
                return SimpleNamespace(st_mode=original(path).st_mode,
                                       st_file_attributes=stat.FILE_ATTRIBUTE_REPARSE_POINT)
            with patch.object(Path, "lstat", linked):
                self.absent()

    def test_actual_symlink(self):
        self.fixture()
        script = self.web / "codex/reset.js"
        script.unlink()
        try:
            script.symlink_to(self.site / "app.js")
        except (OSError, NotImplementedError):
            self.skipTest("File symlinks unavailable")
        self.absent()


if __name__ == "__main__":
    unittest.main()

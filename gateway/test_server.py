import contextlib
import http.client
import json
import select
import socket
import sys
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

import server as s

CORE = dict(schema=1, kind="repo", slug="example/core", asOf="2026-12-29T11:00:00Z",
            available=6, claimed=2, merged=14, contributors=5, projects=None)
DEV = dict(CORE, kind="contributor", slug="sampledev", available=None, claimed=None,
           merged=8, contributors=None, projects=3)
CARD = "/openpool/repo/example/core.svg"
DETAIL = "/v1/repos/example/core"
CHECK = "/v1/check"


def site(path):
    for name in s.ASSETS:
        (path / name[1:]).write_text("fixture " + name, encoding="utf8")
    return path


@contextlib.contextmanager
def listen(app):
    with s.LocalServer(app, 0) as srv:
        assert srv.socket.getsockname() == ("127.0.0.1", srv.server_port) and srv.server_port > 0
        thread = threading.Thread(target=srv.serve_forever, args=(0.02,))
        thread.start()
        try:
            yield srv.server_port
        finally:
            srv.shutdown()
            thread.join()


def request(port, path, method="GET", body=None, headers=None):
    with contextlib.closing(http.client.HTTPConnection(s.HOST, port, timeout=15)) as conn:
        conn.request(method, path, body=body, headers=headers or {})
        reply = conn.getresponse()
        return reply.status, reply.headers, reply.read()


def post(port, slug):
    return request(port, CHECK, "POST", s.encode({"url": "https://github.com/" + slug}),
                   {"Origin": f"http://127.0.0.1:{port}", "Content-Type": "application/json; charset=UTF-8"})


class Fixture:
    def __init__(self):
        self.row = CORE.copy()
        self.calls = 0

    def __call__(self, env, start):
        self.calls += 1
        assert "HTTP_COOKIE" not in env and "HTTP_AUTHORIZATION" not in env
        body = self.row
        if env["PATH_INFO"] == "/v1/search":
            body = dict(items=[CORE, DEV], more=False, discovery="fixture")
        if env["PATH_INFO"] == "/v1/contributors/sampledev":
            body = DEV
        if not body:
            start("404 Not Found", [])
            return [b'{"error":"not_found","private":"fixture"}']
        start("200 OK", [("Location", "bad\r\nX-Leak: invalid"), ("Set-Cookie", "no")])
        return [body if isinstance(body, bytes) else s.encode(body)]


class Tests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(dir=Path.cwd())
        self.addCleanup(tmp.cleanup)
        self.dir = site(Path(tmp.name))
        self.db = Fixture()
        self.renders = []

        def fake(*args):
            self.renders.append(args)
            return args[0] + " ".join(args[1:]).encode()

        self.app = s.Gateway(self.db, self.dir, fake)
        self.port = self.enterContext(listen(self.app))
        self.origin = f"http://127.0.0.1:{self.port}"

    def get(self, path, **kw):
        return request(self.port, path, **kw)

    def test_assets_head_and_no_leaks(self):
        for path in ["/", *s.ASSETS, DETAIL, "/v1/search?q=example%2F", CARD]:
            with self.subTest(path=path):
                status, h, body = self.get(path, headers={"Cookie": "ignored", "Authorization": "ignored"})
                self.assertEqual(status, 200)
                self.assertTrue(body)
                self.assertIn("no-store", h["Cache-Control"])
                self.assertIn("script-src 'self'", h["Content-Security-Policy"])
                for key in ("X-Leak", "Set-Cookie", "Location", "Access-Control-Allow-Origin", "Server"):
                    self.assertNotIn(key, h)
                code, head, empty = self.get(path, method="HEAD")
                self.assertEqual((code, int(head["Content-Length"]), empty), (200, len(body), b""))
        self.assertEqual(self.get(CHECK)[0], 405)

    def test_locality(self):
        for headers in ({"Host": "localhost"}, {"Host": "example.invalid"},
                        {"Origin": "null"}, {"Sec-Fetch-Site": "cross-site"}):
            self.assertEqual(self.get(DETAIL, headers=headers)[0], 403)
        self.assertEqual(self.db.calls, 0)

    def test_raw_framing_and_paths(self):
        for path, extra in [("//app.js", ""), ("/%61pp.js", ""), ("/", "Host: extra\r\n"),
                            ("/", "Content-Length: 0\r\nContent-Length: 1\r\n"),
                            ("/", "Transfer-Encoding: chunked\r\n"), ("/", "Origin: a\r\nOrigin: b\r\n")]:
            with socket.create_connection((s.HOST, self.port), timeout=4) as conn:
                conn.sendall(f"GET {path} HTTP/1.1\r\nHost: {self.origin[7:]}\r\n{extra}\r\n".encode())
                self.assertIn(b" 400 ", conn.recv(1024))
        self.assertEqual(self.db.calls, 0)

    def test_narrow_surface(self):
        for path in ("/server.py", "/dir/../app.js", "/.git/config", "/app.js?path=x", "/%2e%2e/db",
                     "/v1/repos/test/..", "/v1/contributors/x/y", "/v1/admin", "/v1/search?q=x&q=y",
                     CARD+"?theme=dark&theme=light", CARD+"?merged=1", CARD+"?layout=other",
                     CARD+"?url=https://example.invalid", CARD+"?theme=%0a", CARD+"?theme=__proto__",
                     CARD+"?theme=light&layout=compact&claimed=1", CARD+".exe"):
            with self.subTest(path=path):
                self.assertIn(self.get(path)[0], (400, 404))
        self.assertEqual(self.db.calls, 0)

    def test_submit(self):
        headers = {"Origin": self.origin, "Content-Type": "application/json"}
        raw = b'{"url":"https://github.com/example/core"}'
        for status, body, opts in [
            (403, raw, {}), (403, raw, {**headers, "Origin": "https://example.invalid"}),
            (415, raw, {**headers, "Content-Type": "text/plain"}), (413, raw + b" " * 512, headers),
            (400, b'{"url":"a","url":"https://github.com/example/core"}', headers),
            (400, b'{"url":"http://127.0.0.1/one/two"}', headers),
            (400, b'{"url":"https://github.com@example.invalid/a/b"}', headers),
            (400, raw[:-1]+b',"merged":5}', headers), (400, b"\xff", headers),
        ]:
            self.assertEqual(self.get(CHECK, method="POST", body=body, headers=opts)[0], status)
        self.assertEqual(self.db.calls, 0)
        self.assertEqual(post(self.port, "example/core")[0], 200)
        self.assertEqual(post(self.port, "example/docs")[0], 503)

    def test_reply_survives_separate_headers_and_body(self):
        raw = b'{"url":"https://github.com/example/core"}'
        for status, origin, content, body in (
            (403, None, "application/json", raw),
            (415, self.origin, "text/plain", raw),
            (413, self.origin, "application/json", raw + b" " * 512),
        ):
            with self.subTest(status=status), contextlib.closing(
                    http.client.HTTPConnection(s.HOST, self.port, timeout=3)) as client:
                client.putrequest("POST", CHECK)
                if origin:
                    client.putheader("Origin", origin)
                client.putheader("Content-Type", content)
                client.putheader("Content-Length", str(len(body)))
                client.endheaders()
                # Wait for the reply to start before the final client write.
                self.assertTrue(select.select([client.sock], [], [], 2)[0])
                client.send(body)
                response = client.getresponse()
                self.assertEqual(response.status, status)
                self.assertIn("error", json.loads(response.read()))
        self.assertEqual(self.db.calls, 0)
        self.assertEqual(post(self.port, "example/core")[0], 200)

    def test_exact_private_and_malformed_data(self):
        for row in (DEV, dict(CORE, slug="example/other"), dict(CORE, schema=True),
                    dict(CORE, available=-1), dict(CORE, available=True), dict(CORE, available=2**53),
                    dict(CORE, private="hidden"), dict(CORE, asOf="2026-02-30T10:00:00Z"),
                    dict(CORE, projects=1), dict(CORE, contributors=15),
                    s.encode(CORE)[:-1]+b',"merged":14}', b"x"*65537):
            self.db.row = row
            self.assertEqual(self.get(CARD)[::2], (503, b'{"error":"unavailable"}'))
        self.assertEqual(self.renders, [])

    def test_burst_options_visibility_and_change(self):
        with ThreadPoolExecutor(max_workers=6) as pool:
            answers = list(pool.map(lambda _: self.get(CARD)[2], range(6)))
        self.assertEqual(len(set(answers)), 1)
        self.assertEqual(len(self.renders), 1)
        self.assertEqual(self.db.calls, 12)
        for suffix in ("?theme=mono", "?layout=wide"):
            self.assertNotEqual(self.get(CARD+suffix)[2], answers[0])
        self.get(CARD[:-3]+"png")
        self.get("/openpool/contributor/sampledev.svg")
        self.assertEqual(len(self.renders), 5)
        self.db.row["claimed"] = None
        self.assertIn(b'"claimed":null', self.get(CARD)[2])
        self.db.row = None
        self.assertEqual(self.get(CARD)[::2], (404, b'{"error":"not_found"}'))

    def test_change_while_rendering_and_failure_retry(self):
        fake = self.app.cards.render

        def change(*args):
            self.db.row["available"] = 0
            return fake(*args)

        self.app.cards.render = change
        self.assertEqual(self.get(CARD)[0], 503)
        self.app.cards.render = lambda *args: 1 / 0
        self.assertEqual(self.get(CARD)[0], 503)
        self.app.cards.render = fake
        self.assertIn(b'"available":0', self.get(CARD)[2])

    def test_cache_bounds(self):
        cache = s.Cards(lambda *_: bytes(1024 * 1024))
        for i in range(7):
            cache.get((i,))
        self.assertEqual((len(cache.entries), cache.size), (4, 4 * 1024 * 1024))
        cache = s.Cards(lambda *_: b"a")
        for i in range(51):
            cache.get((i,))
        self.assertEqual(len(cache.entries), 48)

    def test_explicit_mode_and_environment_boundary(self):
        with patch.object(s, "operator_authorization", return_value="Bearer synthetic-only"):
            with self.assertRaises(ValueError):
                s.make_app(None, None, None, None, None, discover=True)
        with patch.object(s, "operator_authorization", return_value=""):
            with self.assertRaises(ValueError):
                s.make_app(None, None, None, None, None, public=True, discover=True)
        script = self.dir / "environment.py"
        script.write_text("""import os, sys
if 'OPENPOOL_SEARCH_AUTHORIZATION' in os.environ or 'NODE_OPTIONS' in os.environ:
    raise SystemExit(1)
if sys.argv[1:] != ['badge','dark','svg']:
    raise SystemExit(2)
print('<svg xmlns="http://www.w3.org/2000/svg" width="256" height="40"/>')
""")
        fake_env = {"OPENPOOL_SEARCH_AUTHORIZATION": "Bearer synthetic-only", "NODE_OPTIONS": "fixture"}
        if s.os.name == "nt":
            fake_env["SystemRoot"] = s.os.environ["SystemRoot"]
        with patch.object(s.os, "environ", fake_env):
            self.assertIn(b"<svg", s.render(sys.executable, script, s.encode(CORE), "badge", "dark", "svg"))

    def test_subprocess_rejection(self):
        script = self.dir / "fixture.py"
        for source in ["raise SystemExit(1)", "import time; time.sleep(10)",
                       "import sys; sys.stdout.buffer.write(b'x'*1100000)", "print('<svg/>')"]:
            script.write_text(source)
            with self.assertRaises((ValueError, OSError, s.ElementTree.ParseError)):
                s.render(sys.executable, script, s.encode(CORE), "badge", "dark", "svg", timeout=1)
        for data, fmt in [(b"\x89PNG\r\n\x1a\n", "png"),
                          (b'<svg xmlns="http://www.w3.org/2000/svg" width="256" height="40"><script/></svg>', "svg")]:
            with self.assertRaises(ValueError):
                s.check_image(data, "badge", fmt)


if __name__ == "__main__":
    unittest.main(verbosity=2)

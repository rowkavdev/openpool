"""Explore owner lookup over in-memory WSGI and the real, offline pinned verifier."""
import io
from pathlib import Path
import shutil
import sys
import tempfile
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import server

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT/"engine"), str(ROOT/"engine/tests")]
from registry.github import PublicREST
from registry.store import set_state
from test_find import Portfolio

BODY = server.encode(dict(kind="org", owner="Example"))
DIRECT = server.encode(dict(url="https://github.com/example/project8"))
HOST = "127.0.0.1:1234"


def studio(directory, public=True):
    # Renderer is never invoked here.
    return server.make_app(ROOT/"engine", ROOT/"site", ROOT/"renderer/render.cjs",
                           shutil.which("node"), directory/"db", public=public)


def request(app, raw=BODY, path=server.FIND, **changes):
    env = dict(REQUEST_METHOD="POST", PATH_INFO=path, HTTP_HOST=HOST, SERVER_PORT="1234",
               HTTP_ORIGIN="http://"+HOST, REMOTE_ADDR="127.0.0.1", HTTP_SEC_FETCH_SITE="same-origin",
               CONTENT_TYPE="application/json", CONTENT_LENGTH=str(len(raw)))
    env["wsgi.input"] = io.BytesIO(raw)
    response = {}
    data = b"".join(app(env | changes, lambda s, h: response.update(status=int(s[:3]), headers=dict(h))))
    assert response["headers"]["Cache-Control"] == "private, no-store"
    return response["status"], server.decode(data) if data else None


class OwnerLookup(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.origin = Portfolio()
        self.headers = []
        for target in ("socket.socket", "socket.getaddrinfo", "server.operator_authorization",
                       "server.operator_public_app"):
            blocker = self.enterContext(patch(target, side_effect=AssertionError(target)))
            self.addCleanup(blocker.assert_not_called)
        self.enterContext(patch.object(PublicREST, "_get", staticmethod(self.get)))
        self.enterContext(patch.object(server, "time", SimpleNamespace(monotonic=lambda: self.origin.now)))
        self.app = studio(self.tmp)
        self.app.registry.directory.clock = lambda: self.origin.now

    def get(self, path, timeout, headers):
        self.headers.append(headers.copy())
        return self.origin(path, timeout)

    def test_explicit_local_post_only(self):
        self.assertEqual(request(studio(self.tmp, public=False))[0], 404)
        for method in ("GET", "HEAD"):
            self.assertEqual(request(self.app, b"", REQUEST_METHOD=method)[0], 405)
        for changes in (dict(HTTP_ORIGIN="http://other.invalid"), dict(HTTP_ORIGIN=None),
                        dict(HTTP_SEC_FETCH_SITE="none"), dict(HTTP_SEC_FETCH_SITE="cross-site"),
                        dict(HTTP_HOST="localhost:1234"), dict(REMOTE_ADDR="192.0.2.1"),
                        dict(HTTP_TRANSFER_ENCODING="chunked"), dict(CONTENT_TYPE="text/plain"),
                        dict(QUERY_STRING="limit=3"), dict(CONTENT_LENGTH="513")):
            self.assertIn(request(self.app, **changes)[0], (400, 403, 413, 415))
        self.assertEqual(request(self.app, b"", "/v1/search", REQUEST_METHOD="GET")[0], 200)
        self.assertEqual(self.origin.calls, [])

    def test_reject_duplicate_authority_and_framing(self):
        for name in ("Host", "Origin", "Sec-Fetch-Site", "Content-Length", None):
            extra = f"{name}: x\r\n" if name else ""
            raw = (f"POST /studio/find HTTP/1.1\r\nHost: {HOST}\r\nOrigin: http://{HOST}\r\n"
                   f"Sec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\n"
                   f"Content-Length: {len(BODY)}\r\n{extra}\r\n").encode()+BODY
            out = bytearray()
            sock = SimpleNamespace(makefile=lambda *_: io.BytesIO(raw), sendall=out.extend, settimeout=lambda _: None)
            server.Handler(sock, ("127.0.0.1", 1), SimpleNamespace(app=self.app, server_port=1234))
            if name:
                self.assertIn(b" 400 ", out)
                self.assertFalse(self.origin.calls)
            else:
                self.assertIn(b" 200 ", out)
                self.assertIn(b'"slug":"example/project8"', out)

    def test_lookup_ignores_other_transports_and_callbacks(self):
        self.app.discover = self.app.refresh_known = True
        directory = self.app.registry.directory
        directory.mode = "limited"
        for attr in ("public", "search", "run_due", "refresh_known"):
            blocked = self.enterContext(patch.object(directory, attr, side_effect=AssertionError(attr)))
            self.addCleanup(blocked.assert_not_called)
        self.assertEqual(request(self.app, HTTP_AUTHORIZATION="ignored", HTTP_COOKIE="ignored")[1]["reads"], 17)
        self.assertEqual(self.headers, [{}]*17)

    def test_reject_owner_spoofs_and_request_extensions(self):
        for owner in (True, None, [], {}, "", "a"*40, "a--b", "-a", "a-", "a/b", "x?y", "K", "@name",
                      "a%2Fb", "a\n", "a.b", "a:80", "https://github.com/example"):
            self.assertEqual(request(self.app, server.encode(dict(kind="org", owner=owner)))[0], 400)
        for raw in (b'{"kind":"org","owner":"x","\\u006fwner":"example"}',
                    b'{"kind":[],"owner":"x"}', BODY[:-1]+b',"limit":99}', DIRECT):
            self.assertEqual(request(self.app, raw)[0], 400)
        self.assertEqual(self.origin.calls, [])

    def test_shared_ceiling_no_implicit_writes(self):
        self.origin = Portfolio(40, (2, 8, 9, 31))
        db = self.tmp/"db.public"
        before = db.read_bytes()
        for i, kind in enumerate(("org", "user")):
            status, data = request(self.app, server.encode(dict(kind=kind, owner="Example")))
            self.assertEqual(status, 200)
            self.assertEqual(set(data), {"owner", "kind", "reads", "probed", "checked", "matches", "stop"})
            # Second lookup cannot afford another full verification with 12 reads in reserve.
            self.assertEqual((data["owner"], data["kind"], data["reads"]), ("example", kind, (25, 17)[i]))
            self.assertEqual(data["stop"], ("partial", "budget")[i])
            self.assertEqual([m["slug"] for m in data["matches"]], ["example/project2", "example/project8"][:2-i])
            self.assertEqual(request(self.app, BODY.replace(b"Example", b"Else")), (429, {"error":"cooldown"}))
            self.assertTrue(self.origin.calls[i*25].startswith("/"+kind+"s/example/repos?"))
            self.origin.now += 60
        self.assertEqual(request(self.app), (429, {"error":"hourly"}))
        self.assertEqual(self.headers, [{}]*42)
        self.assertFalse(any("/issues" in p or "ignored.invalid" in p for p in self.origin.calls))
        self.assertEqual(db.read_bytes(), before)
        self.origin.now += 3480
        self.assertEqual(request(self.app)[1]["stop"], "budget")
        self.assertEqual(len(self.origin.calls), 45)

    def test_spoofed_or_changed_results_are_omitted(self):
        self.origin = Portfolio(4, (1, 2, 3, 4))
        self.origin.rows[0]["full_name"] = "elsewhere/project1"
        self.origin.rows[1]["private"] = True
        self.origin.repos["example/project3"]["mode"] = "120000"
        self.origin.repos["example/project4"]["meta"]["id"] = 9
        status, data = request(self.app)
        self.assertEqual((status, data["matches"], data["probed"]), (200, [], 2))
        self.assertFalse(any("elsewhere" in path for path in self.origin.calls))

    def test_check_independently_observes_withdrawal(self):
        self.assertEqual(request(self.app)[1]["matches"][0]["slug"], "example/project8")
        self.origin.repos["example/project8"]["raw"] = b'{"openpool":1,"enabled":false}'
        self.assertEqual(request(self.app, DIRECT, "/v1/check")[1], {"error":"disabled"})
        self.assertEqual(self.app.registry.request("GET", "/v1/search")[1]["items"], [])

    def test_stored_and_upstream_pause(self):
        with self.app.registry.directory.db(True) as db:
            set_state(db, "pause", self.origin.now+30)
        self.assertEqual(request(self.app), (429, {"error":"rate_limited"}))
        self.assertFalse(self.origin.calls)
        self.origin.now += 30
        self.origin.adjust = lambda _, r: (429, r[1] | {"retry-after":"120"}, None)
        self.assertEqual(request(self.app)[1]["stop"], "rate_limited")
        self.origin.now += 61
        self.assertEqual(request(self.app), (429, {"error":"rate_limited"}))
        self.assertEqual(request(self.app, DIRECT, "/v1/check")[0], 429)
        self.assertEqual(len(self.origin.calls), 1)
        self.origin.now += 60
        self.origin.adjust = None
        self.assertEqual(request(self.app, DIRECT, "/v1/check")[0], 200)

    def test_single_active_lookup_across_tabs_and_checks(self):
        started, release = threading.Event(), threading.Event()
        def blocked(_, result):
            started.set()
            if not release.wait(3):
                raise TimeoutError
            return result
        self.origin.adjust = blocked
        out = []
        thread = threading.Thread(target=lambda: out.append(request(self.app)))
        thread.start()
        try:
            self.assertTrue(started.wait(3))
            self.assertEqual(request(self.app), (429, {"error":"busy"}))
            self.assertEqual(request(self.app, DIRECT, "/v1/check")[0], 429)
            self.assertEqual(len(self.origin.calls), 1)
        finally:
            release.set()
            thread.join(4)
        self.assertFalse(thread.is_alive())
        self.assertEqual(out[0][1]["reads"], 17)

    def test_read_failures_also_cool_down(self):
        def timeout(*_):
            raise TimeoutError
        self.origin.adjust = timeout
        self.assertEqual(request(self.app)[1]["stop"], "unavailable")
        self.assertEqual(request(self.app)[1]["error"], "cooldown")
        self.assertEqual(len(self.origin.calls), 1)

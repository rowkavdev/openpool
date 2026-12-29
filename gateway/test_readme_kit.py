"""Studio README ZIP contract. In-memory HTTP, fictional records and a stub renderer."""
import io
import json
import unittest
from datetime import datetime, timezone
from hashlib import sha256
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from zipfile import ZipFile

import server
from test_server import CARD, CORE, DEV, Fixture

PATH = CARD + ".zip?layout=wide&theme=mono"
KIT = "v1.refresh.fixture"


def unpack(data):
    with ZipFile(io.BytesIO(data)) as archive:
        names = archive.namelist()
        assert len(names) == len(set(names))
        return {path: archive.read(path) for path in names}


class ReadmeKit(unittest.TestCase):
    def setUp(self):
        self.db = Fixture()
        self.db.directory = SimpleNamespace(mode="fixture")
        self.app = server.Gateway(self.db, Path(__file__).resolve().parents[1] / "site",
                                  lambda record, *style: record + server.encode(style))

    def get(self, path=PATH, kit=KIT, row=CORE, status=200, site="same-origin", method="GET", extra=""):
        headers = [f"{method} {path} HTTP/1.1", "Host: 127.0.0.1:1"]
        if site:
            headers.append("Sec-Fetch-Site: " + site)
        if row:
            pin = sha256(server.encode(row)).hexdigest()
            headers.append("X-OpenPool-Snapshot: " + pin)
        if kit is not None:
            headers.append("X-OpenPool-Kit: " + kit)
        raw = ("\r\n".join(headers) + "\r\n" + extra + "\r\n").encode()
        buf = bytearray()
        sock = SimpleNamespace(makefile=lambda *args: io.BytesIO(raw), sendall=buf.extend,
                               settimeout=lambda timeout: None)
        server.Handler(sock, ("127.0.0.1", 1), SimpleNamespace(app=self.app, server_port=1))
        head, body = bytes(buf).split(b"\r\n\r\n", 1)
        line, *fields = head.decode().split("\r\n")
        self.assertEqual(int(line.split()[1]), status)
        response = dict(field.split(": ", 1) for field in fields)
        if status == 200:
            self.assertEqual(response["Content-Type"], "application/zip")
            self.assertEqual(int(response["Content-Length"]), len(body))
        if status == 200 and kit:
            prefix = json.dumps([kit, pin, path], separators=(",", ":")).encode()
            self.assertEqual(response["X-OpenPool-Kit"], kit + ":" + sha256(prefix + body).hexdigest())
            self.assertEqual(response["X-OpenPool-Discovery"], kit.split(".")[-1])
        else:
            self.assertNotIn("X-OpenPool-Kit", response)
        return body

    def test_snapshot_and_plain_clients_keep_legacy_archive(self):
        plain = self.get(kit=None, row=None, site=None)
        self.assertEqual(plain, self.get(kit=None))
        self.assertEqual(plain, self.get(kit="v1.snapshot.fixture"))
        self.assertEqual(len(unpack(plain)), 7)
        self.assertIn("OpenPool.md", unpack(plain))

    def test_reject_unsupported_requests_before_rendering(self):
        for invalid in ("", "v2.refresh.fixture", KIT + ", " + KIT, "v1.refresh.private", "a" * 256):
            self.get(kit=invalid, status=400)
        self.get(extra="x-openpool-kit: " + KIT + "\r\n", status=400)
        self.get(method="HEAD", status=400)
        self.get(path=CARD, status=400)
        self.get(row=None, status=400)
        self.get(site=None, status=403)
        self.get(site="cross-site", status=403)
        self.assertEqual(self.db.calls, 0)
        self.get(kit="v1.refresh.limited", status=409)
        self.get(row=dict(CORE, available=7), status=409)

    def test_stable_images_and_separate_variations(self):
        first = unpack(self.get())
        folder, = [k.split("/")[0] for k in first if k.endswith("/openpool-kit.json")]
        self.assertEqual(json.loads(first[folder + "/openpool-kit.json"]),
                         dict(openpoolKit=1, kind="repo", slug=CORE["slug"], layout="wide",
                              theme="mono", format="svg", sample=True, asOf=CORE["asOf"]))
        md = folder + ".md"
        self.assertIn(b"Candidate issues 6", first[md])
        for path in (PATH.replace("wide", "poster"), PATH.replace("mono", "dark"), PATH.replace("svg", "png")):
            self.assertTrue(first.keys().isdisjoint(unpack(self.get(path))))
        self.db.row.update(available=None, merged=None)
        second = unpack(self.get(row=self.db.row))
        self.assertEqual(first.keys(), second.keys())
        self.assertIn(b"Candidate issues unknown", second[md])
        for role in ("wide", "phone"):
            for theme in ("light", "dark", "mono"):
                name = f"{folder}/{role}-{theme}.svg"
                self.assertIn(("./" + name).encode(), second[md])
                self.assertNotEqual(first[name], second[name])
        self.assertIn(b'"compact"', first[folder + "/phone-dark.svg"])
        self.assertIn(b'"poster"', second[folder + "/phone-dark.svg"])

    def test_profile(self):
        files = unpack(self.get("/openpool/contributor/sampledev.png.zip?layout=poster&theme=midnight", row=DEV))
        self.assertEqual(len(files), 8)
        self.assertIn(b"@sampledev", next(data for name, data in files.items() if name.endswith(".md")))

    def test_unavailable_or_changed_during_render(self):
        self.db.row = dict(CORE, **dict.fromkeys(server.COUNTS))
        self.get(row=self.db.row, status=422)
        self.db.row = dict(CORE, available=0)
        self.get(row=self.db.row)
        for change, status in [(dict(CORE, available=7), 409), (None, 404), ("mode", 409)]:
            self.db.row = CORE.copy()

            def render(*args):
                if change == "mode":
                    self.db.directory.mode = "limited"
                else:
                    self.db.row = change
                return b"image"

            self.app.cards = server.Cards(render)
            self.get(status=status)

    def test_public_freshness_checked_again_after_render(self):
        self.db.directory.mode = "limited"
        start = datetime(2026, 12, 29, 11, tzinfo=timezone.utc)
        with patch.object(server, "datetime", wraps=datetime) as clock:
            clock.now.side_effect = [start.replace(hour=10), start, start, start, start.replace(hour=12)]
            self.get(kit="v1.refresh.limited", status=409)
            self.get(kit="v1.refresh.limited")
            self.get(kit="v1.refresh.limited", status=409)

"""Read-only listing proof, against the existing synthetic GitHub transport."""
from pathlib import Path
from contextlib import closing
import json
import sqlite3
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import server
from test_server import listen, request

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/"engine"))
from registry import api, fixture
from registry.github import Refusal
from registry.store import Directory, TTL
from openpool.io import blob_id


class Listing(unittest.TestCase):
    slug = "sample-lab/canvas"
    url = "https://github.com/" + slug
    path = "/studio/listing/" + slug

    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path_db = Path(tmp.name)/"test.db"
        self.source = fixture.Origin()
        self.project = self.source.add(self.slug)
        self.directory = Directory(str(self.path_db), self.source, clock=self.source.clock)
        self.directory.submit(self.url)
        self.gateway = server.Gateway(api.App(self.directory), ROOT/"site", None, refresh_known=True)

    def get(self, status=200):
        with listen(self.gateway) as port:
            code, headers, data = request(port, self.path)
        self.assertEqual(status, code)
        self.assertIn("no-store", headers["Cache-Control"])
        if status != 200:
            self.assertNotIn(b"blob", data)
        return json.loads(data)

    def test_atomic_snapshot_no_refresh(self):
        self.source.now += 1900
        calls = len(self.source.calls)
        db = self.path_db.read_bytes()
        data = self.get()
        self.assertEqual(data, dict(schema=1, slug=self.slug, discovery="unconfigured",
            blob=blob_id(self.project["raw"]), available=2, claimed=None,
            validFor=TTL-1900, asOf="2026-12-29T11:00:00Z"))
        self.assertEqual(len(self.source.calls), calls)
        self.assertEqual(self.path_db.read_bytes(), db)

    def test_recheck_commits_during_read(self):
        with closing(sqlite3.connect(self.path_db)) as conn:
            conn.execute("PRAGMA journal_mode=wal")
        original = self.directory.candidate_data
        old = blob_id(self.project["raw"])
        def interleave(*args):
            self.project["raw"] = b'{"openpool":1,"labels":["docs"]}'
            self.directory.submit(self.url)
            return original(*args)
        with patch.object(self.directory, "candidate_data", side_effect=interleave):
            prior = self.get()
        latest = self.get()
        self.assertEqual((prior["blob"], prior["available"]), (old, 2))
        self.assertEqual((latest["blob"], latest["available"]), (blob_id(self.project["raw"]), 0))

    def test_policy_change_unknown_and_disabled(self):
        self.project["raw"] = b'{"openpool":1,"labels":["docs"]}'
        self.directory.submit(self.url)
        observed = self.get()
        self.assertEqual(observed["blob"], blob_id(self.project["raw"]))
        self.assertEqual(observed["available"], 0)
        self.project["meta"]["has_issues"] = False
        self.directory.submit(self.url)
        self.assertIsNone(self.get()["available"])
        self.project["raw"] = b'{"openpool":1,"enabled":false}'
        with self.assertRaises(Refusal):
            self.directory.submit(self.url)
        self.get(404)

    def test_holds_and_expiry(self):
        d = self.directory
        with d.db() as db:
            rid, head = db.execute("SELECT rid,head FROM projects").fetchone()
        d.attest(self.slug, rid, head, self.source.now, holds={1:self.source.now+8})
        data = self.get()
        self.assertEqual((data["available"], data["claimed"], data["validFor"]), (1, 1, 8))
        self.source.now += 8
        self.assertEqual(self.get()["available"], 2)
        self.source.now += TTL-8
        self.get(404)
        self.source.now = fixture.NOW-1
        self.get(404)

    def test_local_only(self):
        with listen(self.gateway) as port:
            for suffix in ("/extra", ".git", "?q=labels"):
                self.assertEqual(request(port, self.path+suffix)[0], 404)
            for header in ({"Host":"example.invalid"}, {"Origin":"https://example.invalid"},
                           {"Sec-Fetch-Site":"cross-site"}):
                self.assertEqual(request(port, self.path, headers=header)[0], 403)
        self.directory.mode = "fixture"
        self.get(404)

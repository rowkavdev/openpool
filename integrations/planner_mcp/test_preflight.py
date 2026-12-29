"""Private preflight and real stdio parity using the adapter's synthetic fixture."""
import asyncio
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import unittest
from unittest.mock import patch

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import preflight
import server
import test_server as fixture


class Preflight(unittest.TestCase):
    def setUp(self):
        self.host = fixture.Boundary()
        self.addCleanup(self.host.doCleanups)
        self.host.setUp()
        self.host.guard()
        self.args = [str(self.host.folder), str(self.host.store)]

    def state(self):
        return {p.name: (p.stat().st_mtime_ns, p.read_bytes()) for p in self.host.folder.iterdir()}

    def cli(self, expected, args=None):
        before = self.state()
        child = subprocess.run(
            [sys.executable, "-I", "-B", str(HERE/"preflight.py"), *(self.args if args is None else args)],
            cwd=self.host.folder, stdin=subprocess.DEVNULL, capture_output=True, text=True,
            timeout=30, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self.assertEqual(child.stderr, "")
        self.assertEqual(child.returncode, 2 if expected else 0)
        self.assertEqual(child.stdout.strip(), "Held. " + expected if expected else
                         "A fresh local check found an advisory option. No work or spending authorized.")
        self.assertNotRegex(child.stdout, r"[\d/\\#]|example|do-not-share|private-test|weekly")
        self.assertEqual(before, self.state())

    def test_cli_and_stdio(self):
        asyncio.run(self.parity())

    async def parity(self):
        host = self.host
        params = StdioServerParameters(command=sys.executable, cwd=host.folder,
            args=["-I", "-B", str(HERE/"server.py"), *self.args])
        async with asyncio.timeout(120), stdio_client(params) as streams, ClientSession(*streams) as client:
            await client.initialize()
            self.assertEqual([t.name for t in (await client.list_tools()).tools],
                             ["openpool_offer", "openpool_review"])

            async def compare(message):
                await asyncio.to_thread(self.cli, message)
                reply = await client.call_tool("openpool_offer", {})
                self.assertFalse(reply.isError)
                data = reply.structuredContent
                self.assertEqual(json.loads(reply.content[0].text), data)
                if message:
                    self.assertEqual(data, fixture.HELD)
                else:
                    self.assertEqual(data, dict(fixture.OFFERED, offerId=data["offerId"]))
                return data.get("offerId")

            ref = await compare(None)
            # Running a separate human check cannot consume the live offer.
            await asyncio.to_thread(self.cli, None)
            review = await client.call_tool("openpool_review", dict(fixture.PICK, offerId=ref))
            self.assertEqual(review.structuredContent, fixture.SUGGESTED)

            with patch.dict(host.policy, reviewedAt=host.now-600, expiresAt=host.now-1):
                host.save()
                await compare(preflight.CONSENT)
            host.save()
            host.reading(observedAt=host.now-121)
            await compare("Meter reading stale or in the future. Obtain a fresh observation. Never redate it.")
            host.reading()
            host.ledger.unlink()
            await compare("Usage ledger missing. Restore the period ledger. Never assume zero usage.")
            self.assertFalse(host.ledger.exists())

    def test_bad_inputs_never_echo(self):
        self.cli(preflight.USAGE, ["do-not-share"])
        (self.host.folder/"reading.json").write_bytes(b'{"do-not-share":')
        self.cli(preflight.READING)

    def test_distinct_read_only_hints(self):
        host = self.host

        def hint():
            before = self.state()
            with patch("socket.socket", side_effect=AssertionError), \
                    patch("subprocess.Popen", side_effect=AssertionError):
                result = preflight.check_offer(server, *self.args)
            self.assertEqual(before, self.state())
            return result

        self.assertIsNone(hint())
        with patch.dict(host.limits, expiresAt=host.now-1):
            host.save()
            self.assertIn("Allowance expired", hint())
        for edits, message in ((dict(allowed=False), preflight.ALLOWANCE),
                               (dict(limit=host.limits["reserved"]+1), preflight.LIMIT)):
            with patch.dict(host.limits, edits):
                host.save()
                self.assertEqual(hint(), message)
        host.save()
        (host.folder/"reading.json").write_bytes(b"null")
        self.assertEqual(hint(), preflight.READING)
        (host.folder/"reading.json").unlink()
        self.assertEqual(hint(), preflight.READING)
        with patch.dict(host.limits):
            del host.limits["windows"]
            host.save()
            self.assertIsNone(hint())
        host.save()
        for edits in (dict(complete=False), dict(allowed=False), dict(windows={}),
                      dict(observedAt=host.now+600)):
            host.reading(**edits)
            self.assertIn("Meter reading", hint())
        host.reading()
        with patch.dict(host.policy, fixture=True):
            host.save()
            self.assertEqual(hint(), preflight.SAMPLE)
        with patch.dict(host.policy, allowUnknownHolds=False):
            host.save()
            self.assertIn("Hold coverage", hint())
        host.save()
        (host.folder/"approvals.json").unlink()
        self.assertIn("Approvals unavailable", hint())
        host.save()
        host.store.unlink()
        self.assertEqual(hint(), preflight.DIRECTORY)

    def test_unexpected_error_and_import_failure_stay_private(self):
        from io import StringIO
        for error in (RuntimeError, ImportError):
            with patch.object(sys, "argv", ["check", *self.args]), patch.object(sys, "path", sys.path[:]), \
                    patch.object(sys, "stdout", StringIO()) as out, patch.object(sys, "stderr", StringIO()) as err, \
                    patch.object(server, "connect", side_effect=error("do-not-share")):
                self.assertEqual(preflight.main(), 2)
                self.assertTrue(out.getvalue().startswith("Held. "))
                self.assertNotIn("do-not-share", out.getvalue())
                self.assertEqual(err.getvalue(), "")

    def test_wal_does_not_create_sidecars(self):
        with closing(sqlite3.connect(self.host.ledger)) as db:
            self.assertEqual(db.execute("PRAGMA journal_mode=WAL").fetchone(), ("wal",))
        before = self.state()
        self.assertIn("rollback-mode", preflight.check_offer(server, *self.args))
        self.assertEqual(before, self.state())


if __name__ == "__main__":
    unittest.main()

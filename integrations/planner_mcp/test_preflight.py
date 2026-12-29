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
from agentkit import guard, usage


ATTEMPT = dict(run_id="do-not-share-run", source="openai-responses", model="do-not-share-model",
               issue="do-not-share/project#4")
FINAL = dict(run_id=ATTEMPT["run_id"], ended_at="2026-01-04T12:00:00Z",
             counters=dict(input_tokens=90, output_tokens=10, total_tokens=100))


class Preflight(unittest.TestCase):
    def setUp(self):
        self.host = fixture.Boundary()
        self.addCleanup(self.host.doCleanups)
        self.host.setUp()
        self.host.guard()
        self.args = [str(self.host.folder), str(self.host.store)]

    def state(self):
        return {p.name: (p.stat().st_mtime_ns, p.read_bytes()) for p in self.host.folder.iterdir()}

    def cli(self, expected, args=None, *, ledger_note=None):
        before = self.state()
        flags = ["-S"] if args and args[0] == "--ledger" else []
        child = subprocess.run(
            [sys.executable, "-I", "-B", *flags, str(HERE/"preflight.py"), *(self.args if args is None else args)],
            cwd=self.host.folder, stdin=subprocess.DEVNULL, capture_output=True, text=True,
            timeout=30, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self.assertEqual(child.stderr, "")
        self.assertEqual(child.returncode, 2 if expected else 0)
        success = (ledger_note + " No offer checked. No authorization." if ledger_note else
                   "A fresh local check found an advisory option. No work or spending authorized.")
        self.assertEqual(child.stdout.strip(), "Held. " + expected if expected else success)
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

            guard.protect(host.ledger)
            ref = await compare(None)
            guard.register(host.ledger, **ATTEMPT)
            review = await client.call_tool("openpool_review", dict(fixture.PICK, offerId=ref))
            self.assertEqual(review.structuredContent, fixture.HELD)
            await compare(preflight.PENDING)
            self.assertEqual(guard.deliver(host.ledger, **FINAL), "recorded")
            await compare(None)
            self.assertRaises(usage.UsageError, guard.deliver, host.ledger, **dict(FINAL, counters={}))
            await compare(preflight.REPEAT)
            self.assertEqual(guard.deliver(host.ledger, **FINAL), "duplicate")
            await compare(None)
            with self.assertRaisesRegex(usage.UsageError, "run_conflict"):
                guard.deliver(host.ledger, **dict(FINAL, ended_at="2026-01-04T12:00:01Z"))
            await compare(preflight.CONFLICT)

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

    def test_ledger_only_without_sdk_or_other_inputs(self):
        path = self.host.ledger
        args = ["--ledger", str(self.host.folder)]
        for file in self.host.folder.iterdir():
            if file != path:
                file.unlink()
        empty = "No receipts recorded. Verify the period baseline independently."
        ready = "Protected ledger. No open holds. "
        self.cli(None, args, ledger_note="Ordinary ledger. " + empty)
        guard.protect(path)
        self.cli(None, args, ledger_note=ready + empty)
        guard.register(path, **ATTEMPT)
        self.cli(preflight.PENDING, args)
        zero = dict(FINAL, counters=dict(input_tokens=0, output_tokens=0, total_tokens=0))
        self.assertEqual(guard.deliver(path, **zero), "recorded")
        self.cli(None, args, ledger_note=ready + "Validated receipts total zero. Verify coverage independently.")
        guard.register(path, **dict(ATTEMPT, run_id="second"))
        guard.deliver(path, **dict(FINAL, run_id="second"))
        self.cli(None, args, ledger_note=ready + "Receipts recorded. Verify coverage independently.")
        self.cli(preflight.LEDGER_USAGE, ["--ledger", "do-not-share"])
        path.unlink()
        self.cli("Usage ledger missing. Restore the period ledger. Never assume zero usage.", args)

    def test_diagnosis_cannot_release_filtered_usage_or_resolve_conflict(self):
        path = self.host.ledger
        args = ["--ledger", str(self.host.folder)]
        guard.protect(path)
        guard.register(path, **ATTEMPT)
        guard.deliver(path, **FINAL)
        self.assertRaises(usage.UsageError, guard.deliver, path, **dict(FINAL, counters=None))
        self.cli(preflight.REPEAT, args)
        guard.register(path, **dict(ATTEMPT, run_id="second"))
        self.cli(preflight.PENDING, args)
        self.assertRaises(usage.UsageError, guard.deliver, path, **dict(FINAL, ended_at="2026-01-04T12:00:01Z"))
        for _ in range(2):
            self.cli(preflight.CONFLICT, args)
            self.assertEqual(self.host.planner.offer(), [])
            self.assertRaises(usage.UsageError, guard.deliver, path, **FINAL)
            for filters in ({}, dict(issue=fixture.ID, budget=500), dict(since="2026-05-01T00:00:00Z")):
                with self.assertRaisesRegex(usage.UsageError, "receipt_hold"):
                    usage.summary(path, **filters)

    def test_damaged_receipt_and_schema_stay_unknown(self):
        path = self.host.ledger
        args = ["--ledger", str(self.host.folder)]
        guard.protect(path)
        with closing(sqlite3.connect(path)) as db:
            db.execute("INSERT INTO runs VALUES ('do-not-share', '{}')")
            db.commit()
        self.cli(preflight.LEDGER, args)
        with closing(sqlite3.connect(path)) as db:
            db.execute("CREATE TABLE extra(x)")
        self.cli(preflight.LEDGER, args)

    def test_read_only_and_changed_second_look(self):
        guard.protect(self.host.ledger)
        guard.register(self.host.ledger, **ATTEMPT)
        with patch.object(sqlite3, "connect", wraps=sqlite3.connect) as connect:
            self.assertEqual(preflight._ledger_status(self.host.folder), (preflight.PENDING, 2))
            self.assertEqual(connect.call_count, 1)
            self.assertTrue(connect.call_args.args[0].endswith("?mode=ro"))
        with patch.object(preflight, "_ledger_status", return_value=("do-not-share", 0)):
            self.assertEqual(preflight.check_offer(server, *self.args), preflight.LEDGER)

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
        self.cli("Check standalone rollback-mode databases. Never delete journal files.",
                 ["--ledger", str(self.host.folder)])
        self.assertEqual(before, self.state())


if __name__ == "__main__":
    unittest.main()

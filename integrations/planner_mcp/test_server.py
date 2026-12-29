"""Only synthetic state. The integration test starts the fixed stdio adapter via the SDK."""
import asyncio
import json
from pathlib import Path
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
import server
from agentkit import usage
from registry.fixture import Origin
from registry.store import Directory


ID = "example/core#4"
PICK = {"id": ID}
OFFERED = {"status": "offered", "authorized": False, "options": [
    {"id": ID, "scope": "tests", "effort": "medium", "need": 5, "impact": 3,
     "holdCoverage": "unknown"}]}
SUGGESTED = {"status": "suggested", "authorized": False, "id": ID, "holdCoverage": "unknown"}
HELD = {"status": "held", "authorized": False}


class Boundary(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="private-test-")
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name).absolute()
        self.store = self.folder / "directory.sqlite.public"
        self.ledger = self.folder / "period.sqlite"
        self.now = int(time.time())
        usage.initialize(self.ledger)
        self.origin = Origin()
        self.origin.now = self.now
        self.origin.repos["example/core"]["issues"][3]["title"] = "do-not-share-text"
        self.directory = Directory(self.store, self.origin, clock=self.origin.clock)
        self.directory._verify("example/core")
        self.policy = json.loads((ROOT / "examples/selection/public-review.json").read_bytes())["approvals"]
        self.policy.update(reviewedAt=self.now-10, expiresAt=self.now+600)
        self.limits = dict(allowed=True, limit=954321, reserved=12345, expiresAt=self.now+600)
        self.save()
        self.planner = server.connect(self.folder, self.store)
        self.adapter = server.Conversation(self.planner)

    def save(self):
        for name, data in (("approvals", self.policy), ("allowance", self.limits)):
            (self.folder / (name+".json")).write_text(json.dumps(data), encoding="utf8")

    def offer(self):
        self.assertEqual(self.adapter.call(server.OFFER, {}), OFFERED)

    def review(self):
        return self.adapter.call(server.REVIEW, PICK)

    def files(self):
        return {p.name: p.read_bytes() for p in self.folder.iterdir()}

    def test_only_approved_fields_no_writes_or_external_work(self):
        before = self.files()
        with patch("socket.socket", side_effect=AssertionError), \
                patch("subprocess.Popen", side_effect=AssertionError), \
                patch("os.system", side_effect=AssertionError):
            self.offer()
            self.assertEqual(self.review(), SUGGESTED)
            self.assertEqual(self.review(), HELD)
        self.assertEqual(before, self.files())

    def test_invalid_arguments_never_reach_host_as_choices(self):
        with patch.object(self.planner, "review", wraps=self.planner.review) as review:
            for bad in (True, [], {"id": [ID]}, {"id": ID+"\n"}, {"id": ID, "limit": 99},
                        {"id": "example/core#7"}, {"id": "x"*500}, {}):
                self.offer()
                self.assertEqual(self.adapter.call(server.REVIEW, bad), HELD)
                review.assert_called_with(None)
                self.assertEqual(self.review(), HELD)
        self.offer()
        self.assertEqual(self.adapter.call(server.OFFER, {"approvals": self.policy}), HELD)
        self.assertEqual(self.review(), HELD)

    def test_offer_is_session_local(self):
        self.offer()
        other = server.Conversation(server.connect(self.folder, self.store))
        self.assertEqual(other.call(server.REVIEW, PICK), HELD)
        self.assertEqual(self.review(), SUGGESTED)

    def test_disabled_expired_malformed_or_missing_limits(self):
        for change in ({"allowed": False}, {"allowed": 1}, {"expiresAt": self.now},
                       {"reserved": 954321}, {"limit": 13000}, {"extra": True}):
            before = self.limits.copy()
            self.limits.update(change)
            self.save()
            self.assertEqual(self.adapter.call(server.OFFER, {}), HELD)
            self.limits = before
        (self.folder / "allowance.json").unlink()
        self.assertEqual(self.adapter.call(server.OFFER, {}), HELD)

    def test_missing_ledger_is_never_initialized(self):
        self.ledger.unlink()
        self.assertEqual(self.adapter.call(server.OFFER, {}), HELD)
        self.assertFalse(self.ledger.exists())

    def test_crossing_period_end_during_ledger_read_holds(self):
        self.limits["expiresAt"] = self.now + 30
        self.save()
        real = usage.summary
        with patch("server.time.time", return_value=self.now) as clock:
            def slow(*args, **kwargs):
                totals = real(*args, **kwargs)
                clock.return_value = self.now + 30
                return totals

            self.offer()
            with patch.object(usage, "summary", side_effect=slow):
                self.assertEqual(self.review(), HELD)

    def test_swapping_period_does_not_reuse_offer(self):
        self.offer()
        self.limits["expiresAt"] += 1
        self.save()
        self.assertEqual(self.review(), HELD)
        self.assertEqual(self.adapter.call(server.OFFER, {}), HELD)

    def test_directory_withdrawn_or_approval_replaced(self):
        self.offer()
        self.policy["issues"][0]["optIn"] = False
        self.save()
        self.assertEqual(self.review(), HELD)
        self.policy["issues"][0]["optIn"] = True
        self.save()
        self.offer()
        with self.directory.db(True) as db:
            db.execute("UPDATE projects SET visible=0")
        self.assertEqual(self.review(), HELD)

    def test_unknown_coverage_is_opt_in(self):
        self.policy.pop("allowUnknownHolds")
        self.save()
        self.assertEqual(self.adapter.call(server.OFFER, {}), HELD)

    def test_no_host_diagnostics_or_future_fields(self):
        with patch.object(self.planner, "offer", side_effect=RuntimeError("do-not-share-path")):
            self.assertEqual(self.adapter.call(server.OFFER, {}), HELD)
        with patch.object(self.planner, "offer", return_value=[
                dict(OFFERED["options"][0], cost=12345, private="do-not-share")]):
            self.offer()
        with patch.object(self.planner, "review", return_value=dict(
                status="suggested", selected=ID, authorized=True, holdCoverage="known")):
            self.assertEqual(self.review(), HELD)
        with patch.object(self.planner, "offer", return_value=[
                dict(OFFERED["options"][0], scope="do-not-share")]):
            self.assertEqual(self.adapter.call(server.OFFER, {}), HELD)

    def test_reject_relative_or_remote_paths(self):
        for raw in ("relative", "//invalid.invalid/share", r"\\invalid.invalid\share"):
            with self.assertRaises(ValueError):
                server.connect(raw, self.store)
            with self.assertRaises(ValueError):
                server.connect(self.folder, raw)

    def test_official_sdk_stdio(self):
        asyncio.run(self._stdio())

    async def _stdio(self):
        params = StdioServerParameters(
            command=sys.executable, cwd=self.folder,
            args=["-I", "-B", str(HERE / "server.py"), str(self.folder), str(self.store)])
        with tempfile.TemporaryFile(mode="w+") as diagnostics:
            await self._exercise(params, diagnostics)
            diagnostics.seek(0)
            self.assertNotIn("do-not-share", diagnostics.read())

    async def _exercise(self, params, diagnostics):
        async with asyncio.timeout(40):
            async with stdio_client(params, errlog=diagnostics) as (reader, writer):
                async with ClientSession(reader, writer) as client:
                    initialized = await client.initialize()
                    self.assertIsNone(initialized.capabilities.resources)
                    self.assertIsNone(initialized.capabilities.prompts)
                    tools = (await client.list_tools()).tools
                    self.assertEqual([t.name for t in tools], [server.OFFER, server.REVIEW])
                    self.assertEqual(tools[0].inputSchema["properties"], {})
                    self.assertEqual(tools[1].inputSchema["required"], ["id"])
                    for tool in tools:
                        self.assertTrue(tool.annotations.readOnlyHint)
                        self.assertFalse(tool.inputSchema["additionalProperties"])

                    async def call(name, arguments, expected):
                        reply = await client.call_tool(name, arguments)
                        self.assertFalse(reply.isError)
                        self.assertEqual(reply.structuredContent, expected)
                        self.assertEqual(len(reply.content), 1)
                        self.assertEqual(json.loads(reply.content[0].text), expected)
                        for marker in ("do-not-share", "snapshot", "allowance", "reserved",
                                       "receipt", "954321", "12345", self.folder.name):
                            self.assertNotIn(marker, reply.model_dump_json())

                    await call(server.REVIEW, PICK, HELD)
                    await call("unlisted_tool", {"path": "do-not-share"}, HELD)
                    await call(server.OFFER, {"ledger": "do-not-share"}, HELD)
                    await call(server.OFFER, {}, OFFERED)
                    await call(server.REVIEW, PICK, SUGGESTED)
                    await call(server.REVIEW, PICK, HELD)
                    await call(server.OFFER, {}, OFFERED)
                    responses = await asyncio.gather(client.call_tool(server.REVIEW, PICK),
                                                     client.call_tool(server.REVIEW, PICK))
                    self.assertCountEqual([r.structuredContent for r in responses], [HELD, SUGGESTED])
                    await call(server.OFFER, {}, OFFERED)
                    await call(server.REVIEW, {**PICK, "override": "do-not-share"}, HELD)
                    await call(server.REVIEW, PICK, HELD)
                    await call(server.OFFER, {}, OFFERED)
                    self.limits["limit"] -= 1
                    self.save()
                    await call(server.REVIEW, PICK, HELD)
                    await call(server.OFFER, {}, OFFERED)
                    receipt = usage.decode((ROOT/"examples/usage/codex-cli.json").read_bytes())
                    receipt.update(issue=None, model="do-not-share-model", run_id="do-not-share-receipt")
                    usage.record(self.ledger, receipt)
                    await call(server.REVIEW, PICK, HELD)
                    await call(server.OFFER, {}, OFFERED)
                    self.policy["issues"][0]["optIn"] = False
                    self.save()
                    await call(server.REVIEW, PICK, HELD)
                    await call(server.OFFER, {}, HELD)


if __name__ == "__main__":
    unittest.main()

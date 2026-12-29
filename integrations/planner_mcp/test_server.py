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
from agentkit import guard, usage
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
        self.pick = PICK.copy()

    def save(self):
        for name, data in (("approvals", self.policy), ("allowance", self.limits)):
            (self.folder / (name+".json")).write_text(json.dumps(data), encoding="utf8")

    def offer(self):
        data = self.adapter.call(server.OFFER, {})
        ref = data.get("offerId")
        self.assertRegex(ref, r"^[0-9a-f]{32}$")
        self.assertEqual(data, dict(OFFERED, offerId=ref))
        self.pick = dict(PICK, offerId=ref)
        return self.pick.copy()

    def review(self):
        return self.adapter.call(server.REVIEW, self.pick)

    def files(self):
        return {p.name: p.read_bytes() for p in self.folder.iterdir()}

    def guard(self):
        self.limits["windows"] = {
            "weekly": {"resetsAt": self.now + 800, "ceiling": 47},
            "session": {"resetsAt": self.now + 600, "ceiling": 100}}
        self.save()
        self.sample = dict(observedAt=self.now, allowed=True, complete=True, windows={
            name: dict(resetsAt=rule["resetsAt"], used=40)
            for name, rule in self.limits["windows"].items()})
        self.reading()

    def reading(self, **changes):
        (self.folder / "reading.json").write_text(json.dumps({**self.sample, **changes}), encoding="utf8")

    def held(self):
        self.assertEqual(self.adapter.call(server.OFFER, {}), HELD)

    def test_only_exact_readings_and_independent_token_check(self):
        self.guard()
        windows = self.sample["windows"]
        for change in (dict(allowed=False), dict(complete=False), dict(complete=1), dict(allowed=1),
                       dict(extra=True), dict(observedAt=True), dict(windows=None),
                       dict(windows={"weekly": windows["weekly"]}), dict(windows=dict(windows, day={})),
                       *(dict(windows=dict(windows, weekly=dict(windows["weekly"], **bad)))
                         for bad in (dict(used=True), dict(used=40.0), dict(used=-1), dict(used=101),
                                     dict(resetsAt=self.now+801), dict(unknown=0)))):
            with self.subTest(change=change):
                self.reading(**change)
                self.held()
        self.reading()
        self.limits["limit"] = self.limits["reserved"] + 1
        self.save()
        self.held()
        self.limits["limit"] = 954321
        self.save()
        before = self.files()
        self.offer()
        self.assertEqual(self.review(), SUGGESTED)
        self.assertEqual(before, self.files())

    def test_invalid_first_rules_cannot_be_replaced_with_token_only(self):
        self.guard()
        valid = self.limits.pop("windows")
        for bad in (None, {}, [], {"day": valid["weekly"]}, {"weekly": {}},
                    *({"weekly": dict(valid["weekly"], **change)} for change in (
                        dict(ceiling=0), dict(ceiling=101), dict(ceiling=True), dict(ceiling=1.0),
                        dict(resetsAt=self.now+599), dict(resetsAt=True), dict(extra=True)))):
            with self.subTest(bad=bad):
                self.adapter = server.Conversation(server.connect(self.folder, self.store))
                self.limits["windows"] = bad
                self.save()
                self.held()
                del self.limits["windows"]
                self.save()
                self.held()

    def test_pin_on_missing_first_reading_and_keep_original_rules(self):
        self.guard()
        (self.folder / "reading.json").unlink()
        self.held()
        windows = self.limits.pop("windows")
        self.save()
        self.held()
        self.limits["windows"] = windows
        self.reading()
        self.save()
        self.offer()
        windows["weekly"]["ceiling"] += 1
        self.save()
        self.assertEqual(self.review(), HELD)
        windows["weekly"]["ceiling"] -= 1
        windows["weekly"]["resetsAt"] += 1
        self.sample["windows"]["weekly"]["resetsAt"] += 1
        self.save()
        self.reading()
        self.held()

    def test_no_switch_from_token_only_mid_conversation(self):
        self.offer()
        self.guard()
        self.assertEqual(self.review(), HELD)
        self.held()

    def test_token_only_ignores_reading_and_can_enable_disabled_example(self):
        (self.folder / "reading.json").write_bytes(b"invalid")
        self.limits.update(allowed=False, expiresAt=0)
        self.save()
        self.held()
        self.limits.update(allowed=True, expiresAt=self.now+600)
        self.save()
        self.offer()
        self.assertEqual(self.review(), SUGGESTED)

    def test_one_window_and_expired_first_allowance_cannot_roll(self):
        self.guard()
        del self.limits["windows"]["session"]
        del self.sample["windows"]["session"]
        self.reading()
        self.limits["expiresAt"] = self.now
        self.save()
        self.held()
        self.limits["expiresAt"] += 600
        self.save()
        self.held()
        self.adapter = server.Conversation(server.connect(self.folder, self.store))
        self.offer()
        self.assertEqual(self.review(), SUGGESTED)

    def test_denied_reading_still_prevents_counter_and_time_rollback(self):
        self.guard()
        self.reading(allowed=False)
        self.held()
        self.reading(observedAt=self.now-1)
        self.held()
        self.sample["windows"]["session"]["used"] -= 1
        self.reading()
        self.held()
        self.sample["windows"]["session"]["used"] = 100
        self.reading()
        self.held()
        self.sample["windows"]["session"]["used"] = 99
        self.reading()
        self.held()

    def test_stale_during_ledger_read_recovers_with_new_sample(self):
        self.guard()
        real = usage.summary
        with patch("server.time.time", return_value=self.now) as clock:
            def slow(*args, **kwargs):
                result = real(*args, **kwargs)
                clock.return_value += 1
                return result

            self.reading(observedAt=self.now-120)
            self.offer()
            with patch.object(usage, "summary", side_effect=slow):
                self.assertEqual(self.review(), HELD)
            self.held()
            self.reading()
            self.offer()
            self.reading(observedAt=self.now+2)
            self.assertEqual(self.review(), HELD)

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
                if type(bad) is dict:
                    bad["offerId"] = self.pick["offerId"]
                self.assertEqual(self.adapter.call(server.REVIEW, bad), HELD)
                review.assert_called_with(None)
                self.assertEqual(self.review(), HELD)
        self.offer()
        self.assertEqual(self.adapter.call(server.OFFER, {"approvals": self.policy}), HELD)
        self.assertEqual(self.review(), HELD)

    def test_offer_is_session_local(self):
        self.offer()
        other = server.Conversation(server.connect(self.folder, self.store))
        self.assertEqual(other.call(server.REVIEW, self.pick), HELD)
        self.assertEqual(self.review(), SUGGESTED)

    def test_identical_new_shortlist_does_not_accept_an_old_reply(self):
        delayed = self.offer()
        current = self.offer()
        self.assertNotEqual(delayed["offerId"], current["offerId"])
        with patch.object(self.planner, "review", wraps=self.planner.review) as review:
            self.assertEqual(self.adapter.call(server.REVIEW, delayed), HELD)
            review.assert_called_once_with(None)
        self.assertEqual(self.review(), HELD)
        self.offer()
        self.assertEqual(self.review(), SUGGESTED)

    def test_two_live_conversations_cannot_swap_the_same_issue(self):
        a = self.offer()
        other = server.Conversation(server.connect(self.folder, self.store))
        b = other.call(server.OFFER, {})
        self.assertEqual(b["options"], OFFERED["options"])
        self.assertNotEqual(a["offerId"], b["offerId"])
        self.assertEqual(other.call(server.REVIEW, a), HELD)
        self.assertEqual(self.review(), SUGGESTED)

    def test_missing_malformed_or_extra_offer_fields_consume_the_attempt(self):
        for value in (None, True, [], {}, "", 1, "0"*32, "a"*500):
            with self.subTest(value=value):
                self.offer()
                self.assertEqual(self.adapter.call(server.REVIEW, dict(PICK, offerId=value)), HELD)
                self.assertEqual(self.review(), HELD)
        self.offer()
        self.assertEqual(self.adapter.call(server.REVIEW, PICK), HELD)
        self.assertEqual(self.review(), HELD)
        arg = self.offer()
        self.assertEqual(self.adapter.call(server.REVIEW, dict(arg, note="do-not-share")), HELD)
        self.assertEqual(self.review(), HELD)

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

    def test_guarded_sdk_stdio(self):
        self.guard()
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
                    self.assertEqual(initialized.serverInfo.version, "2.0.0")
                    self.assertIsNone(initialized.capabilities.resources)
                    self.assertIsNone(initialized.capabilities.prompts)
                    tools = (await client.list_tools()).tools
                    self.assertEqual([t.name for t in tools], [server.OFFER, server.REVIEW])
                    self.assertEqual(tools[0].inputSchema["properties"], {})
                    self.assertEqual(tools[1].inputSchema["required"], ["id", "offerId"])
                    for tool in tools:
                        self.assertTrue(tool.annotations.readOnlyHint)
                        self.assertFalse(tool.inputSchema["additionalProperties"])

                    pick = PICK.copy()

                    async def call(name, arguments, expected):
                        reply = await client.call_tool(name, arguments)
                        self.assertFalse(reply.isError)
                        ref = None
                        if expected is OFFERED:
                            ref = reply.structuredContent.get("offerId")
                            self.assertRegex(ref, r"^[0-9a-f]{32}$")
                            self.assertNotEqual(pick.get("offerId"), ref)
                            pick["offerId"] = ref
                            expected = dict(OFFERED, offerId=ref)
                        self.assertEqual(reply.structuredContent, expected)
                        self.assertEqual(len(reply.content), 1)
                        self.assertEqual(json.loads(reply.content[0].text), expected)
                        wire = reply.model_dump_json()
                        if ref:
                            wire = wire.replace(ref, "")
                        for marker in ("do-not-share", "snapshot", "allowance", "reserved",
                                       "receipt", "954321", "12345", "weekly", "observedAt",
                                       "ceiling", "resetsAt", self.folder.name):
                            self.assertNotIn(marker, wire)

                    # Same issue, different offers, including an ID-only v1 reply.
                    await call(server.OFFER, {}, OFFERED)
                    earlier = pick.copy()
                    await call(server.OFFER, {}, OFFERED)
                    await call(server.REVIEW, earlier, HELD)
                    await call(server.REVIEW, pick, HELD)
                    await call(server.OFFER, {}, OFFERED)
                    await call(server.REVIEW, PICK, HELD)
                    await call(server.REVIEW, pick, HELD)
                    if "windows" in self.limits:
                        self.reading(complete=False)
                        await call(server.OFFER, {}, HELD)
                        self.reading()
                        await call(server.OFFER, {}, OFFERED)
                        self.sample["windows"]["weekly"]["used"] = 46
                        self.reading()
                        await call(server.REVIEW, pick, SUGGESTED)
                        await call(server.OFFER, {}, OFFERED)
                        self.sample["windows"]["weekly"]["used"] = 47
                        self.reading()
                        await call(server.REVIEW, pick, HELD)
                        await call(server.OFFER, {}, HELD)
                        del self.limits["windows"]
                        self.save()
                        await call(server.OFFER, {}, HELD)
                        return

                    await call(server.REVIEW, pick, HELD)
                    await call("unlisted_tool", {"path": "do-not-share"}, HELD)
                    await call(server.OFFER, {"ledger": "do-not-share"}, HELD)
                    await call(server.OFFER, {}, OFFERED)
                    await call(server.REVIEW, pick, SUGGESTED)
                    await call(server.REVIEW, pick, HELD)
                    await call(server.OFFER, {}, OFFERED)
                    responses = await asyncio.gather(client.call_tool(server.REVIEW, pick),
                                                     client.call_tool(server.REVIEW, pick))
                    self.assertCountEqual([r.structuredContent for r in responses], [HELD, SUGGESTED])
                    await call(server.OFFER, {}, OFFERED)
                    await call(server.REVIEW, {**pick, "override": "do-not-share"}, HELD)
                    await call(server.REVIEW, pick, HELD)
                    await call(server.OFFER, {}, OFFERED)
                    self.limits["limit"] -= 1
                    self.save()
                    await call(server.REVIEW, pick, HELD)
                    await call(server.OFFER, {}, OFFERED)
                    receipt = usage.decode((ROOT/"examples/usage/codex-cli.json").read_bytes())
                    receipt.update(issue=None, model="do-not-share-model", run_id="do-not-share-receipt")
                    usage.record(self.ledger, receipt)
                    await call(server.REVIEW, pick, HELD)
                    await call(server.OFFER, {}, OFFERED)
                    guard.protect(self.ledger)
                    attempt = dict(source="openai-responses", run_id="do-not-share-id",
                                   model="do-not-share-model", issue=None)
                    guard.register(self.ledger, **attempt)
                    await call(server.REVIEW, pick, HELD)
                    await call(server.OFFER, {}, HELD)
                    counters = dict(input_tokens=8, output_tokens=2, total_tokens=10)
                    final = dict(run_id=attempt["run_id"], counters=counters, ended_at="2026-01-02T10:00:00Z")
                    guard.deliver(self.ledger, **final)
                    await call(server.OFFER, {}, OFFERED)
                    self.policy["issues"][0]["optIn"] = False
                    self.save()
                    await call(server.REVIEW, pick, HELD)
                    await call(server.OFFER, {}, HELD)
                    self.policy["issues"][0]["optIn"] = True
                    self.save()
                    await call(server.OFFER, {}, OFFERED)
                    with self.assertRaisesRegex(usage.UsageError, "run_conflict"):
                        guard.deliver(self.ledger, **dict(final, ended_at="2026-01-02T10:00:01Z"))
                    await call(server.REVIEW, pick, HELD)
                    await call(server.OFFER, {}, HELD)


if __name__ == "__main__":
    unittest.main()

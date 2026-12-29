"""Offline integration checks for a protected local period."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT), str(ROOT / "engine")]
from agentkit import guard, usage
from integrations.codex_usage.turn import finish


BASE = dict(input_tokens=1000, cached_input_tokens=750, cache_write_input_tokens=10,
            output_tokens=200, reasoning_output_tokens=100)
APP = dict(inputTokens=4700, cachedInputTokens=0, cacheWriteInputTokens=0,
           outputTokens=300, reasoningOutputTokens=10, totalTokens=5000)
END = "2026-01-01T10:00:00Z"


def raw(obj):
    return json.dumps(obj, separators=(",", ":")).encode()


def event(counters=BASE):
    return raw({"type": "turn.completed", "usage": counters})


class TurnTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.path = self.root / "period.sqlite"
        usage.initialize(self.path)
        guard.protect(self.path)
        self.register("one")

    def register(self, key, source="codex-cli"):
        guard.register(self.path, run_id=key, source=source, model="example-a",
                       issue="example/core#7", effort="high")

    def send(self, data=event(), *, key="one", confirmed=True, ended=END):
        return finish(self.path, run_id=key, ended_at=ended, completion=data,
                      verified_single_turn=confirmed)

    def held(self, state="waiting", expect_runs=0):
        with self.assertRaisesRegex(usage.UsageError, "^receipt_hold$"):
            usage.summary(self.path)
        self.assertEqual(guard.outstanding(self.path), {"one": state})
        with closing(sqlite3.connect(self.path)) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM runs").fetchone()[0], expect_runs)

    def test_record_only_after_terminal_confirmation(self):
        self.held()
        result = self.send()
        counts = dict(input=1000, output=200, total=1200, cached=750, cache_write=10, reasoning=100)
        self.assertEqual(result, dict(status="recorded", added=1200, counts=counts))
        self.assertEqual(self.send(), dict(status="duplicate", added=0, counts=counts))
        report = usage.summary(self.path, by_model=True)
        self.assertEqual((report["runs"], report["counts"]), (1, counts))
        self.assertEqual(report["by_model"][0]["effort"], "high")
        self.assertIsNone(report["remaining"])

    def test_repeated_app_snapshots_and_internal_responses_never_settle(self):
        last = {**APP, "inputTokens": 600, "totalTokens": 900}
        update = {"method": "thread/tokenUsage/updated", "params": {
            "threadId": "example", "turnId": "one",
            "tokenUsage": {"total": APP, "last": last, "modelContextWindow": None}}}
        terminal = {"method": "turn/completed", "params": {
            "threadId": "example", "turn": {"id": "one", "status": "completed"}}}
        response = {"method": "rawResponse/completed", "params": {
            "threadId": "example", "turnId": "one", "responseId": "part",
            "usage": last, "usageMetadata": None}}
        for data in (raw(update), raw(update), raw(response), raw(terminal),
                     raw(APP), raw(last), event(APP), event(last), raw(BASE)):
            with self.assertRaises(usage.UsageError):
                self.send(data)
            self.held()
        self.assertEqual(self.send()["added"], 1200)

    def test_host_cannot_skip_the_single_turn_check(self):
        for flag in (False, None, 1, "true"):
            with self.assertRaises(usage.UsageError):
                self.send(confirmed=flag)
            self.held()

    def test_reject_partial_ambiguous_or_unrelated_events(self):
        marker = "excluded-marker"
        bad = [None, b"", b"\xff", event().decode(), event()*2, event().ljust(16385),
               event().replace(b'"type"', b'"type":"turn.completed","type"'),
               event().replace(b"1000", b'1000,"input_tokens":1000'),
               event().replace(b"1000", b'1e3'), event().replace(b"1000", b'NaN'),
               event(None), event({}), event(dict(input_tokens=2, output_tokens=1)),
               event(dict(BASE, total_tokens=1200)), event(dict(BASE, text=marker)),
               raw(dict(type="turn.completed", usage=BASE, message=marker)),
               raw(dict(type="turn.failed", usage=BASE)), raw(dict(type="turn.started", usage=BASE))]
        for key in ("input_tokens", "output_tokens", "cached_input_tokens"):
            bad.append(event({k: v for k, v in BASE.items() if k != key}))
        for item in bad:
            with self.assertRaisesRegex(usage.UsageError, "^invalid_usage$"):
                self.send(item)
            self.held()
        self.assertNotIn(marker.encode(), self.path.read_bytes())

    def test_invalid_counter_bounds(self):
        for updates in [
            dict(cached_input_tokens=991), dict(cached_input_tokens=None),
            dict(input_tokens=2**53-1), dict(output_tokens=0), dict(output_tokens=False),
            dict(reasoning_output_tokens=201), dict(cache_write_input_tokens=-1)
        ]:
            with self.assertRaises(usage.UsageError):
                self.send(event(dict(BASE, **updates)))
            self.held()

    def test_measured_zero_and_missing_optional_subsets_are_distinct(self):
        data = event(dict(input_tokens=0, cached_input_tokens=0, output_tokens=0))
        self.assertEqual(self.send(data)["counts"],
                         dict(input=0, output=0, total=0, cached=0, cache_write=None, reasoning=None))
        self.assertEqual(usage.summary(self.path)["runs"], 1)

    def test_bad_redelivery_restores_hold_until_verified_again(self):
        self.send()
        with self.assertRaises(usage.UsageError):
            self.send(event(APP))
        self.held(expect_runs=1)
        self.assertEqual(self.send()["status"], "duplicate")
        self.assertEqual(usage.summary(self.path)["runs"], 1)

    def test_conflicting_final_never_replaces_committed_counts(self):
        self.send()
        for delivery in (event(dict(BASE, input_tokens=1100)), event()):
            with self.assertRaisesRegex(usage.UsageError, "^run_conflict$"):
                self.send(delivery)
            self.held("conflict", 1)

    def test_concurrent_replays_credit_once(self):
        with ThreadPoolExecutor(max_workers=3) as pool:
            reports = list(pool.map(lambda _: self.send(), range(6)))
        self.assertEqual(sum(x["added"] for x in reports), 1200)
        self.assertEqual(usage.summary(self.path)["runs"], 1)

    def test_out_of_order_turns_are_independent(self):
        self.register("two")
        second = event(dict(input_tokens=200, cached_input_tokens=0, output_tokens=20))
        self.assertEqual(self.send(second, key="two")["counts"]["total"], 220)
        self.held(expect_runs=1)
        self.assertEqual(self.send()["counts"]["total"], 1200)
        self.assertEqual(usage.summary(self.path)["counts"]["total"], 1420)
        with self.assertRaisesRegex(usage.UsageError, "^attempt_reused$"):
            self.register("one")

    def test_wrong_source_or_unknown_attempt(self):
        for key in ("openai-responses", "anthropic-messages", "codex-app"):
            self.register(key, source=key)
            with self.assertRaises(usage.UsageError):
                self.send(key=key)
        with self.assertRaisesRegex(usage.UsageError, "^unknown_attempt$"):
            self.send(key="unknown")
        self.assertEqual(len(guard.outstanding(self.path)), 4)

    def test_missing_or_ordinary_ledger_is_never_created_or_upgraded(self):
        self.path = self.root / "missing.sqlite"
        with self.assertRaises(usage.UsageError):
            self.send()
        self.assertFalse(self.path.exists())
        usage.initialize(self.path)
        with self.assertRaisesRegex(usage.UsageError, "^unprotected_ledger$"):
            self.send()
        self.assertEqual(usage.summary(self.path)["runs"], 0)


if __name__ == "__main__":
    unittest.main()

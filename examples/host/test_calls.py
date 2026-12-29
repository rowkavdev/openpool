"""Offline integration checks using the real planner, selector, receipt adapter and ledger."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
from demo import ROOT, Calls, demo, sample
from agentkit import selection, usage
from agentkit.planner import Planner
from registry import fixture

A, B = "example/core#4", "example/core#5"
END = "2026-12-29T11:00:00Z"
COUNTERS = dict(input_tokens=800, output_tokens=100, total_tokens=900,
                output_tokens_details=dict(reasoning_tokens=60))


class Host(unittest.TestCase):
    def setUp(self):
        for target in ("socket.socket", "socket.getaddrinfo", "subprocess.Popen", "os.system"):
            self.enterContext(patch(target, side_effect=AssertionError("offline only")))
        self.folder = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.ledger, self.budget, self.calls, self.host = sample(self.folder)

    def choose(self, issue=A):
        self.assertIn(issue, [row["id"] for row in self.host.offer()])
        result = self.host.review(issue)
        self.assertEqual(result["status"], "suggested")
        self.assertFalse(result["authorized"])
        return result

    def bind(self, suggestion, rid="call-1", issue=A, **meta):
        return self.calls.expect(suggestion, host_issue=issue, run_id=rid,
                                 source="openai-responses", model="model-a", **meta)

    def test_decision_is_separate_and_not_mutable_callback_metadata(self):
        result = self.choose()
        for value, decision in ((result, None), (result, B), (dict(result, authorized=True), A),
                                (dict(result, status="held"), A), (self.host.review(A), A)):
            with self.assertRaises(ValueError):
                self.bind(value, issue=decision)
        self.assertEqual(usage.summary(self.ledger)["runs"], 0)
        finish = self.bind(result)
        result["selected"] = B
        with self.assertRaises(TypeError):
            finish(counters=COUNTERS, ended_at=END, issue=B)
        self.assertEqual(finish(counters=COUNTERS, ended_at=END), "recorded")
        report = usage.summary(self.ledger, by_issue=True)
        self.assertEqual(report["by_issue"][0]["issue"], A)
        self.assertIsNone(report["by_model"][0]["effort"])
        self.assertEqual(report["counts"]["reasoning"], 60)

    def test_callback_retry_does_not_create_a_new_attempt_or_log_a_prompt(self):
        result = self.choose()
        finish = self.bind(result)
        self.assertEqual(finish(counters=COUNTERS, ended_at=END), "recorded")
        with self.assertRaises(ValueError):
            self.bind(result)
        with self.assertRaises(usage.UsageError):
            finish(counters=dict(COUNTERS, prompt="do-not-store"), ended_at=END)
        self.assertEqual(self.host.offer(), [])
        self.assertEqual(finish(counters=COUNTERS, ended_at=END), "duplicate")
        self.assertEqual(len(self.host.offer()), 3)
        self.assertNotIn(b"do-not-store", self.ledger.read_bytes())

    def test_gap_before_and_after_registration_and_corrected_final(self):
        # Without pending-call knowledge even the real ledger still looks unchanged.
        original = Planner(ledger=self.ledger, allowance=lambda: self.budget,
                           directory=fixture.make_app(self.folder/"directory.sqlite"),
                           approvals=lambda: selection.loads((ROOT/"examples/selection/approvals.json").read_bytes()),
                           clock=lambda: fixture.NOW)
        finish = self.bind(self.choose(), effort="high")
        self.assertEqual(len(original.offer()), 4)
        self.assertEqual(self.host.offer(), [])
        for bad in (None, {}, dict(COUNTERS, total_tokens=0), dict(COUNTERS, output_tokens=True),
                    dict(COUNTERS, text="never-save-this")):
            with self.assertRaises(usage.UsageError):
                finish(counters=bad, ended_at=END)
            self.assertEqual(self.host.offer(), [])
        self.assertEqual(usage.summary(self.ledger)["runs"], 0)
        self.assertEqual(finish(counters=COUNTERS, ended_at=END), "recorded")
        self.assertEqual(len(self.host.offer()), 3)
        self.assertEqual(usage.summary(self.ledger, by_model=True)["by_model"][0]["effort"], "high")
        self.assertNotIn(b"never-save-this", self.ledger.read_bytes())

    def test_concurrent_redelivery_distinct_calls_and_retry(self):
        a, b = self.choose(), self.choose(B)
        first = self.bind(a)
        other = self.bind(b, "call-2", B)
        # Separate billable retry for the same issue, with a distinct stable ID.
        retry = self.bind(a, "call-3")
        with self.assertRaises(ValueError):
            self.bind(b, "call-1", B)
        self.assertEqual(other(counters=COUNTERS, ended_at=END), "recorded")
        self.assertEqual(self.host.offer(), [])
        with ThreadPoolExecutor(max_workers=6) as pool:
            deliveries = [pool.submit(fn, counters=COUNTERS, ended_at=END)
                          for fn in [retry, first, other] * 4]
            statuses = [task.result() for task in deliveries]
        self.assertEqual((statuses.count("recorded"), statuses.count("duplicate")), (2, 10))
        self.assertEqual(usage.summary(self.ledger, issue=A)["counts"]["total"], 1800)
        self.assertEqual(usage.summary(self.ledger, issue=B)["counts"]["total"], 900)
        self.assertEqual(self.host.offer(), [])  # Only 550 left after reserve.
        self.assertEqual(self.host.last_reason, "no_eligible_issue")

    def test_conflict_cannot_be_cleared_by_another_redelivery(self):
        finish = self.bind(self.choose())
        self.assertEqual(finish(counters=COUNTERS, ended_at=END), "recorded")
        for changed, stamp in ((dict(COUNTERS, input_tokens=801, total_tokens=901), END),
                               (COUNTERS, "2026-12-29T11:00:02Z")):
            with self.assertRaisesRegex(usage.UsageError, "run_conflict"):
                finish(counters=changed, ended_at=stamp)
        self.assertEqual(finish(counters=COUNTERS, ended_at=END), "duplicate")
        self.assertEqual(usage.summary(self.ledger)["counts"]["total"], 900)
        self.assertEqual(self.host.offer(), [])

    def test_missing_ledger_is_not_recreated(self):
        finish = self.bind(self.choose())
        self.ledger.unlink()
        with self.assertRaises(usage.UsageError):
            finish(counters=COUNTERS, ended_at=END)
        self.assertFalse(self.ledger.exists())
        self.assertEqual(self.host.offer(), [])

    def test_shared_gap_across_conversations_and_independent_host_cutoff(self):
        current = self.budget
        self.calls = Calls(self.ledger, lambda: current)
        app = fixture.make_app(self.folder/"directory.sqlite")
        policy = ROOT/"examples/selection/approvals.json"

        def conversation():
            return self.calls.planner(directory=app, clock=lambda: fixture.NOW,
                                      approvals=lambda: selection.loads(policy.read_bytes()))

        self.host, other = conversation(), conversation()
        finish = self.bind(self.choose())
        self.assertEqual(other.offer(), [])
        finish(counters=COUNTERS, ended_at=END)
        self.assertEqual(len(other.offer()), 3)
        current = None  # Independent host check no longer permits suggestions.
        self.assertEqual(other.review(A)["status"], "held")
        self.assertEqual(self.host.offer(), [])

    def test_racing_conflict_records_only_one_observation_and_holds(self):
        finish = self.bind(self.choose())
        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(finish, counters=dict(COUNTERS, input_tokens=i, total_tokens=i+100),
                                   ended_at=END) for i in (800, 801)]
        outcomes = [str(f.exception()) if f.exception() else f.result() for f in futures]
        self.assertCountEqual(outcomes, ["recorded", "run_conflict"])
        self.assertEqual(usage.summary(self.ledger)["runs"], 1)
        self.assertEqual(self.host.offer(), [])

    def test_receipt_invalidates_an_older_offer_even_if_the_issue_still_fits(self):
        a = self.choose()
        self.host.offer()
        self.bind(a)(counters=COUNTERS, ended_at=END)
        self.assertEqual(self.host.review(A)["status"], "held")
        self.assertEqual(self.choose()["selected"], A)

    def test_bad_metadata_fails_before_the_host_has_a_pending_attempt(self):
        choice = self.choose()
        for bad in (dict(run_id="call 1"), dict(run_id="a"*65), dict(run_id=[]),
                    dict(model="unsafe/name"), dict(model="ghp_example"), dict(effort="wrong"),
                    dict(source="codex-app"), dict(source=None)):
            data = dict(run_id="safe-1", model="model-a", source="openai-responses")
            data.update(bad)
            with self.assertRaisesRegex(usage.UsageError, "^invalid_usage$"):
                self.calls.expect(choice, host_issue=A, **data)
        self.assertEqual(usage.summary(self.ledger)["runs"], 0)
        self.assertTrue(self.host.offer())
        self.assertEqual(self.bind(self.choose(), rid="safe-1")(counters=COUNTERS, ended_at=END), "recorded")

    def test_restarted_host_rejects_old_id_but_original_delivery_can_retry(self):
        suggestion = self.choose()
        finish = self.bind(suggestion)
        self.assertEqual(finish(counters=COUNTERS, ended_at=END), "recorded")
        self.calls = Calls(self.ledger, lambda: self.budget)
        with self.assertRaisesRegex(usage.UsageError, "^attempt_reused$"):
            self.bind(suggestion)
        self.assertEqual(finish(counters=COUNTERS, ended_at=END), "duplicate")
        self.assertEqual(usage.summary(self.ledger)["runs"], 1)

    def test_missing_ledger_blocks_new_registration(self):
        suggestion = self.choose()
        self.ledger.unlink()
        with self.assertRaises(usage.UsageError):
            self.bind(suggestion)
        self.assertFalse(self.ledger.exists())

    def test_demo(self):
        fresh = self.folder/"demo"
        fresh.mkdir()
        output = StringIO()
        with redirect_stdout(output):
            report = demo(fresh)
        published = usage.decode((ROOT/"examples/host/sample-summary.json").read_bytes())
        self.assertEqual(report, published)
        self.assertEqual((report["runs"], report["known"]["total"], report["remaining"]), (3, 2750, 500))
        lines = output.getvalue().splitlines()
        self.assertEqual([line.split("| ")[-1] for line in lines[1:4]],
                         ["remaining 2350", "remaining 1150", "remaining 500"])
        self.assertEqual(lines[-1], "Usage per issue {'example/core#4': 2100, 'example/core#5': 650}")


if __name__ == "__main__":
    unittest.main()

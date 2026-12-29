"""Exercise the full local path. All clocks, issues and counters are fictional."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, redirect_stdout
from copy import deepcopy
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from agentkit import selection, usage
from agentkit.__main__ import demo
from agentkit.planner import Allowance, Planner
from registry import fixture

EXAMPLES = Path(__file__).resolve().parents[2] / "examples"
CORE = "example/core#3"


class PlannerTests(unittest.TestCase):
    def setUp(self):
        ctx = ExitStack()
        self.addCleanup(ctx.close)
        self.root = Path(ctx.enter_context(TemporaryDirectory()))
        for name in ("socket.getaddrinfo", "socket.socket", "subprocess.Popen", "os.system"):
            ctx.enter_context(patch(name, side_effect=AssertionError("offline only")))
        self.ledger = self.root / "usage.sqlite"
        usage.initialize(self.ledger)
        self.allowance = Allowance(4000, allowed=True)
        self.policy = selection.loads((EXAMPLES / "selection/approvals.json").read_bytes())
        self.receipt = usage.decode((EXAMPLES / "usage/codex-cli.json").read_bytes())
        self.now = fixture.NOW
        self.app = fixture.make_app(self.root / "directory.sqlite")
        self.planner = Planner(ledger=self.ledger, directory=self.app, approvals=lambda: self.policy,
                               allowance=lambda: self.allowance, clock=lambda: self.now)

    def check_hold(self, result, reason):
        self.assertEqual(result["status"], "held")
        self.assertFalse(result["authorized"])
        self.assertEqual(result["reason"], reason)
        self.assertIsNone(result["selected"])
        self.assertFalse(result["shortlist"])

    def test_all_strategies_and_manual(self):
        self.assertEqual(self.planner.manual(CORE)["selected"], CORE)
        winners = [self.planner.automatic(name)["selected"] for name in selection.STRATEGIES]
        self.assertEqual(winners, [CORE, "example/core#4", "example/core#5", "example/core#6", "example/tools#2"])
        self.check_hold(self.planner.manual(None), "invalid_input")
        self.check_hold(self.planner.manual("example/core#7"), "not_offered")
        self.check_hold(self.planner.automatic("fast"), "invalid_strategy")

    def test_fresh_recheck_and_one_shot(self):
        with patch.object(self.app, "request", wraps=self.app.request) as request:
            options = self.planner.offer()
            self.assertEqual(len(options), 5)
            self.assertEqual(set(options[0]), {"id", "scope", "effort", "need", "impact", "holdCoverage"})
            options[0]["id"] = "another/owner#1"
            self.now += 20
            result = self.planner.review(CORE)
            self.assertEqual(result["selected"], CORE)
            self.assertFalse(result["authorized"])
            self.assertEqual(result["snapshot"]["until"], fixture.NOW + 120)
            self.assertEqual(request.call_count, 4)
            self.assertTrue(all(call.args[0] == "GET" for call in request.call_args_list))
        self.check_hold(self.planner.review(CORE), "no_offer")

    def test_malformed_or_unlisted_replies_consume_offer_before_callbacks(self):
        for reply in (True, None, [CORE], {"id": CORE}, CORE + "\n", CORE + " " * 1000, "example/core#8"):
            self.planner.offer()
            with patch.object(self.app, "request") as request:
                self.check_hold(self.planner.review(reply), "not_offered")
                request.assert_not_called()
            self.check_hold(self.planner.review(CORE), "no_offer")

    def test_replacing_offer_with_manual_review_revokes_it(self):
        self.planner.offer()
        self.planner.manual("example/core#4")
        self.check_hold(self.planner.review(CORE), "no_offer")

    def test_two_workers_cannot_review_one_offer_twice(self):
        self.planner.offer()
        with ThreadPoolExecutor(max_workers=2) as executor:
            rows = list(executor.map(self.planner.review, [CORE, CORE]))
        self.assertEqual(sorted(row["status"] for row in rows), ["held", "suggested"])

    def test_unattributed_turn_reduces_budget_even_if_pick_still_fits(self):
        self.planner.offer()
        self.receipt["issue"] = None
        usage.record(self.ledger, self.receipt)
        self.check_hold(self.planner.review(CORE), "changed_selection")
        self.assertEqual(self.planner.manual(CORE)["selected"], CORE)
        self.check_hold(self.planner.manual("example/core#6"), "not_offered")

    def test_reinitializing_and_reimporting_cannot_refund_or_double_count(self):
        usage.record(self.ledger, self.receipt)
        self.planner.offer()
        usage.initialize(self.ledger)
        self.assertEqual(usage.record(self.ledger, self.receipt), "duplicate")
        self.assertEqual(usage.summary(self.ledger)["counts"]["total"], 1200)
        self.assertEqual(self.planner.review(CORE)["selected"], CORE)

    def test_different_allowances_with_identical_balance(self):
        self.allowance = Allowance(3900, allowed=True)
        self.planner.offer()
        self.allowance = Allowance(4000, reserved=100, allowed=True)
        self.check_hold(self.planner.review(CORE), "changed_allowance")

    def test_explicit_budget_required(self):
        for bad in (None, Allowance(4000), Allowance(4000, True, True), Allowance(4000, 4000, True),
                    Allowance(0, allowed=True), Allowance(10_000_001, allowed=True), Allowance(4000, -10, True)):
            self.allowance = bad
            self.check_hold(self.planner.manual(CORE), "budget_unavailable")

    def test_missing_or_broken_ledger_never_means_unused(self):
        self.planner.offer()
        self.ledger.unlink()
        self.check_hold(self.planner.review(CORE), "usage_unavailable")
        self.assertFalse(self.ledger.exists())
        self.ledger.write_bytes(b"not a ledger")
        self.check_hold(self.planner.manual(CORE), "usage_unavailable")

    def test_approval_revised_or_revoked(self):
        self.planner.offer()
        self.policy["issues"][0]["cost"] -= 1
        self.check_hold(self.planner.review(CORE), "changed_selection")
        self.planner.offer()
        self.policy["issues"][0]["optIn"] = False
        self.check_hold(self.planner.review(CORE), "not_offered")

    def test_expiration(self):
        self.planner.offer()
        self.now += 120
        self.check_hold(self.planner.review(CORE), "expired_snapshot")
        self.now = self.policy["expiresAt"]
        self.check_hold(self.planner.manual(CORE), "stale_approvals")

    def test_reply_after_issue_removed(self):
        self.planner.offer()
        original = self.app.request

        def updated(*args):
            status, data = original(*args)
            if data["slug"] == "example/core":
                data["issues"].remove(3)
            return status, data

        with patch.object(self.app, "request", side_effect=updated):
            self.check_hold(self.planner.review(CORE), "not_offered")

    def test_clock_and_directory_failures(self):
        with patch.object(self.planner, "_clock", side_effect=[self.now, self.now - 1]):
            self.check_hold(self.planner.manual(CORE), "clock_changed")
        with patch.object(self.app, "request", side_effect=OSError("private detail")):
            self.check_hold(self.planner.manual(CORE), "host_unavailable")
        for value in ((503, {}), (200, {"slug": "example/tools"}), (200, [])):
            with patch.object(self.app, "request", return_value=value):
                self.check_hold(self.planner.manual(CORE), "directory_unavailable")

    def test_no_claim_evidence_needs_explicit_policy(self):
        example = selection.loads((EXAMPLES / "selection/public-review.json").read_bytes())
        self.policy = deepcopy(example["approvals"])
        del self.policy["allowUnknownHolds"]
        response = example["observations"][0]["candidates"]
        with patch.object(self.app, "request", return_value=(200, response)):
            self.assertEqual(self.planner.offer(), [])
            self.assertEqual(self.planner.last_reason, "no_eligible_issue")
            self.policy["allowUnknownHolds"] = True
            self.assertEqual(self.planner.offer()[0]["holdCoverage"], "unknown")
            result = self.planner.review("example/core#4")
            self.assertFalse(result["authorized"])
            self.assertEqual(result["holdCoverage"], "unknown")

    def test_offline_journey(self):
        out = StringIO()
        with redirect_stdout(out):
            demo(self.root)
        for fact in ("610 after reserve", "3140 tokens", "example/core#6", "no_eligible_issue"):
            self.assertIn(fact, out.getvalue())


if __name__ == "__main__":
    unittest.main()

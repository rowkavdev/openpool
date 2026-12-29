"""Offline example. Only fictional listings, final counters and decisions."""
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path[:0] = [str(HERE), str(ROOT/"engine")]
from agentkit import selection, usage
from agentkit.planner import Allowance
from registry import fixture
from registry.store import iso
from calls import Calls


def sample(folder):
    ledger = folder/"period.sqlite"
    usage.initialize(ledger)  # Only this new synthetic period has a known zero baseline.
    budget = Allowance(3500, reserved=250, allowed=True)
    calls = Calls(ledger, lambda: budget)
    policy = ROOT/"examples/selection/approvals.json"
    planner = calls.planner(directory=fixture.make_app(folder/"directory.sqlite"),
                            approvals=lambda: selection.loads(policy.read_bytes()),
                            clock=lambda: fixture.NOW)
    return ledger, budget, calls, planner


def demo(folder):
    ledger, budget, calls, planner = sample(folder)
    print("Fictional host. No work started or authorized.")
    # Only these explicit host decisions identify which hypothetical attempts to account for.
    decisions = [
        ("example/core#4", "openai-responses", "model-a", "high"),
        ("example/core#4", "codex-cli", "model-b", None),
        ("example/core#5", "anthropic-messages", "model-c", None),
    ]
    options = planner.offer()
    for number, (host_issue, source, model, effort) in enumerate(decisions, 1):
        # A free stand-in returns one ID. A real chooser must never see the host decision.
        reply = max(options, key=lambda row: row["need"])["id"]
        suggestion = planner.review(reply)
        if suggestion["status"] != "suggested" or suggestion["selected"] != host_issue:
            raise RuntimeError("independent decision did not match")
        finish = calls.expect(suggestion, host_issue=host_issue, run_id=f"attempt-{number}",
                              source=source, model=model, effort=effort)
        if planner.offer():
            raise RuntimeError("outstanding receipt did not block planning")

        # Only final usage is taken from the example. Its original issue and labels are ignored.
        counters = usage.decode((ROOT/"examples/usage"/(source+".json")).read_bytes())["usage"]
        ended = iso(fixture.NOW)  # Frozen example clock. Retries keep the original completion time.
        status = finish(counters=counters, ended_at=ended)
        replay = finish(counters=counters, ended_at=ended)
        report = usage.summary(ledger, budget=budget.limit, reserved=budget.reserved)
        before = len(options)
        options = planner.offer()
        print(host_issue, model, status, replay, "| options", before, "->", len(options),
              "| remaining", report["remaining"])
    totals = {}
    report = usage.summary(ledger, by_issue=True, budget=budget.limit, reserved=budget.reserved)
    for row in report["by_issue"]:
        issue = row["issue"]
        totals[issue] = totals.get(issue, 0) + row["known"]["total"]
    print("Usage per issue", totals)
    return report


if __name__ == "__main__":
    if len(sys.argv) != 1:
        raise SystemExit("This offline example takes no input.")
    with TemporaryDirectory() as tmp:
        demo(Path(tmp).resolve())

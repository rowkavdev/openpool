"""Run a small, reproducible offline journey from the public source checkout."""

from pathlib import Path
import sys
from tempfile import TemporaryDirectory

from registry import fixture
from . import selection, usage
from .planner import Allowance, Planner


def demo(root):
    examples = Path(__file__).resolve().parents[2] / "examples"
    directory = fixture.make_app(root / "samples.sqlite")
    ledger = root / "private.sqlite"
    usage.initialize(ledger)
    approvals = examples / "selection" / "approvals.json"
    allowance = Allowance(4000, allowed=True)
    host = Planner(ledger=ledger, directory=directory,
                   approvals=lambda: selection.loads(approvals.read_bytes()),
                   allowance=lambda: allowance, clock=lambda: fixture.NOW)
    print("OpenPool  /  offline example  /  fictional data")
    print("\nManual            ", host.manual("example/core#4")["selected"])
    for strategy in selection.STRATEGIES:
        print(f"{strategy:18}", host.automatic(strategy)["selected"])
    options = host.offer()
    if not options:
        raise ValueError(host.last_reason)
    print("\nAgent sees", len(options), "choices with no budget or issue text.")
    # A deterministic stand-in for an external model. No model or network is needed.
    reply = max(options, key=lambda item: item["impact"])["id"]
    result = host.review(reply)
    print("Example reply     ", result["selected"])
    print("Authorized        ", result["authorized"])

    host.offer()
    for name in ("codex-cli", "codex-app", "openai-responses", "anthropic-messages"):
        receipt = usage.decode((examples / "usage" / (name + ".json")).read_bytes())
        if usage.record(ledger, receipt) != "recorded" or usage.record(ledger, receipt) != "duplicate":
            raise ValueError("unexpected_import")
    print("After more usage  ", host.review(reply)["status"])
    allowance = Allowance(4000, reserved=250, allowed=True)
    report = usage.summary(ledger, budget=allowance.limit, reserved=allowance.reserved, by_model=True)
    print("\nLocal receipts    ", report["runs"], "distinct records after eight imports")
    for group in report["by_model"]:
        print(f"{group['source']:18}", group["counts"]["total"], "tokens, effort", group["effort"] or "unknown")
    print("Total             ", report["counts"]["total"], "tokens")
    print("Known reasoning   ", report["known"]["reasoning"], "from", report["coverage"]["reasoning"], "records")
    print("Available         ", report["remaining"], "after reserve")
    print("Next suggestion   ", host.automatic("smallest-first")["reason"])
    print("\nNo work started. Temporary data is removed on exit.")


def main():
    if len(sys.argv) != 1:
        sys.exit("Run python -B -m agentkit without arguments for the offline example.")
    with TemporaryDirectory() as tmp:
        demo(Path(tmp))


if __name__ == "__main__":
    main()

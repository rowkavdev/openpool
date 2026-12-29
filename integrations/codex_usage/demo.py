"""One fictional CLI completion. No provider connection, live history or account."""
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT), str(ROOT / "engine")]
from agentkit import guard, usage
from integrations.codex_usage.turn import finish


def demo(folder):
    ledger = folder / "example.sqlite"
    usage.initialize(ledger)  # Only this disposable example starts from a known zero.
    guard.protect(ledger)
    guard.register(ledger, run_id="sample-1", source="codex-cli",
                   model="example-a", issue="example/core#7", effort="high")
    # Stand in for a trusted host's single terminal event. Never rewrap a snapshot.
    example = usage.decode((ROOT / "examples/usage/codex-cli.json").read_bytes())
    event = json.dumps({"type": "turn.completed", "usage": example["usage"]}).encode()
    delivery = dict(run_id="sample-1", ended_at=example["ended_at"],
                    completion=event, verified_single_turn=True)
    first = finish(ledger, **delivery)
    replay = finish(ledger, **delivery)
    report = usage.summary(ledger)
    if report["runs"] != 1 or report["counts"] != first["counts"] or replay["added"]:
        raise RuntimeError("unexpected accounting")
    return {"fictional": True, "turn": first, "redelivery": replay["status"],
            "added_on_redelivery": replay["added"], "period_records": report["runs"]}


if __name__ == "__main__":
    with TemporaryDirectory() as tmp:
        print(json.dumps(demo(Path(tmp)), indent=2))

"""Offline example. A caller supplies a clock, two read callbacks and one bounded choice."""
from datetime import datetime, timezone
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT), str(ROOT / "engine")]
from agentkit import guard, usage
from agentkit.subscription import Sample
from integrations.subscription.host import Approval, Facts, Final, Host, Task

START = 2_000_000_000
TASK = Task("example/guide#7", "a" * 40, ((12, "moved"), (26, "case")))
CONSENT = Approval(TASK, True, START, "example-turn-1", "sample-model")
FACTS = Facts(TASK, b'{"openpool":1,"labels":["openpool: readme"]}',
              verified_public_default=True, state="open", pull_request=False, assigned=False,
              locked=False, label="openpool: readme", unheld=True)
EVENT = (b'{"type":"turn.completed","usage":{"input_tokens":420,'
         b'"cached_input_tokens":100,"output_tokens":80}}')


class Fixture:
    def __init__(self, path):
        self.ledger = path
        usage.initialize(path)
        guard.protect(path)
        self.now = START
        self.calls = 0
        self.weekly, self.session = 81, 32

    def read(self):
        data = dict(openpool=1, kind="codex-windows", observedAt=self.now, windows=[
            dict(minutes=10080, used=self.weekly, resetAt=START+30000),
            dict(minutes=300, used=self.session, resetAt=START+900)])
        return Sample(data, allowed=True, complete=True, accounted=True)

    def choose(self, task):
        assert task == TASK and guard.outstanding(self.ledger) == {CONSENT.run_id: "waiting"}
        self.calls += 1
        self.now += 11
        self.weekly, self.session = 82, 35
        return Final(CONSENT.run_id, self.now-1, EVENT, verified_single_turn=True, index=1)


def demo(folder):
    fake = Fixture(folder / "sample.sqlite")
    host = Host(fake.ledger, lambda: fake.now, fake.read, weekly=4, session=6)
    first = host.run(CONSENT, inspect=lambda: FACTS, choose=fake.choose)
    assert first["choice"] == 1 and first["tokens"] == 500
    assert usage.summary(fake.ledger, issue=TASK.issue)["counts"]["total"] == 500
    fake.now += 1
    fake.session = 38  # Other reconciled activity reaches the original ceiling.
    another = Approval(TASK, True, fake.now, "example-turn-2", "sample-model")
    stopped = host.run(another, inspect=lambda: FACTS, choose=fake.choose)
    assert stopped["steps"][-1]["code"] == "session_cap" and fake.calls == 1
    return dict(fictional=True, calls=fake.calls, first=first, next=stopped)


def show(report):
    print("Fictional example | one optional Codex choice | no files changed")
    for name, used, points, seconds in [("Weekly", 81, 4, 30000), ("Session", 32, 6, 900)]:
        reset = datetime.fromtimestamp(START + seconds, timezone.utc)
        print(f"{name} {used}% + {points} points. Keep {100-used-points}% until {reset:%H:%M UTC}.")
    first = report["first"]
    line, kind = TASK.choices[first["choice"]]
    print(f"Suggested for {TASK.issue}. Check the {kind} repair on {TASK.file} line {line}.")
    print(f"Recorded {first['tokens']} tokens for one simulated choice. Rule-only repair uses 0 model tokens.")
    print("Session reached 38%. No second turn. Review limits after reset.")


if __name__ == "__main__":
    with TemporaryDirectory() as tmp:
        show(demo(Path(tmp)))

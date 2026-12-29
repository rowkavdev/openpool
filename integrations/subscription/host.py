"""Optional, serialized local host example. No provider, prompt, tools or repository I/O."""
from dataclasses import dataclass
from datetime import datetime, timezone
import re
from threading import Lock
from typing import Callable, Literal

from agentkit import guard, subscription, usage
from integrations.codex_usage.turn import finish

LABEL = "openpool: readme"


@dataclass(frozen=True)
class Task:
    """Pick one zero-based repair for review. Only one vetted link per line."""
    issue: str
    commit: str
    choices: tuple[tuple[int, Literal["case", "moved"]], ...]
    file: str = "README.md"
    operation: str = "choose_relative_link_repair"


@dataclass(frozen=True)
class Approval:
    """Private single-use host decision. Never accept this from the chooser."""
    task: Task
    approved: bool
    issued_at: int
    run_id: str
    model: str


@dataclass(frozen=True)
class Facts:
    """Trusted fresh projection. Pin public active non-fork default HEAD and all repairs."""
    task: Task
    config: bytes
    verified_public_default: bool
    state: str
    pull_request: bool
    assigned: bool
    locked: bool
    label: str
    unheld: bool


@dataclass(frozen=True)
class Final:
    """The host binds identity, end time, evidence and verification. Only index is model output."""
    run_id: str
    ended_at: int
    event: bytes
    verified_single_turn: bool
    index: int


def _valid(task):
    if (type(task) is not Task or task.file != "README.md"
            or task.operation != "choose_relative_link_repair"
            or type(task.commit) is not str or not re.fullmatch("[0-9a-f]{40}", task.commit)
            or type(task.choices) is not tuple or not 1 <= len(task.choices) <= 5):
        return False
    seen = set()
    for pair in task.choices:
        if type(pair) is not tuple or len(pair) != 2:
            return False
        line, kind = pair
        if (type(line) is not int or not 1 <= line <= 10000 or line in seen
                or kind not in ("case", "moved")):
            return False
        seen.add(line)
    # guard.register validates the issue, attempt and model before any invocation.
    return True


def _eligible(task, facts):
    if (type(facts) is not Facts or not _valid(facts.task) or facts.task != task
            or facts.verified_public_default is not True or facts.unheld is not True
            or facts.state != "open" or facts.pull_request is not False
            or facts.assigned is not False or facts.locked is not False or facts.label != LABEL):
        return False
    config = usage.decode(facts.config)
    return type(config.get("openpool")) is int and config == {"openpool": 1, "labels": [LABEL]}


def _current(approval, now):
    return (type(approval) is Approval and approval.approved is True and _valid(approval.task)
            and type(now) is int and type(approval.issued_at) is int
            and 0 < approval.issued_at <= now < approval.issued_at + 120)


class Host:
    """One exclusive ledger owner, bound account and explicit fixed allowance per instance."""

    def __init__(self, ledger, clock: Callable[[], int], read: Callable[[], subscription.Sample],
                 *, weekly: int, session: int | None):
        self._ledger, self._clock, self._read = ledger, clock, read
        self._lock = Lock()
        self._done = None
        self._state = subscription.begin(self._sample(), now=clock(), weekly=weekly, session=session)

    def _sample(self):
        try:
            return self._read()
        except Exception:
            return subscription.Sample(None, False, False, False)

    def _check(self, action, approval=None):
        if self._state.status == "closed":
            return self._state.reason
        sample, now = self._sample(), self._clock()
        expired = approval is not None and not _current(approval, now)
        self._state = subscription.update(self._state, sample, now=now,
                                          action="refresh" if expired else action)
        if self._state.status == "ready":
            self._done = None
        return self._state.reason or ("expired" if expired else "")

    def run(self, approval: Approval | None = None, *, inspect: Callable[[], Facts] | None = None,
            choose: Callable[[Task], Final] | None = None) -> dict:
        """One call per deliberate approval. With no arguments only refresh the meter."""
        result = dict(steps=[], tokens=None, choice=None, authorized=False)

        def step(stage, code):
            result["steps"].append(dict(stage=stage, code=code))
            return result

        if not self._lock.acquire(blocking=False):
            return step("host", "busy")
        stage = "ledger"
        try:
            if guard.outstanding(self._ledger):
                return step(stage, "reconcile")
            step(stage, "clear")
            stage = "limits"
            reason = self._check(self._done or "refresh")
            if reason:
                return step(stage, reason)
            step(stage, "ready")
            if approval is None:
                return result
            stage = "consent"
            if not _current(approval, self._clock()) or not callable(inspect) or not callable(choose):
                return step(stage, "review_again")
            stage = "issue"
            if not _eligible(approval.task, inspect()):
                return step(stage, "ineligible")
            step(stage, "verified")
            stage = "limits"
            sample, offered = self._sample(), self._clock()
            proposal = subscription.update(self._state, sample, now=offered, action="offer")
            if proposal.status != "offer_one":
                self._state = proposal
                return step(stage, proposal.reason)
            # Keep the latest counters, but only consume the slot on successful registration.
            self._state = subscription.update(self._state, sample, now=offered)
            if not _current(approval, offered):
                return step("consent", "expired")
            stage = "register"
            try:
                guard.register(self._ledger, run_id=approval.run_id, source="codex-cli",
                               issue=approval.task.issue, model=approval.model)
            except usage.UsageError as error:
                if str(error) == "attempt_reused":
                    return step(stage, "already_used")
                raise
            self._state = proposal
            step(stage, "waiting")
            stage = "ledger"
            if guard.outstanding(self._ledger) != {approval.run_id: "waiting"}:
                return step(stage, "reconcile")
            started = self._clock()
            if (not _current(approval, started) or started < offered
                    or started >= self._state.observed_at + 120
                    or any(started >= w.reset_at for w in self._state.windows)):
                return step("register", "expired_hold")

            stage = "turn"
            final = choose(approval.task)
            if (type(final) is not Final or final.run_id != approval.run_id
                    or type(final.ended_at) is not int or not started <= final.ended_at <= self._clock()):
                return step(stage, "reconcile")
            stage = "receipt"
            ended = datetime.fromtimestamp(final.ended_at, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            receipt = finish(self._ledger, run_id=approval.run_id, ended_at=ended,
                             completion=final.event, verified_single_turn=final.verified_single_turn)
            result["tokens"] = receipt["counts"]["total"]
            step(stage, receipt["status"])
            self._done = subscription.Finished(offered, final.ended_at)
            stage = "ledger"
            if guard.outstanding(self._ledger):
                return step(stage, "reconcile")
            stage = "limits"
            reason = self._check(self._done)
            if reason:
                return step(stage, reason)
            step(stage, "reconciled")
            if type(final.index) is not int or not 0 <= final.index < len(approval.task.choices):
                return step("choice", "discarded")
            stage = "issue"
            if not _current(approval, self._clock()) or not _eligible(approval.task, inspect()):
                return step(stage, "review_again")
            stage = "limits"
            reason = self._check("refresh", approval)
            if reason:
                return step("consent" if reason == "expired" else stage, reason)
            result["choice"] = final.index
            return step("choice", "review_only")
        except Exception:
            # Never expose host exceptions or retry an uncertain invocation.
            return step(stage, "reconcile" if stage in {"turn", "receipt", "register", "ledger"}
                        else "unverified")
        finally:
            self._lock.release()

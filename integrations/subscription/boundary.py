"""One local decision. The JSON peer can return an index, never a receipt or action."""
from asyncio import CancelledError
from dataclasses import dataclass, field
import json
from secrets import token_hex
from typing import Callable, Literal, Protocol

from agentkit import usage
from .host import Approval, Facts, Final, Host, Task


@dataclass(frozen=True, eq=False)
class Lease:
    """Private identity for one supervised invocation. Never serialize this object."""
    run_id: str
    model: str


@dataclass(frozen=True)
class Evidence:
    lease: Lease
    ended_at: int
    original_event: bytes
    verified_single_turn: bool


class Supervisor(Protocol):
    """Trusted, exclusive and time-bounded. Only the frame crosses to the JSON peer."""

    def exchange(self, lease: Lease, frame: bytes) -> bytes: ...
    def take_final(self) -> Evidence | None:
        """Consume the independently verified original terminal record exactly once."""
        ...


@dataclass(frozen=True)
class Outcome:
    status: Literal["review", "stopped", "cancelled", "reconcile"]
    reason: str
    tokens: int | None = None
    index: int | None = None
    authorized: Literal[False] = field(default=False, init=False)


def _pick(reply: bytes, grant: str, size: int) -> int:
    # -1 makes Host discard the selection while still settling legitimate costs.
    if type(reply) is not bytes or len(reply) > 128:
        return -1
    try:
        obj = usage.decode(reply)
    except usage.UsageError:
        return -1
    if (obj.keys() != {"v", "grant", "index"} or type(obj["v"]) is not int
            or obj["v"] != 1 or obj["grant"] != grant or type(obj["index"]) is not int
            or not 0 <= obj["index"] < size):
        return -1
    return obj["index"]


def press(host: Host, approval: Approval, *, inspect: Callable[[], Facts],
          supervisor: Supervisor, active: Callable[[], bool]) -> Outcome:
    """Run once for a current host grant. Revocation suppresses results, never accounting."""
    revoked = False

    def current():
        nonlocal revoked
        if not revoked:
            try:
                revoked = active() is not True
            except (Exception, CancelledError):
                revoked = True
        return not revoked

    def check():
        nonlocal revoked
        if not current():
            raise ValueError
        try:
            facts = inspect()
        except CancelledError:
            revoked = True
            raise ValueError from None
        if not current():
            raise ValueError
        return facts

    def choose(task: Task) -> Final:
        nonlocal revoked
        labels = [kind for _, kind in task.choices]
        if (task != approval.task or not 1 <= len(labels) <= 5
                or any(type(k) is not str or k not in ("case", "moved") for k in labels)):
            raise ValueError
        grant = token_hex(16)
        frame = json.dumps(dict(v=1, grant=grant, labels=labels), separators=(",", ":")).encode()
        lease = Lease(approval.run_id, approval.model)
        if not current():
            raise ValueError
        try:
            reply = supervisor.exchange(lease, frame)
        except CancelledError:
            revoked = True
            reply = b""
        except Exception:
            reply = b""
        try:
            proof = supervisor.take_final()
        except CancelledError:
            raise ValueError from None
        if (type(proof) is not Evidence or proof.lease is not lease
                or proof.verified_single_turn is not True):
            raise ValueError
        index = _pick(reply, grant, len(labels)) if current() else -1
        return Final(lease.run_id, proof.ended_at, proof.original_event, True, index)

    if not current():
        return Outcome("cancelled", "revoked")
    report = host.run(approval, inspect=check, choose=choose)
    code = report["steps"][-1]["code"]
    tokens = report["tokens"]
    if code in ("reconcile", "expired_hold", "pending"):
        return Outcome("reconcile", code, tokens)
    if not current():
        return Outcome("cancelled", "revoked", tokens)
    if code == "review_only":
        return Outcome("review", code, tokens, report["choice"])
    return Outcome("stopped", code, tokens)

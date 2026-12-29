"""Private Codex point limits for a serialized, trusted host. No I/O or task grants.

Keep only the newest State, including holds. Bind one account and plan externally.
Never restart on refresh or reuse an old branch. Observe every failure. Record actual
usage separately and keep all independent permission and receipt checks in force.
"""
from dataclasses import dataclass, replace
from typing import ClassVar, Literal


@dataclass(frozen=True)
class Sample:
    """Full redacted codex-windows object plus independent host attestations.

    accounted means all activity through this reading is reconciled, including
    known outside use and any outstanding receipts. Never infer it from a delta.
    """
    reading: object
    allowed: bool
    complete: bool
    accounted: bool


@dataclass(frozen=True)
class Finished:
    """Host confirmation for this particular offer, in Unix seconds."""
    offered_at: int
    ended_at: int


@dataclass(frozen=True)
class Window:
    minutes: int
    used: int
    reset_at: int
    ceiling: int

    @property
    def left(self) -> int:
        return max(0, self.ceiling - self.used)


@dataclass(frozen=True)
class State:
    """Only a new offer_one result suggests considering a single issue now."""
    status: Literal["ready", "offer_one", "hold", "closed"]
    reason: str
    checked_at: int
    observed_at: int
    windows: tuple[Window, ...]
    pending_since: int | None = None
    authorized: ClassVar[Literal[False]] = False


def _integer(n: object, low: int = 1, high: int = 253402300799) -> bool:
    return type(n) is int and low <= n <= high


def _read(sample: Sample, now: int, points: tuple[int, ...],
          previous: State | None) -> State:
    if not _integer(now) or (previous and now < previous.checked_at):
        raise ValueError("clock")
    if previous and any(now >= w.reset_at for w in previous.windows):
        raise ValueError("reset")
    if type(sample) is not Sample or sample.complete is not True:
        raise ValueError("incomplete")
    if sample.allowed is not True:
        raise ValueError("blocked")
    data = sample.reading
    if (type(data) is not dict or data.keys() != {"openpool", "kind", "observedAt", "windows"}
            or not _integer(data["openpool"], 1, 1) or data["kind"] != "codex-windows"):
        raise ValueError("invalid_reading")
    observed, rows = data["observedAt"], data["windows"]
    if not _integer(observed) or observed > now:
        raise ValueError("observation_time")
    if previous and observed < previous.observed_at:
        raise ValueError("older_reading")
    count = len(previous.windows) if previous else len(points)
    if type(rows) is not list or len(rows) != count:
        raise ValueError("window_set")
    windows = []
    for i, row in enumerate(rows):
        minutes = (10080, 300)[i]
        if (type(row) is not dict or row.keys() != {"minutes", "used", "resetAt"}
                or not _integer(row["minutes"], minutes, minutes)):
            raise ValueError("window_set")
        used, reset = row["used"], row["resetAt"]
        if not _integer(used, 0, 100) or not _integer(reset) or reset > observed + minutes * 60:
            raise ValueError("invalid_window")
        if reset <= now:
            raise ValueError("reset")
        if previous:
            old = previous.windows[i]
            if reset != old.reset_at:
                raise ValueError("reset_changed")
            if used < old.used or (observed == previous.observed_at and used != old.used):
                raise ValueError("counter_change")
            ceiling = old.ceiling
        else:
            if not _integer(points[i], 1, 100 - used):
                raise ValueError("invalid_points")
            ceiling = used + points[i]
        windows.append(Window(minutes, used, reset, ceiling))
    return State("ready", "", now, observed, tuple(windows),
                 previous.pending_since if previous else None)


def begin(sample: Sample, *, now: int, weekly: int, session: int | None) -> State:
    """Explicit new decision. Pass session=None only for a verified weekly-only plan."""
    points = (weekly,) if session is None else (weekly, session)
    try:
        state = _read(sample, now, points, None)
        if now - state.observed_at >= 120:
            raise ValueError("stale")
        if sample.accounted is not True:
            raise ValueError("unaccounted")
        return state
    except ValueError as error:
        return State("closed", str(error), 0, 0, ())


def update(state: State, sample: Sample, *, now: int,
           action: Literal["refresh", "offer"] | Finished = "refresh") -> State:
    """Consume one observation. Refresh never opens or clears an offer slot.

    Close permanently on loss of trust, reset or cap. A hold can recover within
    the original ceilings. Always pass the returned state to the next update.
    """
    if state.status == "closed":
        return state
    try:
        current = _read(sample, now, (), state)
    except ValueError as error:
        return replace(state, status="closed", reason=str(error))

    for w in current.windows:
        if w.used >= w.ceiling:
            reason = "weekly_cap" if w.minutes == 10080 else "session_cap"
            return replace(current, status="closed", reason=reason)

    def hold(reason: str) -> State:
        return replace(current, status="hold", reason=reason)

    if now - current.observed_at >= 120:
        return hold("stale")
    if sample.accounted is not True:
        return hold("unaccounted")
    if state.reason == "unaccounted" and current.observed_at == state.observed_at:
        return hold("unaccounted")
    pending = current.pending_since
    if type(action) is Finished:
        if pending is None or not _integer(action.offered_at) or action.offered_at != pending:
            return replace(current, status="closed", reason="wrong_offer")
        if (not _integer(action.ended_at) or action.ended_at < pending
                or current.observed_at <= max(action.ended_at, state.observed_at)):
            return hold("need_later_reading")
        return replace(current, pending_since=None)
    if pending is not None:
        return hold("pending")
    if action == "refresh":
        return current
    if action != "offer":
        return replace(current, status="closed", reason="invalid_action")
    if current.windows != state.windows or state.reason == "review_change":
        return hold("review_change")
    return replace(current, status="offer_one", pending_since=now)

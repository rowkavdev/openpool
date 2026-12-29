"""Trusted host adapter. Give the model only the list returned by offer()."""

from dataclasses import dataclass
from threading import Lock
import time

from . import selection, usage


@dataclass(frozen=True)
class Allowance:
    """A local advisory ceiling across the entire ledger. Disabled by default."""

    limit: int
    reserved: int = 0
    allowed: bool = False


def _now():
    return int(time.time())


class Planner:
    """One outstanding offer per host session. The callbacks belong to the host."""

    def __init__(self, *, ledger, directory, approvals, allowance, clock=_now):
        self._ledger = ledger
        self._directory = directory
        self._approvals = approvals
        self._allowance = allowance
        self._clock = clock
        self._pending = None
        self._lock = Lock()
        self.last_reason = None

    def manual(self, issue):
        """Review one exact ID. A typo never falls through to a different issue."""
        return self._run("manual", choice=issue)

    def automatic(self, strategy):
        """Rank by one named local strategy. No agent or API call is made."""
        return self._run("auto", strategy=strategy)

    def offer(self):
        """Return only the limited model-facing rows. The host retains the snapshot."""
        return self._run("agent")["shortlist"]

    def review(self, returned_id):
        """Consume the current offer once and recheck every input with a fresh clock."""
        return self._run("agent", choice=returned_id, review=True)

    def _run(self, mode, *, strategy=None, choice=None, review=False):
        with self._lock:
            pending, self._pending = self._pending, None
            try:
                if review:
                    if pending is None:
                        raise selection.Invalid("no_offer")
                    if type(choice) is not str or choice not in pending[0]:
                        raise selection.Invalid("not_offered")
                elif mode == "manual":
                    selection._identity(choice)
                result, allowance = self._evaluate(mode, strategy, choice, pending if review else None)
                if result["status"] == "shortlist" and mode == "agent":
                    self._pending = (tuple(r["id"] for r in result["shortlist"]),
                                     result["snapshot"], allowance)
            except selection.Invalid as exc:
                result = selection._held(str(exc))
            except usage.UsageError:
                result = selection._held("usage_unavailable")
            except Exception:
                # A failed host read must not disclose filenames, credentials or issue text.
                result = selection._held("host_unavailable")
            self.last_reason = result["reason"]
            return result

    def _evaluate(self, mode, strategy, choice, pending):
        checked = selection._int(self._clock())
        allowance = self._allowance()
        if (type(allowance) is not Allowance or allowance.allowed is not True or
                type(allowance.limit) is not int or type(allowance.reserved) is not int or
                not 0 <= allowance.reserved < allowance.limit <= selection.MAX_ESTIMATE):
            raise selection.Invalid("budget_unavailable")
        if pending and pending[2] != allowance:
            raise selection.Invalid("changed_allowance")
        approvals = self._approvals()
        trusted = selection._policy(approvals, checked)
        facts = []
        previous = checked
        for slug in trusted:
            start = selection._int(self._clock())
            if start < previous:
                raise selection.Invalid("clock_changed")
            previous = start
            status, data = self._directory.request("GET", f"/v1/repos/{slug}/candidates")
            if status != 200 or type(data) is not dict or data.get("slug") != slug:
                raise selection.Invalid("directory_unavailable")
            facts.append(dict(requestedAt=start, candidates=data))
        # Count every issue, model and unattributed turn. Never scope this to the chosen ID.
        totals = usage.summary(self._ledger, budget=allowance.limit, reserved=allowance.reserved)
        now = selection._int(self._clock())
        if now < previous:
            raise selection.Invalid("clock_changed")
        budget = dict(checkedAt=checked, expiresAt=checked + 120, allowed=True,
                      remaining=totals["remaining"])
        result = selection.select(approvals, facts, budget, now=now, mode=mode, strategy=strategy,
                                  choice=choice, snapshot=pending[1] if pending else None)
        return result, allowance

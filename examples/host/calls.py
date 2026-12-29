"""One trusted host process, one reconciled period. No dispatch or provider access."""
from pathlib import Path
from threading import Lock

from agentkit import usage
from agentkit.planner import Allowance, Planner
from agentkit.receipts import check_attempt, record_response


class Calls:
    """Keep the same ledger and outstanding receipts across the host's conversations."""

    def __init__(self, ledger, current_allowance):
        path = Path(ledger)
        if not path.is_absolute() or path.as_posix().startswith("//"):
            raise ValueError("expected_local_ledger")
        self._ledger = path
        self._current = current_allowance
        self._lock = Lock()
        self._seen = set()
        self._pending = set()
        self._conflict = False

    def planner(self, **trusted):
        """One ordinary Planner per conversation. Pass directory, approvals and optional clock."""
        return Planner(ledger=self._ledger, allowance=self._allowance, **trusted)

    def _allowance(self):
        current = self._current()
        with self._lock:
            if self._pending or self._conflict:
                return Allowance(0)  # Missing usage must not look like zero consumption.
        return current

    def expect(self, suggestion, *, host_issue, run_id, source, model, effort=None):
        """Bind a final callback before an independently decided attempt. Never grant permission."""
        if (type(suggestion) is not dict or suggestion.get("status") != "suggested"
                or suggestion.get("authorized") is not False or type(host_issue) is not str
                or suggestion.get("selected") != host_issue or usage._issue(host_issue) != host_issue):
            raise ValueError("decision_mismatch")
        with self._lock:
            check_attempt(self._ledger, source=source, run_id=run_id, model=model,
                          issue=host_issue, effort=effort)
            if run_id in self._seen:
                raise ValueError("attempt_reused")
            self._seen.add(run_id)
            self._pending.add(run_id)

        def final(*, counters, ended_at):
            # Only the host's completion time and final counters arrive on delivery.
            # Keep the hold until the transaction commits, even after malformed redelivery.
            with self._lock:
                self._pending.add(run_id)
                try:
                    status = record_response(
                        self._ledger, source=source, usage=counters, issue=host_issue,
                        run_id=run_id, model=model, effort=effort, ended_at=ended_at)
                except usage.UsageError as exc:
                    if exc.args == ("run_conflict",):
                        self._conflict = True
                    raise
                self._pending.remove(run_id)
                return status

        return final

"""Human-only, one-shot checks of a fresh offer or the private ledger."""
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
import stat
import sys
import time


USAGE = "Supply the absolute private folder and public studio database, in that order."
LEDGER_USAGE = "Supply only the absolute local private folder after the ledger flag."
LEDGER = "Usage ledger unavailable. Check the original period ledger and its permissions."
PENDING = ("Protected ledger. A final receipt is pending. Check the host attempt record. "
           "Deliver only verified original counters and completion time. Never rerun work.")
REPEAT = ("Protected ledger. A recorded receipt needs confirmation. "
          "Redeliver the verified original final with the same attempt and time. Never rerun work.")
CONFLICT = ("Protected ledger. Conflicting receipts. Stop new attempts and reconcile offline. "
            "Replaying cannot clear the conflict. Preserve the ledger.")
DIRECTORY = "Public directory unavailable. Check the public studio database and refresh trusted listings."
ALLOWANCE = "Allowance unavailable or disabled. Verify the period, reserve and local rules."
READING = "Meter reading blocked or incomplete. Verify permission, ceilings and matching resets."
CONSENT = "Approvals are outside their review period. Check the clock and review consent again."
SAMPLE = "Sample approvals cannot be used here. Review the public listings separately."
LIMIT = "The token estimate does not fit. Check reported usage and reserve, or wait."
UNKNOWN = "The check was inconclusive. Check the local setup and any recent changes."

REASONS = {
    "directory_unavailable": DIRECTORY,
    "stale_observation": DIRECTORY,
    "origin_mismatch": SAMPLE,
    "budget_unavailable": ALLOWANCE,
    "low_budget": LIMIT,
    "clock_changed": "Clock changed during the check. Verify the host clock.",
}
EXCLUSIONS = {
    "unknown_holds": "Hold coverage is unknown. Verify availability before reconsidering consent.",
    "low_budget": LIMIT,
    "incomplete": DIRECTORY,
    "not_candidate": "Reviewed work is missing from the candidate list. Refresh and review it again.",
}


def _database(path, problem):
    # A read-only SQLite connection can still create sidecars for a WAL file.
    try:
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            return problem
        with path.open("rb") as stream:
            header = stream.read(20)
        if header[:16] != b"SQLite format 3\0":
            return problem
        if header[18:20] != b"\x01\x01" or any(
                path.with_name(path.name + ext).exists() for ext in ("-wal", "-shm", "-journal")):
            return "Check standalone rollback-mode databases. Never delete journal files."
    except FileNotFoundError:
        if problem == LEDGER:
            return "Usage ledger missing. Restore the period ledger. Never assume zero usage."
        return DIRECTORY
    except OSError:
        return problem
    return None


def _inspect(usage, path, access):
    with usage._ledger(path, False, access=access) as db:
        if access == "guard":
            # No hold IDs, bindings or partial usage totals leave SQLite.
            states = set(db.execute(
                "SELECT h.state, r.run_id IS NOT NULL FROM holds h "
                "LEFT JOIN runs r ON r.run_id=h.run_id"))
            if states:
                if not states <= {("waiting", 0), ("waiting", 1), ("conflict", 1)}:
                    return LEDGER, 2
                if ("conflict", 1) in states:
                    return CONFLICT, 2
                return (PENDING if ("waiting", 0) in states else REPEAT), 2
        # Empty history is different from explicit zero-token observations.
        totals = usage._Totals()
        for rid, raw in db.execute("SELECT run_id,data FROM runs"):
            totals.add(usage._stored(rid, raw))
        kind = "Protected ledger. No open holds. " if access == "guard" else "Ordinary ledger. "
        if not totals.runs:
            return kind + "No receipts recorded. Verify the period baseline independently.", 0
        if totals.known["total"] == 0:
            return kind + "Validated receipts total zero. Verify coverage independently.", 0
        return kind + "Receipts recorded. Verify coverage independently.", 0


def _ledger_status(folder):
    """Read only. The host recovery helper opens a writable connection."""
    from agentkit import usage

    path = folder / "period.sqlite"
    problem = _database(path, LEDGER)
    if problem:
        return problem, 2
    # A successful inspection uses a single snapshot. Reopen only on a verified
    # ordinary schema, which must still be ordinary at the second open.
    for access in ("guard", "ordinary"):
        try:
            return _inspect(usage, path, access)
        except usage.UsageError as exc:
            if exc.args != ("unprotected_ledger",):
                return LEDGER, 2
    return LEDGER, 2


def _host_problem(server, folder):
    """Only refine a hold. Changes during this second look can never turn it into success."""
    check = server.selection
    problem = ALLOWANCE
    try:
        data = server._read(folder / "allowance.json")
        check._object(data, "limit reserved allowed expiresAt", "windows")
        end = check._int(data["expiresAt"])
        rules = server._rules(data, end)
        now = int(time.time())
        if end <= now:
            return "Allowance expired. Review the current period and its limits."
        if rules:
            problem = READING
            reading = server._read(folder / "reading.json")
            check._object(reading, "observedAt allowed complete windows")
            if not 0 <= now - check._int(reading["observedAt"]) <= 120:
                return "Meter reading stale or in the future. Obtain a fresh observation. Never redate it."
            server._Meter(rules).check(reading, now)
        problem = "Approvals unavailable or invalid. Check the review export from public mode."
        policy = server._read(folder / "approvals.json")
        if type(policy) is dict and policy.get("fixture") is True:
            return SAMPLE
        try:
            check._policy(policy, now)
        except check.Invalid as exc:
            return CONSENT if exc.args == ("stale_approvals",) else problem
    except (OSError, ValueError):
        return problem
    return UNKNOWN


def check_offer(server, private, directory):
    try:
        folder, store = server._local(private), server._local(directory)
        if not folder.is_absolute() or not store.is_absolute():
            return USAGE
        planner = server.connect(folder, store)
    except ValueError:
        return USAGE
    problem = _database(folder / "period.sqlite", LEDGER) or _database(store, DIRECTORY)
    if problem:
        return problem

    # Same one-shot evaluation as Planner.offer(), keeping exclusions local.
    result = planner._run("agent")
    if result["status"] == "shortlist" and result["authorized"] is False:
        rows = result["shortlist"]
        if (type(rows) is list and 1 <= len(rows) <= server.selection.MAX_OPTIONS and
                len({server._option(row)["id"] for row in rows}) == len(rows)):
            return None
        return UNKNOWN
    reason = result["reason"]
    if reason == "usage_unavailable":
        hint, code = _ledger_status(folder)
        return hint if code else LEDGER  # A later read cannot reopen a failed offer.
    if reason == "no_eligible_issue":
        excluded = result["excluded"]
        if len(excluded) == 1:
            hint = EXCLUSIONS.get(next(iter(excluded)))
            if hint:
                return hint
        return "No matching review. Check consent, scope, eligibility and estimates."
    return REASONS.get(reason) or _host_problem(server, folder)


def main():
    ledger_only = sys.argv[1:2] == ["--ledger"]
    problem = LEDGER_USAGE if ledger_only else USAGE
    note = "A fresh local check found an advisory option. No work or spending authorized."
    if len(sys.argv) == 3:
        # Keep SDK output, warnings and untrusted exception text off both streams.
        with redirect_stdout(None), redirect_stderr(None):
            try:
                here = Path(__file__).resolve().parent
                if ledger_only:
                    sys.path.insert(0, str(here.parents[1] / "engine"))
                    raw = sys.argv[2]
                    folder = Path(raw)
                    if (folder.is_absolute() and not raw.replace("\\", "/").startswith("//")
                            and ":" not in raw[len(folder.drive):]):
                        hint, code = _ledger_status(folder)
                        problem = hint if code else None
                        note = hint + " No offer checked. No authorization."
                else:
                    sys.path.insert(0, str(here))
                    import server
                    problem = check_offer(server, *sys.argv[1:])
            except ImportError:
                problem = "Check the trusted adapter checkout and its optional Python environment."
            except Exception:
                problem = UNKNOWN
    if problem is not None:
        print("Held. " + problem)
        return 2
    print(note)
    return 0


if __name__ == "__main__":
    sys.exit(main())

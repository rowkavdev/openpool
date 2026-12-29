"""Human-only, one-shot check for a fresh planner offer. No MCP registration."""
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
import stat
import sys
import time


USAGE = "Supply the absolute private folder and public studio database, in that order."
LEDGER = "Usage ledger unavailable. Check the original period ledger and its permissions."
DIRECTORY = "Public directory unavailable. Check the public studio database and refresh trusted listings."
ALLOWANCE = "Allowance unavailable or disabled. Verify the period, reserve and local rules."
READING = "Meter reading blocked or incomplete. Verify permission, ceilings and matching resets."
CONSENT = "Approvals are outside their review period. Check the clock and review consent again."
SAMPLE = "Sample approvals cannot be used here. Review the public listings separately."
LIMIT = "The token estimate does not fit. Check reported usage and reserve, or wait."
UNKNOWN = "The check was inconclusive. Check the local setup and any recent changes."

REASONS = {
    "usage_unavailable": LEDGER,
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
    if reason == "no_eligible_issue":
        excluded = result["excluded"]
        if len(excluded) == 1:
            hint = EXCLUSIONS.get(next(iter(excluded)))
            if hint:
                return hint
        return "No matching review. Check consent, scope, eligibility and estimates."
    return REASONS.get(reason) or _host_problem(server, folder)


def main():
    problem = USAGE
    if len(sys.argv) == 3:
        # Keep SDK output, warnings and untrusted exception text off both streams.
        with redirect_stdout(None), redirect_stderr(None):
            try:
                sys.path.insert(0, str(Path(__file__).resolve().parent))
                import server
                problem = check_offer(server, *sys.argv[1:])
            except ImportError:
                problem = "Check the trusted adapter checkout and its optional Python environment."
            except Exception:
                problem = UNKNOWN
    if problem is not None:
        print("Held. " + problem)
        return 2
    print("A fresh local check found an advisory option. No work or spending authorized.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""Redact a trusted, complete v2 result for a local human preview only."""
import json
import sys
import time

if __package__:
    from . import reading
else:
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import reading


class Unavailable(ValueError):
    """No paste. Discard any earlier preview and check the source."""


def _parse(raw):
    try:
        return reading._parse(raw)
    except (ValueError, RecursionError):
        raise Unavailable("Missing or invalid input. Supply one complete reading.") from None


def _paste(data, observed_at, account_id, plan_type):
    start = time.time_ns()
    if type(observed_at) is not int or not 0 < observed_at <= 253402300799:
        raise Unavailable("Invalid observation time. Use original whole Unix seconds.")
    if observed_at > start // 1_000_000_000:
        raise Unavailable("Future observation. Check the clock.")
    try:
        windows = reading._windows(data, account_id, plan_type, observed_at)
    except (ValueError, RecursionError):
        raise Unavailable("Unknown or mismatched data. Check account, plan, limits and resets.") from None
    if data["ordinaryUsageAllowed"] is not True:
        raise Unavailable("Ordinary usage denied. Clear the preview.")

    # Construct from validated scalars only. Never copy a provider object.
    rows = [{"minutes": minutes, "used": windows[key]["used"], "resetAt": windows[key]["resetsAt"]}
            for key, minutes in (("weekly", 10080), ("session", 300)) if key in windows]
    payload = json.dumps({"openpool": 1, "kind": "codex-windows", "observedAt": observed_at,
                          "windows": rows}, ensure_ascii=True, allow_nan=False, separators=(",", ":"))
    end = time.time_ns()
    if end < start:
        raise Unavailable("Clock moved backwards. Check the clock.")
    now = end // 1_000_000_000
    if any(row["resetAt"] <= now for row in rows):
        raise Unavailable("Window reset. Obtain a new complete reading.")
    if now - observed_at >= 120:
        raise Unavailable("Stale observation. Obtain a new complete reading.")
    return payload.encode("ascii")


def to_paste(response: bytes, *, observed_at: int, account_id: str, plan_type: str) -> bytes:
    """Return compact ASCII JSON or raise Unavailable. Supply independently trusted pins."""
    return _paste(_parse(response), observed_at, account_id, plan_type)


def main():
    try:
        if len(sys.argv) != 1:
            raise Unavailable("Use private standard input only.")
        job = _parse(sys.stdin.buffer.read(65537))
        if type(job) is not dict or job.keys() != {"observedAt", "expectedAccountId", "expectedPlan", "response"}:
            raise Unavailable("Supply one snapshot, its observation time and both expected values.")
        result = _paste(job["response"], job["observedAt"], job["expectedAccountId"], job["expectedPlan"])
        sys.stdout.buffer.write(result)
        sys.stdout.buffer.flush()
        return 0
    except Unavailable as exc:
        print(str(exc), file=sys.stderr)
    except (OSError, ValueError):
        print("Invalid input or stream failure. Discard the preview.", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())

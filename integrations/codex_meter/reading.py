"""Pure translation of a narrow, host-verified v2 account read for the percentage guard."""
import json
import re


def _require(ok):
    if not ok:
        raise ValueError


def _fields(obj, names):
    _require(type(obj) is dict and obj.keys() == set(names.split()))


def _integer(n, low=1, high=253402300799):
    _require(type(n) is int and low <= n <= high)
    return n


def _unique(pairs):
    obj = dict(pairs)
    _require(len(obj) == len(pairs))
    return obj


def _invalid(_):
    raise ValueError


def _parse(raw):
    _require(type(raw) is bytes and 0 < len(raw) <= 65536)
    return json.loads(raw.decode("utf-8"), object_pairs_hook=_unique,
                      parse_constant=_invalid, parse_float=_invalid)


def _inactive_credits(credits):
    if credits is None:
        return
    _fields(credits, "hasCredits unlimited balance")
    _require(credits["hasCredits"] is False and credits["unlimited"] is False)
    balance = credits["balance"]
    if balance is not None:
        # Check the entire decimal string. Rounding a tiny positive amount to zero is unsafe.
        _require(type(balance) is str and re.fullmatch(r"0(?:\.0+)?", balance))


def _windows(data, account_id, plan_type, observed_at):
    _fields(data, "ordinaryUsageAllowed rateLimits rateLimitsByLimitId "
                  "accountId rateLimitResetCredits rateLimitUpsell")
    _require(type(account_id) is str and 1 <= len(account_id) <= 256 and
             all("!" <= char <= "~" for char in account_id))
    _require(data["accountId"] == account_id and type(data["ordinaryUsageAllowed"]) is bool)
    _require(data["rateLimitUpsell"] is None)
    credits = data["rateLimitResetCredits"]
    if credits is not None:
        _fields(credits, "availableCount credits")
        _integer(credits["availableCount"], 0, 0)
        _require(credits["credits"] == [])

    _fields(data["rateLimitsByLimitId"], "codex")
    bucket = data["rateLimitsByLimitId"]["codex"]
    # Compare typed JSON, including slot order. Python alone equates false and 0.
    _require(json.dumps(bucket, sort_keys=True) == json.dumps(data["rateLimits"], sort_keys=True))
    _fields(bucket, "limitId limitName normalModelSlug primary secondary credits "
                    "individualLimit spendControlReached planType rateLimitReachedType")
    _require(bucket["limitId"] == "codex" and bucket["limitName"] is None)
    _require(type(plan_type) is str and plan_type in ("plus", "pro") and bucket["planType"] == plan_type)
    _require(bucket["spendControlReached"] is False and bucket["rateLimitReachedType"] is None)
    _require(bucket["normalModelSlug"] is None and bucket["individualLimit"] is None)
    _inactive_credits(bucket["credits"])

    windows = {}
    for slot in ("primary", "secondary"):
        row = bucket[slot]
        if slot == "secondary" and row is None:
            continue
        _fields(row, "usedPercent windowDurationMins resetsAt")
        minutes = _integer(row["windowDurationMins"])
        name = {300: "session", 10080: "weekly"}.get(minutes)
        _require(name is not None and name not in windows)
        reset = _integer(row["resetsAt"])
        _require(observed_at < reset <= observed_at + 60 * minutes)
        windows[name] = dict(used=_integer(row["usedPercent"], 0, 100), resetsAt=reset)
    _require("weekly" in windows)
    return windows


def to_reading(response: bytes, *, observed_at: int, now: int, account_id: str,
               plan_type: str, allowance: bytes) -> dict | None:
    """Return a private reading or None. Invalidate the old reading on any failure."""
    try:
        _require(0 <= _integer(now) - _integer(observed_at) <= 120)
        data = _parse(response)
        windows = _windows(data, account_id, plan_type, observed_at)
        policy = _parse(allowance)
        _fields(policy, "allowed limit reserved expiresAt windows")
        _require(policy["allowed"] is True)
        limit = _integer(policy["limit"], 1, 10_000_000)
        _integer(policy["reserved"], 0, limit - 1)
        end = _integer(policy["expiresAt"], now + 1)
        rules = policy["windows"]
        _require(type(rules) is dict and rules.keys() == windows.keys())
        allowed = data["ordinaryUsageAllowed"]
        for name, window in windows.items():
            rule = rules[name]
            _fields(rule, "resetsAt ceiling")
            _require(_integer(rule["resetsAt"], end) == window["resetsAt"])
            ceiling = _integer(rule["ceiling"], 1, 100)
            if window["used"] >= ceiling:
                allowed = False
        # Keep real counters on a denial so the guard can still detect rollback.
        return dict(observedAt=observed_at, allowed=allowed, complete=True, windows=windows)
    except (ValueError, RecursionError):
        return None

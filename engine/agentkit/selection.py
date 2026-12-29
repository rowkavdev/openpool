"""Offline OpenPool suggestions. No selection grants permission to run or claim work."""

from datetime import datetime, timezone
import hashlib
import json
import re
import sys

STRATEGIES = ("trusted-first", "greatest-need", "smallest-first", "biggest-impact", "large-only")
EFFORTS = ("small", "medium", "large")
SCOPES = ("docs", "tests", "code", "maintenance", "design")
MAX_INPUT = 131072
MAX_OPTIONS = 10
MAX_INT = 2**53 - 1
MAX_ESTIMATE = 10_000_000
_SLUG = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?/[a-z0-9_.-]{1,100}")


class Invalid(ValueError):
    """A fixed error code, never an echo of input."""


def _require(ok, reason="invalid_input"):
    if not ok:
        raise Invalid(reason)


def _object(value, keys, optional=""):
    _require(type(value) is dict)
    required = set(keys.split())
    _require(required <= value.keys() <= required.union(optional.split()))


def _int(value, low=1, high=MAX_INT):
    _require(type(value) is int and low <= value <= high)
    return value


def _list(value, maximum):
    _require(type(value) is list and len(value) <= maximum)
    return value


def _slug(value):
    _require(type(value) is str and _SLUG.fullmatch(value) and
             not value.endswith(".git") and value.split("/")[1] not in (".", ".."))
    return value


def _identity(value):
    _require(type(value) is str and len(value) <= 151)
    slug, _, number = value.partition("#")
    _require("--" not in slug.partition("/")[0] and re.fullmatch("[1-9][0-9]{0,9}", number))
    return _slug(slug), _int(int(number))


def _window(start, end, now, limit, reason):
    _require(_int(start) <= now < _int(end) <= start + limit, reason)


def _policy(data, now):
    _object(data, "schema fixture reviewedAt expiresAt trusted scopes efforts issues", "allowUnknownHolds")
    _require(type(data.get("allowUnknownHolds", False)) is bool)
    _int(data["schema"], 1, 1)
    _require(type(data["fixture"]) is bool)
    _window(data["reviewedAt"], data["expiresAt"], now, 7*86400, "stale_approvals")
    order = {}
    for slug in _list(data["trusted"], 32):
        _require(_slug(slug) not in order, "duplicate_project")
        order[slug] = len(order)
    for name, options in (("scopes", SCOPES), ("efforts", EFFORTS)):
        values = _list(data[name], len(options))
        _require(all(v in options for v in values) and len(values) == len(set(values)))
    seen = set()
    for row in _list(data["issues"], 100):
        _object(row, "id scope effort cost need impact optIn")
        key = _identity(row["id"])
        _require(key not in seen, "duplicate_id")
        seen.add(key)
        _require(type(row["optIn"]) is bool and row["scope"] in SCOPES and row["effort"] in EFFORTS)
        _int(row["cost"], 1, MAX_ESTIMATE)
        for field in ("need", "impact"):
            if row[field] is not None:
                _int(row[field], 1, 5)
    return order


def _budget(data, now):
    _object(data, "checkedAt expiresAt allowed remaining")
    _window(data["checkedAt"], data["expiresAt"], now, 300, "stale_budget")
    _require(type(data["allowed"]) is bool)
    _int(data["remaining"], 0, MAX_ESTIMATE)
    _require(data["allowed"] and data["remaining"] > 0, "low_budget")


def _observations(rows, now, fixture):
    """Validate the exact gateway response plus a host-supplied request start time."""
    by_slug, until = {}, now + 120
    for item in _list(rows, 32):
        _object(item, "requestedAt candidates")
        start, data = _int(item["requestedAt"]), item["candidates"]
        _object(data, "schema slug asOf discovery claimed validFor issues")
        _int(data["schema"], 1, 1)
        slug = _slug(data["slug"])
        _require(slug not in by_slug, "duplicate_project")
        mode = data["discovery"]
        _require(mode in ("fixture", "limited", "unconfigured"))
        _require((mode == "fixture") == fixture, "origin_mismatch")
        stamp = data["asOf"]
        _require(type(stamp) is str and len(stamp) == 20 and stamp.isascii())
        try:
            dt = datetime.strptime(stamp, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
        except ValueError:
            raise Invalid("invalid_input") from None
        _require(dt.isoformat().replace("+00:00", "Z") == stamp)
        observed = int(dt.timestamp())
        claimed = data["claimed"]
        if claimed is not None:
            _int(claimed, 0)
        ttl = _int(data["validFor"], 1, 120 if claimed is not None else 3600)
        deadline = min(start + ttl, start + 120, observed + 3600)
        _require(0 < observed <= start <= now < deadline, "stale_observation")
        until = min(until, deadline)
        issues = data["issues"]
        if issues is not None:
            numbers = [_int(n) for n in _list(issues, 200)]
            _require(len(set(numbers)) == len(numbers), "duplicate_id")
            _require(numbers == sorted(numbers))
        # The countdown can tick between checks. Membership and evidence must match.
        by_slug[slug] = {k: v for k, v in data.items() if k != "validFor"}
    return by_slug, until


def _exclude(row, policy, observation, remaining, strategy):
    if observation is None:
        return "no_observation"
    if observation["issues"] is None:
        return "incomplete"
    if observation["claimed"] is None and not policy.get("allowUnknownHolds", False):
        return "unknown_holds"
    if _identity(row["id"])[1] not in observation["issues"]:
        return "not_candidate"
    if not row["optIn"]:
        return "no_opt_in"
    if row["scope"] not in policy["scopes"]:
        return "scope"
    if row["effort"] not in policy["efforts"]:
        return "effort"
    if row["cost"] > remaining:
        return "low_budget"
    if strategy == "large-only" and row["effort"] != "large":
        return "not_large"
    if ((strategy == "greatest-need" and row["need"] is None) or
            (strategy == "biggest-impact" and row["impact"] is None)):
        return "missing_rating"
    return None


def _rank(row, order, strategy):
    slug, number = _identity(row["id"])
    if strategy == "greatest-need":
        score = -row["need"]
    elif strategy == "biggest-impact":
        score = -row["impact"]
    elif strategy == "smallest-first":
        score = EFFORTS.index(row["effort"])
    else:
        score = order[slug]
    return score, order[slug], number


def _snapshot(saved, now, deadline, facts, choice):
    # This is a change detector for the trusted host, never proof of authority.
    def ticket(issued, until, selected):
        raw = json.dumps([issued, until, selected, facts], sort_keys=True, separators=(",", ":"))
        return dict(issuedAt=issued, until=until, selected=selected,
                    digest=hashlib.sha256(raw.encode()).hexdigest())

    issued = now
    if saved is not None:
        _object(saved, "issuedAt until selected digest")
        issued, until = _int(saved["issuedAt"]), _int(saved["until"])
        _window(issued, until, now, 120, "expired_snapshot")
        _require(saved["selected"] is None or saved["selected"] == choice, "changed_selection")
        _require(saved == ticket(issued, until, saved["selected"]), "changed_selection")
        deadline = min(deadline, until)
    return ticket(issued, deadline, choice)


def _held(reason, excluded=None):
    return dict(status="held", authorized=False, reason=reason, selected=None,
                shortlist=[], snapshot=None, excluded=excluded or {}, more=False, holdCoverage=None)


def select(approvals, observations, budget, *, now, mode, strategy=None, choice=None, snapshot=None):
    """Return a suggestion, a bounded shortlist or a hold. Only choice may come from an agent."""
    try:
        _int(now)
        _require(mode in ("manual", "auto", "agent"), "invalid_mode")
        _require(strategy in STRATEGIES if mode == "auto" else strategy is None, "invalid_strategy")
        if choice is not None:
            _identity(choice)
        _require(snapshot is None or choice is not None, "missing_choice")
        _require(choice is None or mode == "manual" or snapshot is not None, "missing_snapshot")
        order = _policy(approvals, now)
        _budget(budget, now)
        current, until = _observations(observations, now, approvals["fixture"])
        eligible, excluded = [], {}
        for row in approvals["issues"]:
            slug, _ = _identity(row["id"])
            reason = ("untrusted" if slug not in order else
                      _exclude(row, approvals, current.get(slug), budget["remaining"], strategy))
            if reason:
                excluded[reason] = excluded.get(reason, 0) + 1
            else:
                eligible.append(row)
        eligible.sort(key=lambda row: _rank(row, order, strategy))
        if not eligible:
            return _held("no_eligible_issue", excluded)
        visible = eligible[:MAX_OPTIONS]
        if choice is not None:
            # A direct manual ID can be outside the first page. Keep that row
            # visible on recheck, but never expand an agent's offered set.
            if mode == "manual" and (snapshot is None or (
                    type(snapshot) is dict and snapshot.get("selected") == choice)):
                if not any(r["id"] == choice for r in visible):
                    match = next((r for r in eligible if r["id"] == choice), None)
                    if match is not None:
                        visible = [match, *visible[:MAX_OPTIONS-1]]
            if not any(r["id"] == choice for r in visible):
                return _held("not_offered", excluded)
        if mode == "auto":
            best = visible[0]["id"]
            _require(choice is None or choice == best, "changed_selection")
            choice = best
        facts = [mode, strategy, approvals, current, budget["remaining"]]
        ticket = _snapshot(snapshot, now, min(until, approvals["expiresAt"], budget["expiresAt"]),
                           facts, choice)
        def coverage(identity):
            row = current[_identity(identity)[0]]
            return "unknown" if row["claimed"] is None else "known"

        options = [dict(id=r["id"], scope=r["scope"], effort=r["effort"], need=r["need"],
                        impact=r["impact"], holdCoverage=coverage(r["id"])) for r in visible]
        kinds = {item["holdCoverage"] for item in options}
        summary = next(iter(kinds)) if len(kinds) == 1 else "mixed"
        return dict(status="shortlist" if choice is None else "suggested", authorized=False,
                    reason=strategy or ("choose_id" if choice is None else mode), selected=choice,
                    holdCoverage=coverage(choice) if choice else summary,
                    shortlist=options, snapshot=ticket, more=len(eligible) > len(visible), excluded=excluded)
    except Invalid as exc:
        return _held(str(exc))


def evaluate(request):
    """Strict JSON object interface for a trusted caller."""
    try:
        _object(request, "approvals observations budget now mode", "strategy choice snapshot")
    except Invalid as exc:
        return _held(str(exc))
    return select(**request)


def _unique(pairs):
    data = dict(pairs)
    _require(len(data) == len(pairs), "duplicate_key")
    return data


def _invalid_number(_):
    raise Invalid("invalid_number")


def loads(raw):
    """Decode an input or an individual source without accepting duplicate keys."""
    _require(type(raw) in (bytes, str) and len(raw) <= MAX_INPUT)
    try:
        text = raw.decode("utf-8") if type(raw) is bytes else raw
        _require(len(text.encode("utf-8")) <= MAX_INPUT)
        return json.loads(text, object_pairs_hook=_unique, parse_float=_invalid_number,
                          parse_constant=_invalid_number)
    except Invalid:
        raise
    except (ValueError, RecursionError):
        raise Invalid("invalid_json") from None


def main():
    try:
        _require(len(sys.argv) == 1, "stdin_only")
        result = evaluate(loads(sys.stdin.buffer.read(MAX_INPUT + 1)))
    except Invalid as exc:
        result = _held(str(exc))
    print(json.dumps(result, separators=(",", ":")))
    return 2 if result["status"] == "held" else 0


if __name__ == "__main__":
    sys.exit(main())

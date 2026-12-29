"""Validate a private policy draft against one directory listing. No writes or claims."""
import time
from datetime import datetime, timezone

from . import selection

MAX_ROWS = 20
MAX_BYTES = 16384


def preview(directory, raw):
    """Same-machine preview only. The output can never be a grant to work."""
    try:
        return _preview(directory, raw)
    except (selection.Invalid, ValueError, OverflowError, OSError, TypeError):
        return 400, {"error": "invalid_review"}


def _preview(directory, raw):
    check = selection._require
    check(type(raw) is bytes and len(raw) <= MAX_BYTES)
    data = selection.loads(raw)
    selection._object(data, "source reviewed allowUnknownHolds remaining mode strategy choice")
    source = data["source"]
    selection._object(source, "asOf slug issues claimed discovery")
    slug = selection._slug(source["slug"])
    check("--" not in slug.split("/")[0])
    mode, strategy, choice = data["mode"], data["strategy"], data["choice"]
    check(mode in ("auto", "agent", "manual"))
    check(strategy in selection.STRATEGIES if mode == "auto" else strategy is None)
    if mode == "manual":
        selection._int(choice, 1, 9999999999)
    else:
        check(choice is None)
    remaining = selection._int(data["remaining"], 0, selection.MAX_ESTIMATE)
    check(type(data["allowUnknownHolds"]) is bool)
    numbers = selection._list(source["issues"], 200)
    check(all(selection._int(n, 1, 9999999999) for n in numbers))
    check(numbers == sorted(set(numbers)))
    if source["claimed"] is not None:
        selection._int(source["claimed"], 0)
    check(source["discovery"] in ("fixture", "limited", "unconfigured"))
    check(type(source["asOf"]) is str and len(source["asOf"]) == 20)

    reviewed = selection._list(data["reviewed"], MAX_ROWS)
    check(bool(reviewed))
    rows = []
    for item in reviewed:
        selection._object(item, "number scope effort cost need impact")
        number = selection._int(item["number"], 1, 9999999999)
        check(number in numbers)
        rows.append(dict(id=f"{slug}#{number}", scope=item["scope"], effort=item["effort"],
                         cost=item["cost"], need=item["need"], impact=item["impact"], optIn=True))
    check(choice is None or any(row["number"] == choice for row in reviewed))

    sample = source["discovery"] == "fixture"
    start = int(time.time())
    status, fresh = directory.request("GET", f"/v1/repos/{slug}/candidates")
    if status != 200 or any(fresh.get(k) != source[k] for k in source):
        return 409, {"error": "changed"}
    if sample:
        # The sample uses a frozen UTC clock. Never accept a public client-supplied time.
        stamp = datetime.strptime(fresh["asOf"], "%Y-%m-%dT%H:%M:%SZ")
        start = now = int(stamp.replace(tzinfo=timezone.utc).timestamp())
    else:
        now = int(time.time())
    policy = dict(schema=1, fixture=sample, reviewedAt=now, expiresAt=now + 3600,
                  trusted=[slug], scopes=sorted({r["scope"] for r in rows if type(r["scope"]) is str}),
                  efforts=sorted({r["effort"] for r in rows if type(r["effort"]) is str}), issues=rows)
    if data["allowUnknownHolds"]:
        policy["allowUnknownHolds"] = True
    selection._policy(policy, now)
    facts = [dict(candidates=fresh, requestedAt=start)]
    _, until = selection._observations(facts, now, sample)
    budget = dict(allowed=True, remaining=remaining, checkedAt=start, expiresAt=until)
    result = selection.select(policy, facts, budget, now=now, mode=mode, strategy=strategy,
                              choice=(f"{slug}#{choice}" if choice else None))
    # Never give the browser a host snapshot. A real planner must make its own offer.
    return 200, dict(status=result["status"], reason=result["reason"], authorized=False,
                     selected=result["selected"], shortlist=result["shortlist"], more=result["more"],
                     excluded=result["excluded"], validFor=until-now,
                     policy=policy if result["status"] != "held" else None)

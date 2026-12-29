"""Validate a private policy draft against local listings. No writes or claims."""
import time
from datetime import datetime

from . import selection

MAX_PROJECTS = 5
MAX_ROWS = 20
MAX_BYTES = 16384
PROJECT_FIELDS = "source reviewed allowUnknownHolds"


def preview(directory, raw):
    """Same-machine preview only. The output can never be a grant to work."""
    if type(raw) is bytes and len(raw) > MAX_BYTES:
        return 413, {"error": "invalid_review"}
    try:
        selection._require(type(raw) is bytes)
        return _preview(directory, selection.loads(raw))
    except (ValueError, OverflowError, OSError, TypeError):
        return 400, {"error": "invalid_review"}


def _reviews(project):
    check = selection._require
    selection._object(project, PROJECT_FIELDS)
    check(type(project["allowUnknownHolds"]) is bool)
    source = project["source"]
    selection._object(source, "asOf slug issues claimed discovery")
    slug = selection._slug(source["slug"])
    check("--" not in slug.split("/")[0])
    numbers = selection._list(source["issues"], 200)
    check(all(selection._int(n, 1, 9999999999) for n in numbers))
    check(numbers == sorted(set(numbers)))
    if source["claimed"] is not None:
        selection._int(source["claimed"], 0)
    check(source["discovery"] in ("fixture", "limited", "unconfigured"))
    stamp = source["asOf"]
    check(type(stamp) is str and len(stamp) == 20 and stamp.isascii())
    check(datetime.strptime(stamp, "%Y-%m-%dT%H:%M:%SZ").isoformat() + "Z" == stamp)

    reviewed = selection._list(project["reviewed"], MAX_ROWS)
    check(bool(reviewed))
    rows = []
    for item in reviewed:
        selection._object(item, "number scope effort cost need impact")
        number = selection._int(item["number"], 1, 9999999999)
        check(number in numbers)
        rows.append(dict(id=f"{slug}#{number}", scope=item["scope"], effort=item["effort"],
                         cost=item["cost"], need=item["need"], impact=item["impact"], optIn=True))
    return rows


def _confirm(directory, sources, sample, start):
    """Recheck earlier listings after reading the last. Keep the shortest deadline."""
    facts = []
    now, until = start, start + 120
    for index, source in enumerate(sources + sources[:-1]):
        status, fresh = directory.request("GET", f"/v1/repos/{source['slug']}/candidates")
        if status != 200 or type(fresh) is not dict or any(fresh.get(k) != source[k] for k in source):
            raise selection.Invalid("changed")
        if sample and index == 0:
            # The sample clock comes only from a confirmed, frozen directory response.
            now = int(datetime.fromisoformat(fresh["asOf"]).timestamp())
            until = now + 120
        fact = dict(candidates=fresh, requestedAt=now)
        if not sample:
            now = int(time.time())
        # Validate the full server schema and TTL, including on the second pass.
        _, deadline = selection._observations([fact], now, sample)
        until = min(until, deadline)
        selection._require(now < until, "stale_observation")
        if index < len(sources):
            facts.append(fact)
    return facts, now, until


def _compare(policy, facts, budget, now):
    """Show alternatives to the reviewer. Never export a policy or a host offer."""
    estimates = {row["id"]: row["cost"] for row in policy["issues"]}
    rules = []
    for strategy in selection.STRATEGIES:
        result = selection.select(policy, facts, budget, now=now, mode="auto", strategy=strategy)
        excluded = result["excluded"]
        if result["status"] == "held":
            if result["reason"] == "low_budget" and budget["remaining"] == 0:
                # The selector rejects an empty budget before inspecting any row.
                excluded = {"low_budget": len(estimates)}
            elif result["reason"] != "no_eligible_issue":
                return 409, {"error": "changed"}
        selected = result["selected"]
        cost = estimates.get(selected)
        left = budget["remaining"] - cost if cost is not None else None
        fits = len(estimates) - sum(excluded.values())
        rules.append(dict(strategy=strategy, selected=selected, cost=cost, left=left,
                          fits=fits, excluded=excluded))
    return 200, dict(status="comparison", authorized=False, rules=rules,
                     validFor=budget["expiresAt"] - now)


def _preview(directory, data):
    check = selection._require
    multi = type(data) is dict and "projects" in data
    selection._object(data, "remaining mode strategy choice " + ("projects" if multi else PROJECT_FIELDS))
    projects = (selection._list(data["projects"], MAX_PROJECTS) if multi else
                [{key: data[key] for key in PROJECT_FIELDS.split()}])
    check(bool(projects))
    rows = [row for project in projects for row in _reviews(project)]
    check(len(rows) <= MAX_ROWS)
    sources = [project["source"] for project in projects]

    mode, strategy, choice = data["mode"], data["strategy"], data["choice"]
    check(mode in ("auto", "agent", "manual", "compare"))
    check(strategy in selection.STRATEGIES if mode == "auto" else strategy is None)
    if mode == "manual":
        if not multi:
            choice = f"{sources[0]['slug']}#{selection._int(choice, 1, 9999999999)}"
        check(any(row["id"] == choice for row in rows))
    else:
        check(choice is None)
    remaining = selection._int(data["remaining"], 0, selection.MAX_ESTIMATE)

    sample = sources[0]["discovery"] == "fixture"
    start = int(time.time())
    policy = dict(schema=1, fixture=sample, reviewedAt=start, expiresAt=start + 3600,
                  trusted=[s["slug"] for s in sources],
                  scopes=sorted({r["scope"] for r in rows if type(r["scope"]) is str}),
                  efforts=sorted({r["effort"] for r in rows if type(r["effort"]) is str}), issues=rows)
    selection._policy(policy, start)  # Includes duplicate slugs, issue IDs and review field types.
    try:
        facts, now, until = _confirm(directory, sources, sample, start)
    except (ValueError, OSError, OverflowError, TypeError):
        return 409, {"error": "changed"}
    policy.update(reviewedAt=now, expiresAt=now + 3600)

    # Schema 1 has one global flag. Consider every saved row, even if it misses
    # today's budget or falls outside the first ten options.
    unknown = sum(s["claimed"] is None for s in sources)
    consent = all(p["allowUnknownHolds"] for p in projects)
    if 0 < unknown < len(sources):
        result = selection._held("mixed_coverage")
    elif (multi or mode == "compare") and unknown and not consent:
        result = selection._held("unknown_holds")
    else:
        if unknown and consent:
            policy["allowUnknownHolds"] = True
        budget = dict(allowed=True, remaining=remaining, checkedAt=facts[0]["requestedAt"], expiresAt=until)
        if mode == "compare":
            return _compare(policy, facts, budget, now)
        result = selection.select(policy, facts, budget, now=now, mode=mode,
                                  strategy=strategy, choice=choice)
    if mode == "compare":
        return 200, dict(status="held", reason=result["reason"], authorized=False)
    # Never give the browser a host snapshot. A real planner must make its own offer.
    return 200, dict(status=result["status"], reason=result["reason"], authorized=False,
                     selected=result["selected"], shortlist=result["shortlist"], more=result["more"],
                     excluded=result["excluded"], validFor=until-now,
                     policy=policy if result["status"] != "held" else None)

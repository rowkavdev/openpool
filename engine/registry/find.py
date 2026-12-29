"""Look for OpenPool files under one GitHub owner. No database, login or background work."""
import argparse
import re
import time

from .github import OWNER, POLICY, PublicREST, Reader, Refusal, check, positive, sha, valid_slug
from .store import iso

PAGE = 30
PROBES = 8
CHECKS = 2
RESERVE = 12  # Leave room for a typical direct check. Other clients can spend this.


def owner_path(kind, owner):
    check(kind in ("org", "user") and type(owner) is str and owner.isascii()
          and re.fullmatch(OWNER, owner.lower()) and "--" not in owner, "invalid_url")
    scope = "public" if kind == "org" else "owner"
    return f"/{kind}s/{owner.lower()}/repos?type={scope}&sort=pushed&direction=desc&per_page={PAGE}&page=1"


def repositories(rows, owner):
    """Never follow a supplied URL or cross owners. Discard ambiguous identities."""
    check(type(rows) is list and len(rows) <= PAGE)
    choices = []
    for row in rows:
        if type(row) is not dict or type(row.get("full_name")) is not str:
            continue
        slug = row["full_name"].lower()
        if not row["full_name"].isascii() or not valid_slug(slug) or slug.split("/")[0] != owner:
            continue
        try:
            rid, branch, _ = Reader.validate_metadata(slug, row)
        except Refusal:
            continue
        choices.append((slug, rid, branch))
    return [(slug, rid, branch) for slug, rid, branch in choices
            if sum(s == slug or i == rid for s, i, _ in choices) == 1]


class _Finder(Reader):
    max_calls = 1 + PROBES + 8*CHECKS

    def __init__(self, get, clock):
        # Reader.fetch exposes remaining quota on successes. Count 404s too.
        def metered(path, timeout):
            status, headers, data = get(path, timeout)
            if status not in (403, 429) and "retry-after" not in headers:
                self.remaining = int(headers["x-ratelimit-remaining"])
                check(self.remaining >= 0 and int(headers["x-ratelimit-reset"]) > clock())
            return status, headers, data
        super().__init__(metered, clock)

    def candidates(self, base, filters):
        # The ordinary direct check handles issue counts and any accepted work.
        return None

    def room(self, required):
        if self.pause > self.clock():
            raise Refusal("rate_limited", self.pause)
        if self.remaining < RESERVE + required or self.calls + required > self.max_calls:
            raise Refusal("budget")

    def fetch(self, path):
        if self.calls:
            self.room(1)
        return super().fetch(path)


def find(kind, owner, *, limit=PROBES, allow_public_read=False, get=None, clock=None):
    """Return only freshly revalidated names. A caller may supply an offline transport."""
    path = owner_path(kind, owner)
    check(type(limit) is int and 1 <= limit <= PROBES)
    if get is None:
        public = PublicREST(allow_public_read=allow_public_read)

        def get(target, timeout):
            if target == path:
                return PublicREST._get(path, timeout, {})
            return public(target, timeout)

    if clock is None:
        clock = time.time
    reader = _Finder(get, clock)
    matches = []
    report = dict(matches=matches, probed=0, checked=0, stop="partial")
    try:
        rows, _ = reader.fetch(path)
        for slug, rid, branch in repositories(rows, owner.lower())[:limit]:
            if report["checked"] == CHECKS:
                report["stop"] = "check_limit"
                break
            reader.room(1)
            report["probed"] += 1
            try:
                hint = reader.obj(f"/repos/{slug}/contents/{POLICY}")
                if (hint.get("path") != POLICY or hint.get("type") != "file" or
                        not positive(hint.get("size")) or hint["size"] > 65536):
                    continue
                blob = sha(hint.get("sha"))
                reader.room(8)
                report["checked"] += 1
                # Contents can follow a symlink. Only the pinned ordinary blob counts.
                current, _, oid, _ = reader.inspect(slug)
                if (current, reader.identity[1], oid) == (rid, branch, blob):
                    matches.append(dict(slug=slug, checked=iso(int(clock()))))
            except Refusal as exc:
                if exc.code not in ("not_found", "not_eligible", "no_config", "disabled", "invalid_config"):
                    raise
    except Refusal as exc:
        report["stop"] = exc.code
    report["reads"] = reader.calls
    if reader.pause > clock():
        report["stop"] = "rate_limited"
        if reader.pause < 253402300799:
            report["retry"] = iso(reader.pause)
    return report


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--org", metavar="NAME")
    group.add_argument("--user", metavar="NAME")
    parser.add_argument("--limit", type=int, default=PROBES, choices=range(1, PROBES+1),
                        help="Maximum repositories to probe on the first page.")
    parser.add_argument("--public", action="store_true", help="Allow one anonymous public GitHub lookup.")
    args = parser.parse_args(argv)
    kind, owner = ("org", args.org) if args.org is not None else ("user", args.user)
    try:
        owner_path(kind, owner)
    except Refusal:
        parser.error("Use a single GitHub owner name, without a URL or @.")
    checks = min(CHECKS, args.limit)
    print(f"{owner} | First {PAGE} by recent push | Probe limit {args.limit} | "
          f"Policy check limit {checks} | Read limit {1+args.limit+8*checks}")
    if not args.public:
        print("Preview only. Add --public to run this lookup against GitHub.")
        return 0
    report = find(kind, owner, limit=args.limit, allow_public_read=True)
    for match in report["matches"]:
        print(f"{match['slug']}  |  Policy verified {match['checked']}")
    if not report["matches"]:
        print("No project verified in this sample.")
    print(f"Partial coverage | Reads {report['reads']} | Probes {report['probed']} | Policy checks {report['checked']}")
    stop = report["stop"]
    if stop == "rate_limited":
        print("GitHub rate limit. Wait until at least " + report.get("retry", "the quota reset") + ".")
    elif stop == "budget":
        print("Stopped to conserve the shared allowance.")
    elif stop == "not_found":
        print("No public owner page found. Check the spelling and --user or --org.")
    elif stop == "check_limit":
        print("Reached the policy check limit.")
    elif stop != "partial":
        print("Lookup interrupted. Coverage is incomplete.")
    print("Nothing added. In public mode, use Explore > How projects appear > Check with an exact owner/name.")
    return 0 if stop in ("partial", "check_limit") else 1


if __name__ == "__main__":
    raise SystemExit(main())

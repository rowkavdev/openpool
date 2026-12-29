"""Build one short-lived project directory in a new export folder. No local store."""
import argparse
from collections import Counter
import html
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "engine"))
from registry.github import CodeSearchREST, PublicREST, Reader, Refusal, check, valid_slug
from registry.store import TTL

LIMIT = 5
COST = 8
RESERVE = 12
SOURCE = ROOT / "website" / "find"
MARKER = '<template id="catalog">null</template>'


def project(slug):
    return (valid_slug(slug) and "--" not in slug.split("/")[0]
            and slug.split("/")[0] != slug.split("/")[1])


class ProjectReader(Reader):
    max_calls = COST

    def read_policy(self, slug, identity, head):
        blob, filters = super().read_policy(slug, identity, head)
        # The static checker understands the simple opt-in format only.
        check(set(filters) == {"labels"}, "not_eligible")
        return blob, filters

    def candidates(self, base, filters):
        return None


def discover(search, clock):
    def page(path, timeout):
        check(path.startswith("/search/code?q="))
        return search(path.replace("?q=", "?q=is%3Apublic+", 1), timeout)

    hits, _ = Reader(page, clock).search(1)
    counts = Counter(rid for rid, _ in hits.values())
    return [(name, hint) for name, hint in hits.items() if project(name) and counts[hint[0]] == 1]


def collect(public, *, search=None, repos=(), clock=time.time):
    """Only injected transports. The search lane never receives verification requests."""
    start = int(clock())
    check(start > 0 and bool(repos) != (search is not None))
    reads = 0
    remaining = None
    names = {}
    stopped = False

    def metered(path, timeout):
        nonlocal reads, remaining
        check(path.startswith("/repos/") and reads < COST * LIMIT)
        check(remaining is None or remaining > RESERVE, "rate_limited")
        reads += 1
        status, headers, data = public(path, timeout)
        if status not in (403, 429) and "retry-after" not in headers:
            remaining = int(headers["x-ratelimit-remaining"])
            check(remaining >= 0 and int(headers["x-ratelimit-reset"]) > clock())
        return status, headers, data

    if search is None:
        check(len(repos) <= LIMIT and len(set(repos)) == len(repos) and all(map(project, repos)), "invalid_url")
        queue = [(name, None) for name in repos]
    else:
        try:
            queue = discover(search, clock)
        except Refusal:
            queue, stopped = [], True
    for name, hint in queue:
        if reads + COST > LIMIT * COST:
            break
        if remaining is not None and remaining < COST + RESERVE:
            stopped = True
            break
        reader = ProjectReader(metered, clock)
        try:
            rid, _, blob, _ = reader.inspect(name)
            if hint is None or hint == (rid, blob):
                names[name] = rid
        except Refusal as exc:
            if exc.code not in {"not_found", "not_eligible", "no_config", "invalid_config", "disabled"}:
                stopped = True
                break
        if reader.pause > clock():
            stopped = True
            break
    counts = Counter(names.values())
    safe = sorted(name for name, rid in names.items() if counts[rid] == 1)
    if not start <= clock() < start + TTL:
        return None, reads, True
    return [start, safe], reads, stopped


def export(out, snapshot, *, clock=time.time):
    """Write a fresh find/ directory, never read or merge an existing export."""
    index = (SOURCE / "index.html").read_text(encoding="utf-8")
    index = index.replace("../../site/index.html", "../setup/index.html")
    check(index.count(MARKER) == 1 and TTL == 3600 and LIMIT == 5)
    if snapshot is not None:
        start, names = snapshot
        check(type(start) is int and start > 0 and type(names) is list and len(names) <= LIMIT
              and all(map(project, names)) and sorted(set(names)) == names)
        payload = html.escape(json.dumps(snapshot, separators=(",", ":")))
        index = index.replace(MARKER, MARKER.replace("null", payload))
    # Match the full-site builder's final freshness check, even after slow I/O.
    with TemporaryDirectory(dir=out.parent) as temporary:
        stage = Path(temporary) / "find"
        stage.mkdir()
        for file in ("find.css", "find.js"):
            (stage / file).write_bytes((SOURCE / file).read_bytes())
        (stage / "index.html").write_bytes(index.encode("utf-8"))
        check(not os.path.lexists(out))
        if snapshot is not None:
            check(start <= clock() < start + TTL)
        stage.rename(out)


def main(argv=None, *, get=None, search_get=None, clock=time.time):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--out", required=True, type=Path, help="New find/ folder in a staged site")
    parser.add_argument("--public", action="store_true", help="Allow anonymous public repository reads")
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--empty", action="store_true", help="Offline direct-check page only")
    source.add_argument("--repo", action="append", default=[], metavar="OWNER/NAME")
    source.add_argument("--discover", action="store_true", help="Use operator-authorized public code search")
    args = parser.parse_args(argv)
    if args.empty == args.public:
        parser.error("Use --empty alone or --public with --repo or --discover")
    if args.out.exists() or args.out.is_symlink() or not args.out.parent.is_dir():
        parser.error("Choose an unused folder in an existing staging directory")
    snapshot, reads, stopped = None, 0, False
    if args.public:
        names = [name.lower() for name in args.repo if name.isascii()]
        if (len(names) != len(args.repo) or len(names) > LIMIT
                or len(set(names)) != len(names) or not all(map(project, names))):
            parser.error("Supply up to five distinct project names in owner/name format")
        public = get if get is not None else PublicREST(allow_public_read=True)
        search = None
        if args.discover:
            search = search_get if search_get is not None else CodeSearchREST(
                lambda: os.environ.get("OPENPOOL_SEARCH_AUTHORIZATION", ""))
        snapshot, reads, stopped = collect(public, search=search, repos=names, clock=clock)
    try:
        export(args.out, snapshot, clock=clock)
    except Refusal:
        print("Find data, time or destination changed. No directory written.", file=sys.stderr)
        return 1
    print(f"Projects: {len(snapshot[1]) if snapshot else 0}. Repository reads: {reads}. "
          f"Search attempted: {'yes' if args.discover else 'no'}. Coverage is partial.")
    if stopped:
        print("Checks interrupted. Review the staged page before use. Do not retry automatically.", file=sys.stderr)
    return int(stopped)


if __name__ == "__main__":
    raise SystemExit(main())

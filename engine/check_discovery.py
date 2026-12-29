"""Compare search-hint coverage offline. No live transport or clock-driven worker."""

from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs

from openpool.io import blob_id
from registry.fixture import Origin
from registry.store import Directory, state

COMPACT = b'{"openpool":1}'
DISTRIBUTION = ((14,1140),(15,100),(16,85),(24,95),(256,45),(1200,35))


def config(size):
    if size == 15:
        return COMPACT + b"\n"
    if size == 16:
        return COMPACT + b"\r\n"
    return COMPACT.ljust(size)


def slug(size, i):
    return f"example/size{size}-{i:04d}"


class Index:
    """Simulated Search code endpoint with a stable order and a 1,000-item window."""
    def __init__(self, origin, distribution=DISTRIBUTION):
        self.origin = origin
        self.pages = []
        self.rows = [(size,i) for size,count in distribution for i in range(count)]
        self.alter = None

    def __call__(self, path, timeout):
        route, query = path.split("?")
        assert route == "/search/code" and 0 < timeout <= 4
        args = parse_qs(query, strict_parsing=True)
        page, count = int(args["page"][0]), int(args["per_page"][0])
        assert 1 <= page <= 40 and count == 25
        terms = args["q"][0].split()
        assert terms[:4] == ["openpool","in:path","filename:openpool.json","path:.github"]
        assert len(terms) in (4,5)
        size = terms[4].removeprefix("size:") if len(terms) == 5 else ""
        self.pages.append((size,page))
        rows = self.rows
        if size:
            bounds = [int(x) for x in size.split("..")]
            rows = [r for r in rows if bounds[0] <= r[0] <= bounds[-1]]
        items = [dict(path=".github/openpool.json",sha=blob_id(config(n)),
                      repository=dict(full_name=slug(n,i),id=n*100000+i,private=False,fork=False))
                 for n,i in rows[(page-1)*count:page*count]]
        headers = {"x-ratelimit-remaining":"8", "x-ratelimit-reset":str(self.origin.now+60)}
        reply = dict(items=items, total_count=len(rows), incomplete_results=False)
        return self.alter(size,page,headers,reply) if self.alter else (200,headers,reply)


def park(db, until):
    # Isolate the search window from verifier throughput. All hints remain unverified.
    with db.db(True) as conn:
        conn.execute("UPDATE work SET due=?", (until,))


def sample():
    with TemporaryDirectory() as temp:
        path = Path(temp)/"directory.db"
        origin = Origin()
        index = Index(origin)
        for step in range(241):
            # Reopen on every page to test progress after restart.
            db = Directory(path,origin,clock=origin.clock,search=index)
            assert db.run_due(limit=0)["discovery"] == "page"
            park(db,origin.now+86400)
            with db.db() as conn:
                complete = state(conn,"scan_rounds") if hasattr(db,"discovery_status") else state(conn,"page")==1
            if complete:
                break
            origin.now += 61
        else:
            raise AssertionError("sweep did not terminate")
        with db.db() as conn:
            hints = {r[0] for r in conn.execute("SELECT slug FROM work")}
        assert not origin.calls and not db.listing()["items"]
        print(f"{len(index.rows)} synthetic matches | {len(index.pages)} search calls | "
              f"{len(hints)} distinct hints | {len(index.rows)-len(hints)} missed | 0 auto-listed")
        if hasattr(db,"discovery_status"):
            for row in db.discovery_status()["ranges"]:
                print(f"{row['size']:>12} bytes   last total {row['total']:>4}   "
                      f"reported beyond window {row['reported_excess']:>4}")
        # Unpark a newly reachable match only if the index actually found it.
        tail = slug(1200,34)
        if tail in hints:
            entry = origin.add(tail)
            entry["raw"] = config(1200)
            entry["meta"]["id"] = 1200*100000+34
            with db.db(True) as conn:
                conn.execute("UPDATE work SET due=? WHERE slug=?", (origin.now,tail))
            assert db.run_due()["checked"] == 1 and db.get("repo",tail)["slug"] == tail
            print("Tail hint verified independently with",len(origin.calls),"fixture reads.")
        missed = slug(14,1139)
        assert missed not in hints
        entry = origin.add(missed)
        entry["meta"]["id"] = 14*100000+1139
        assert db.submit("https://github.com/"+missed)["slug"] == missed
        print("A missed same-size project passed a separate direct check.")
        return hints, index.pages


if __name__ == "__main__":
    sample()

"""Capacity rehearsal. Only frozen upstream responses, short SQLite transactions and a fake clock."""

from collections import Counter
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter

from registry.fixture import NOW, issue
from registry.observed import ObservedDirectory
from registry.scale import ServiceDirectory, ServiceObservedDirectory
from registry.store import Directory, TTL
from test_observed import Fake


class Metered(Fake):
    def __init__(self, allowance, *, validators=True):
        super().__init__()
        self.allowance = allowance
        self.validators = validators
        self.spent = Counter()
        self.traffic = []
        self.adjust = None

    def __call__(self, path, timeout, etag=None):
        hour = (self.now - NOW)//3600
        code, headers, data = super().__call__(path, timeout)
        if self.validators and "/git/ref/heads/" in path and code == 200:
            headers["etag"] = '"' + data["object"]["sha"] + '"'
            if etag == headers["etag"]:
                code, data = 304, None
        if self.spent[hour] >= self.allowance:
            code, data = 429, None
        elif code != 304 or self.allowance == 60:
            self.spent[hour] += 1
        headers.update({"x-ratelimit-remaining":str(self.allowance-self.spent[hour]),
                        "x-ratelimit-reset":str(NOW + (hour+1)*3600)})
        self.traffic.append((self.now, code, bool(etag)))
        result = code,headers,data
        return self.adjust(path,result) if self.adjust else result


def trial(size=100, *, service, mixed, validators=True):
    """One requested due check per slot. Three 30-minute rotations, no sleeps or polling."""
    assert 1800 % size == 0
    origin = Metered(5000 if service else 60, validators=validators)
    cls = ((ServiceObservedDirectory if mixed else ServiceDirectory) if service else
           (ObservedDirectory if mixed else Directory))
    slugs = [f"example/project{i:03d}" for i in range(size)]
    with TemporaryDirectory() as tmp:
        directory = cls(Path(tmp)/"index.sqlite",origin,clock=origin.clock)
        for i,slug in enumerate(slugs):
            origin.add(slug)
            if mixed and i % 4 == 0:
                origin.pages[slug] = []
                origin.add_pr(slug,101)
        with directory.db(True) as db:
            db.executemany("INSERT INTO work(slug,due) VALUES (?,?)",
                           [(slug, NOW+i*(1800//size)) for i,slug in enumerate(slugs)])
        rounds = []
        for turn in range(3):
            sent, cost, passes, refused = len(origin.calls), sum(origin.spent.values()), 0, Counter()
            for i, slug in enumerate(slugs):
                origin.now = NOW+turn*1800+i*(1800//size)
                if turn and mixed:
                    if i%4 == turn:
                        origin.repos[slug]["raw"] += b"\n"  # valid new blob and head
                    if i%5 == 0:
                        origin.repos[slug]["issues"].append(issue(20+turn))
                result = directory.run_due(limit=1)
                passes += result["checked"]
                refused.update(result["refused"])
            with directory.db() as db:
                live = db.execute("SELECT count(*) FROM projects WHERE visible=1 AND checked>?",
                                  (origin.now-TTL,)).fetchone()[0]
                refreshed = db.execute("SELECT count(*) FROM projects WHERE visible=1 AND checked>=?",
                                       (NOW+1800*turn,)).fetchone()[0]
                if service and size == 100 and mixed:
                    assert directory.get("contributor","sampledev")["merged"] == 25
                    assert directory.get("repo",slugs[0])["available"] == 2+turn
            rounds.append((passes, refreshed, live, len(origin.calls)-sent,
                           sum(origin.spent.values())-cost, dict(refused)))
        return rounds


if __name__ == "__main__":
    print("100 queued projects. Each tuple is (successful checks, distinct refreshed, fresh at end,"
          " wire GETs, modeled primary charges, refusals).")
    for mixed in (False, True):
        for service, validators in ((False,False),(True,True),(True,False)):
            start = perf_counter()
            result = trial(service=service, mixed=mixed, validators=validators)
            print("mixed" if mixed else "basic", "configured" if service else "anonymous",
                  "ETags" if validators else "no ETags", result, f"{perf_counter()-start:.2f}s local")

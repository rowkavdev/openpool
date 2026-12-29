"""SQLite registry. One bounded invocation at a time, with no scheduler."""

from contextlib import closing, contextmanager
from datetime import datetime, timezone
import json
import re
import sqlite3
import time

from .github import Refusal, Reader, OWNER, SIZES, check, positive, submitted, valid_slug

TTL = 3600
HOLD_TTL = 120
PAGE_SIZE = 20
DDL = """
CREATE TABLE IF NOT EXISTS projects(
 slug TEXT PRIMARY KEY, rid INTEGER UNIQUE, head TEXT, blob TEXT, checked INTEGER,
 issues TEXT, visible INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS project_basename ON projects(
 substr(slug,instr(slug,'/')+1),slug,checked) WHERE visible=1;
CREATE TABLE IF NOT EXISTS work(
 slug TEXT PRIMARY KEY, hint TEXT, due INTEGER, attempts INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS pending ON work(due,slug);
CREATE TABLE IF NOT EXISTS state(k TEXT PRIMARY KEY, v INTEGER);
CREATE TABLE IF NOT EXISTS discovery_ranges(
 band INTEGER PRIMARY KEY, page INTEGER DEFAULT 1, finished INTEGER DEFAULT 0,
 tried INTEGER DEFAULT 0, observed INTEGER, total INTEGER, problem TEXT,
 incomplete INTEGER DEFAULT 0, failed INTEGER DEFAULT 0, malformed INTEGER DEFAULT 0,
 skipped INTEGER DEFAULT 0, duplicates INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS evidence(
 slug TEXT PRIMARY KEY, at INTEGER, head TEXT, holds TEXT, accepted INTEGER);
CREATE TABLE IF NOT EXISTS credits(
 slug TEXT, pr INTEGER, author TEXT, PRIMARY KEY(slug,pr));
CREATE INDEX IF NOT EXISTS authors ON credits(author,slug);
CREATE TABLE IF NOT EXISTS optin(login TEXT PRIMARY KEY);
"""


def iso(t):
    return datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def state(db, key):
    row = db.execute("SELECT v FROM state WHERE k=?", (key,)).fetchone()
    return row[0] if row else 0


def set_state(db, key, value):
    db.execute("INSERT OR REPLACE INTO state VALUES (?,?)", (key, value))


def user(s):
    return type(s) is str and re.fullmatch(OWNER, s)


def metric(kind, slug, at, *, available=None, claimed=None, merged=None, contributors=None, projects=None):
    return dict(schema=1, kind=kind, slug=slug, asOf=iso(at), available=available, claimed=claimed,
                merged=merged, contributors=contributors, projects=projects)


class Directory:
    def __init__(self, path, public, *, search=None, clock=time.time, fixture=False):
        self.path, self.public, self.search, self.clock = path, public, search, clock
        self.mode = "fixture" if fixture else ("limited" if search else "unconfigured")
        with self.db() as db:
            db.executescript(DDL)
            db.execute("BEGIN IMMEDIATE")
            # A rehearsal database must never become a source of public statistics.
            namespace = 1 if fixture else 2
            check(state(db, "namespace") in (0, namespace))
            set_state(db, "namespace", namespace)

    @contextmanager
    def db(self, write=False):
        with closing(sqlite3.connect(self.path, timeout=2)) as db, db:
            db.row_factory = sqlite3.Row
            db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
            yield db

    def now(self):
        return int(self.clock())

    def submit(self, url):
        slug = submitted(url)
        self._verify(slug)
        return self.get("repo", slug)

    def _reader(self, db, slug, now, scheduled):
        return Reader(self.public, self.clock)

    def _refresh_target(self, db, kind, slug, now):
        if kind == "repo":
            return db.execute("""SELECT p.slug,p.rid,p.checked FROM projects p JOIN work w USING(slug)
                WHERE p.slug=? AND p.visible=1 AND p.checked>? AND p.checked<=?
                AND w.due<=? AND w.attempts=0""", (slug, now-TTL, now-TTL//2, now)).fetchone()

    def refresh_known(self, kind, slug):
        """After a successful GET only. No discovery, enrollment or revival of hidden rows."""
        if self.mode == "fixture":
            return
        with self.db() as db:
            now = self.now()
            if state(db, "pause") > now:
                return
            target = self._refresh_target(db, kind, slug, now)
        if target:
            self._verify(target[0], scheduled=True, viewed=(kind, slug, target))

    def _verify(self, slug, *, scheduled=False, viewed=None):
        failure = None
        with self.db(True) as db:
            now = self.now()
            if viewed:
                # Recheck identity, freshness and permission after acquiring the writer.
                kind, name, prior = viewed
                if self._refresh_target(db, kind, name, now) != prior:
                    return
            if scheduled:
                due = db.execute("SELECT due FROM work WHERE slug=?", (slug,)).fetchone()
                if not due or due[0] > now:
                    return
            if state(db, "pause") > now:
                raise Refusal("rate_limited", state(db, "pause"))
            reader = self._reader(db, slug, now, scheduled)
            try:
                rid, head, blob, candidates = reader.inspect(slug)
                check(now <= self.now() <= now + 25)
                # Never let a new project at an old slug inherit its credits, or follow a move.
                prior = db.execute("SELECT slug,rid FROM projects WHERE slug=? OR rid=?",
                                   (slug, rid)).fetchall()
                for old in prior:
                    if old["slug"] != slug or old["rid"] != rid:
                        db.execute("UPDATE projects SET visible=0 WHERE slug=?", (old["slug"],))
                        raise Refusal("not_eligible")
                db.execute("""INSERT OR REPLACE INTO projects VALUES (?,?,?,?,?,?,1)""",
                           (slug, rid, head, blob, now, json.dumps(candidates)))
                self._observe(db, reader, slug, head, now)
                db.execute("INSERT OR REPLACE INTO work VALUES (?,?,?,0)", (slug, blob, now + TTL//2))
            except Refusal as exc:
                failure = exc
                if scheduled:
                    key = "scan_refused_" + exc.code
                    set_state(db, key, state(db, key) + 1)
                db.execute("UPDATE projects SET visible=0 WHERE slug=?", (slug,))
                if exc.code in ("unavailable", "rate_limited"):
                    db.execute("""UPDATE work SET attempts=attempts+1,
                        due=? + min(3600, 60 << min(6,attempts)) WHERE slug=?""", (now, slug))
                else:
                    db.execute("DELETE FROM work WHERE slug=?", (slug,))
                    db.execute("DELETE FROM credits WHERE slug=?", (slug,))
                    db.execute("DELETE FROM evidence WHERE slug=?", (slug,))
            if reader.pause:
                set_state(db, "pause", reader.pause)
        if failure:
            raise failure

    def discovery_status(self):
        """Local aggregate diagnostics only. Search totals never measure verified projects."""
        with self.db() as db:
            rows = db.execute("SELECT * FROM discovery_ranges ORDER BY band").fetchall()
            refused = {k.removeprefix("scan_refused_"): v for k,v in
                       db.execute("SELECT k,v FROM state WHERE k GLOB 'scan_refused_*'")}
            ranges = []
            for row in rows:
                item = dict(row)
                total = row["total"]
                item.update(size=SIZES[row["band"]] or "all",
                            at_cap=None if total is None else total >= 1000,
                            reported_excess=None if total is None else max(0,total-1000))
                ranges.append(item)
            return dict(discovery=self.mode, exhaustive=False, split=len(rows)>1,
                        next_allowed=state(db,"search_due"), rounds=state(db,"scan_rounds"),
                        due=db.execute("SELECT count(*) FROM work WHERE due<=?",(self.now(),)).fetchone()[0],
                        refused=refused, ranges=ranges)

    def _discover(self):
        """Commit a whole result page and the cursor together. Search is never a grant."""
        if self.search is None:
            return "unconfigured"
        with self.db(True) as db:
            now = self.now()
            if state(db, "search_due") > now:
                return "waiting"
            if db.execute("SELECT count(*) FROM work WHERE due<=?", (now,)).fetchone()[0] >= 50:
                return "backlog"
            # Migrate an in-flight unfiltered cursor. Keep its legacy mirror for rollback.
            db.execute("INSERT OR IGNORE INTO discovery_ranges(band,page) VALUES (0,?)",
                       (state(db, "page") or 1,))
            row = db.execute("""SELECT * FROM discovery_ranges WHERE finished=0
                                ORDER BY tried,band LIMIT 1""").fetchone()
            band, page = row["band"], row["page"]
            reader = Reader(self.search, self.clock)
            stats = {}
            try:
                hits, following = reader.search(page, band, stats=stats)
            except Refusal as exc:
                result = exc.code
                problem = stats.get("problem") or result
                # Keep the failed cursor. A broken band cannot monopolize a sweep.
                db.execute("""UPDATE discovery_ranges SET tried=?,problem=?,failed=failed+1,
                    incomplete=incomplete+?,finished=? WHERE band=?""",
                    (now,problem,problem=="incomplete",bool(band),band))
                split = not band and problem == row["problem"] == "incomplete"
            else:
                result = "page"
                split = not band and stats["total"] >= 1000
                if split:
                    # Use the saturated page only as a probe. Its matches recur in
                    # the fixed ranges, including inaccessible repos that cost a GET.
                    hits = {}
                for slug, (_, hint) in hits.items():
                    db.execute("""INSERT INTO work(slug,hint,due) VALUES (?,?,?)
                        ON CONFLICT(slug) DO UPDATE SET hint=excluded.hint,
                        due=CASE WHEN work.hint!=excluded.hint AND work.attempts=0
                                 THEN min(work.due,excluded.due) ELSE work.due END""", (slug, hint, now))
                db.execute("""UPDATE discovery_ranges SET page=?,tried=?,observed=?,total=?,
                    problem=NULL,malformed=malformed+?,skipped=skipped+?,duplicates=duplicates+?,
                    finished=? WHERE band=?""", (following,now,now,stats["total"],stats["malformed"],
                    stats["skipped"],stats["duplicates"],following==1,band))
                if not band and not split:
                    set_state(db, "page", following)
            if split:
                db.execute("UPDATE discovery_ranges SET finished=1 WHERE band=0")
                db.executemany("INSERT INTO discovery_ranges(band) VALUES (?)",
                               [(i,) for i in range(1,len(SIZES))])
                set_state(db, "page", 1)
            delay = 60
            if not db.execute("SELECT 1 FROM discovery_ranges WHERE finished=0").fetchone():
                # A sweep can contain deferred failures. Never describe it as exhaustive.
                db.execute("UPDATE discovery_ranges SET finished=0 WHERE band>=?", (1 if band else 0,))
                set_state(db, "scan_rounds", state(db, "scan_rounds")+1)
                delay = 900
            set_state(db, "search_due", max(now+delay, reader.pause))
            return result

    def run_due(self, limit=1):
        """Host may call periodically. One search page, up to two direct checks, no waits."""
        check(type(limit) is int and 0 <= limit <= 2)
        report = dict(discovery=self._discover(), checked=0, refused=[])
        with self.db() as db:
            jobs = db.execute("SELECT slug FROM work WHERE due<=? ORDER BY due,slug LIMIT ?",
                              (self.now(), limit)).fetchall()
        for job in jobs:
            try:
                self._verify(job["slug"], scheduled=True)
                report["checked"] += 1
            except Refusal as exc:
                report["refused"].append(exc.code)
                if exc.code == "rate_limited":
                    break
        return report

    def attribution(self, logins):
        """Trusted local operator replaces the entire set of public-profile consents."""
        check(type(logins) is list and all(user(name) for name in logins)
              and len(set(logins)) == len(logins))
        with self.db(True) as db:
            db.execute("DELETE FROM optin")
            db.executemany("INSERT INTO optin VALUES (?)", [(name,) for name in logins])

    def attest(self, slug, rid, head, at, *, holds=None, accepted=None):
        """Trusted complete snapshot, never an HTTP operation. None disconnects a source."""
        check(valid_slug(slug) and positive(rid) and positive(at) and 0 <= self.now()-at < TTL)
        if holds is not None:
            check(type(holds) is dict and all(positive(n) and positive(end) and end > at
                                              for n, end in holds.items()))
        credits = {}
        if accepted is not None:
            check(type(accepted) is list)
            for record in accepted:
                check(type(record) is dict and set(record) == {"pr","author","merged","linked","authorized"}
                      and all(record[k] is True for k in ("merged", "linked", "authorized"))
                      and positive(record["pr"]) and user(record["author"]))
                check(credits.setdefault(record["pr"], record["author"]) == record["author"])
        with self.db(True) as db:
            row = db.execute("SELECT * FROM projects WHERE slug=? AND visible=1", (slug,)).fetchone()
            check(row and row["rid"] == rid and row["head"] == head and row["checked"] <= at)
            old = db.execute("SELECT at FROM evidence WHERE slug=?", (slug,)).fetchone()
            check(not old or old[0] <= at)
            db.execute("DELETE FROM credits WHERE slug=?", (slug,))
            db.executemany("INSERT INTO credits VALUES (?,?,?)",
                           [(slug, pr, name) for pr, name in credits.items()])
            db.execute("INSERT OR REPLACE INTO evidence VALUES (?,?,?,?,?)",
                       (slug, at, head, json.dumps(holds), accepted is not None))

    def _metric(self, db, kind, slug, now):
        if kind == "contributor":
            row = db.execute("""SELECT count(*),count(DISTINCT c.slug),min(min(p.checked,e.at))
                FROM credits c JOIN projects p ON c.slug=p.slug JOIN evidence e ON p.slug=e.slug
                JOIN optin o ON c.author=o.login
                WHERE c.author=? AND p.visible=1 AND p.checked>? AND p.checked<=?
                AND e.at>? AND e.at<=? AND e.accepted=1""",
                (slug, now-TTL, now, now-TTL, now)).fetchone()
            check(row[0], "not_found")
            return metric(kind, slug, row[2], merged=row[0], projects=row[1])
        check(kind == "repo", "not_found")
        at, issues, claimed, accepted, _ = self._repo_snapshot(db, slug, now)
        merged = authors = None
        if accepted:
            merged, authors = db.execute("SELECT count(*),count(DISTINCT author) FROM credits WHERE slug=?",
                                         (slug,)).fetchone()
        return metric(kind, slug, at, merged=merged, contributors=authors, claimed=claimed,
                      available=None if issues is None else len(issues))

    @staticmethod
    def _repo_snapshot(db, slug, now):
        """One transaction and one candidate rule for cards and issue numbers."""
        project = db.execute("SELECT * FROM projects WHERE slug=? AND visible=1", (slug,)).fetchone()
        check(project and 0 <= now-project["checked"] < TTL, "not_found")
        ev = db.execute("SELECT * FROM evidence WHERE slug=?", (slug,)).fetchone()
        at = project["checked"]
        until = at + TTL
        accepted = False
        claimed = None
        active = set()
        if ev and 0 <= now-ev["at"] < TTL:
            at = min(at, ev["at"])
            until = at + TTL
            accepted = ev["accepted"]
            holds = json.loads(ev["holds"])
            if holds is not None and ev["head"] == project["head"] and now-ev["at"] < HOLD_TTL:
                active = {int(n) for n, end in holds.items() if end > now}
                claimed = len(active)
                until = min(until, ev["at"] + HOLD_TTL,
                            min((end for end in holds.values() if end > now), default=until))
        elif ev and ev["at"] > now:
            until = min(until, ev["at"])
        # A complete issue read is useful independently of coordination coverage.
        issues = json.loads(project["issues"])
        return at, None if issues is None else set(issues) - active, claimed, accepted, until

    @classmethod
    def candidate_data(cls, db, slug, clock, mode):
        """Read numbers and hold evidence inside a single caller-owned transaction."""
        now = clock()
        at, numbers, claimed, _, until = cls._repo_snapshot(db, slug, now)
        check(numbers is None or (len(numbers) <= 200 and
              all(positive(n) and n < 2**53 for n in numbers)))
        end = clock()
        check(now <= end < until, "unavailable")
        return dict(schema=1, slug=slug, asOf=iso(at), claimed=claimed, discovery=mode,
                    validFor=until-end, issues=None if numbers is None else sorted(numbers))

    def candidates(self, slug):
        with self.db() as db:
            return self.candidate_data(db, slug, self.now, self.mode)

    def get(self, kind, slug):
        with self.db() as db:
            return self._metric(db, kind, slug.lower(), self.now())

    def _observe(self, db, reader, slug, head, now):
        """Optional trusted extension inside the verification transaction."""

    _profiles = """SELECT 'contributor',login FROM optin WHERE ({person}) AND EXISTS (
                SELECT 1 FROM credits c JOIN projects p ON p.slug=c.slug JOIN evidence e ON e.slug=c.slug
                WHERE c.author=login AND p.visible=1 AND p.checked>:since AND p.checked<=:now
                AND e.accepted=1 AND e.at>:since AND e.at<=:now)"""

    def listing(self, prefix=""):
        check(type(prefix) is str and prefix.isascii() and len(prefix) <= 140, "invalid_url")
        handles = prefix.startswith("@")
        prefix = prefix.lower().removeprefix("@")
        check(re.fullmatch("[a-z0-9-]{1,39}" if handles else "[a-z0-9_./-]*", prefix), "invalid_url")
        now = self.now()
        params = dict(q=prefix, end=prefix+"~", since=now-TTL, now=now, limit=PAGE_SIZE+1)
        # Only constant SQL fragments below. All keyboard input stays in bound parameters.
        name = "substr(slug,instr(slug,'/')+1)"
        visible = """SELECT 'repo' AS kind,slug FROM projects WHERE visible=1
                     AND checked>:since AND checked<=:now AND """
        full = "(slug>=:q AND slug<:end)"
        repos = visible + ("0" if handles else full)
        # Separate ranges let SQLite seek both indexes. A row matching both is emitted once.
        if prefix and not handles and "/" not in prefix:
            repos += f" UNION ALL {visible} {name}>=:q AND {name}<:end AND NOT {full}"
        order = (f"CASE WHEN slug=:q THEN 0 WHEN kind='repo' AND {name}=:q THEN 1 ELSE 2 END,"
                 if prefix else "")
        sql = """SELECT kind,slug FROM (
            {repos}
            UNION ALL
            """ + self._profiles + """
            ) ORDER BY {order} slug LIMIT :limit"""
        with self.db() as db:
            rows = db.execute(sql.format(repos=repos, person="login>=:q AND login<:end",
                                         order=order), params).fetchall()
            # A literal infix scan only fills spare positions, including one lookahead for more.
            if len(prefix) >= 3 and len(rows) <= PAGE_SIZE:
                params["limit"] -= len(rows)
                middle = f"instr(slug,:q)>1 AND instr({name},:q)!=1"
                rows += db.execute(sql.format(repos=visible + ("0" if handles else middle),
                                              person="instr(login,:q)>1", order=""), params).fetchall()
            items = [self._metric(db, kind, slug, now) for kind, slug in rows[:PAGE_SIZE]]
            return dict(items=items, more=len(rows)>PAGE_SIZE, discovery=self.mode)

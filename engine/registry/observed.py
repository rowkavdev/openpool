"""Optional public GitHub observations for the registry. No scheduler or writes to GitHub."""

from collections import Counter
from datetime import datetime, timezone
from urllib.parse import urlencode

from openpool.io import Hold, decode
from .github import Reader, Refusal, check, positive, sha
from .store import Directory, TTL, metric, user

LABEL = "openpool:accepted"
MAX_PULLS = 16
PROFILE_CALLS = 16
QUERY = "/issues?" + urlencode(dict(state="closed", labels=LABEL, sort="created",
                                     direction="asc", per_page=100, page=1))


def login(value):
    check(type(value) is str and value.isascii() and user(value.lower()))
    return value.lower()


def principal(obj):
    check(type(obj) is dict and positive(obj.get("id")) and type(obj.get("type")) is str)
    # Bots can have names outside the public profile grammar.
    return obj["id"], login(obj.get("login")) if obj["type"] == "User" else None


def label(row):
    labels = row.get("labels")
    check(type(labels) is list and all(type(x) is dict and type(x.get("name")) is str
                                       for x in labels))
    hits = [x for x in labels if x["name"] == LABEL]
    if not hits:
        return None
    check(len(hits) == 1 and positive(hits[0].get("id")))
    return hits[0]["id"]


def same_url(actual, expected):
    check(type(actual) is str and actual.isascii() and actual.lower() == expected)


def merged(data, rid, slug, number, tag, author, now):
    base = data.get("base")
    check(type(base) is dict and type(base.get("repo")) is dict)
    repo = base["repo"]
    check(positive(repo.get("id")) and repo["id"] == rid and repo.get("private") is False
          and type(repo.get("full_name")) is str and repo["full_name"].isascii()
          and repo["full_name"].lower() == slug)
    check(positive(data.get("number")) and data["number"] == number and data.get("state") == "closed"
          and label(data) == tag and principal(data.get("user")) == author)
    if data.get("merged") is False and "merged_at" in data and data["merged_at"] is None:
        return False
    stamp = data.get("merged_at")
    check(data.get("merged") is True and type(stamp) is str and len(stamp) == 20)
    try:
        dt = datetime.strptime(stamp, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
        check(dt <= datetime.fromtimestamp(now, timezone.utc))
    except ValueError:
        raise Refusal() from None
    sha(data.get("merge_commit_sha"))
    return True


class Observation(Reader):
    """Same origin, cooldown and deadline as the verified repository reader."""
    max_calls = 1 + MAX_PULLS + PROFILE_CALLS + 2

    def __init__(self, parent):
        super().__init__(parent.get, parent.clock)
        self.until, self.pause = parent.until, parent.pause

    def authors(self, slug, rid, now):
        path = "/repos/" + slug
        url = "https://api.github.com" + path
        rows, headers = self.fetch(path + QUERY)
        # For a first page, any pagination header signals possible incompleteness.
        check(type(rows) is list and len(rows) <= 100 and "link" not in headers)
        pulls = {}
        for row in rows:
            check(type(row) is dict and positive(row.get("number")) and row.get("state") == "closed")
            same_url(row.get("repository_url"), url)
            tag = label(row)
            if tag is None or "pull_request" not in row:
                continue
            n = row["number"]
            link = row["pull_request"]
            check(type(link) is dict)
            same_url(link.get("url"), url + "/pulls/" + str(n))
            identity = tag, principal(row.get("user"))
            check(pulls.setdefault(n, identity) == identity)
        check(len(pulls) <= MAX_PULLS)
        counts = Counter()
        for n, (tag, author) in pulls.items():
            data = self.obj(path + "/pulls/" + str(n))
            if merged(data, rid, slug, n, tag, author, now):
                counts[author] += 1
        check(len({uid for uid, _ in counts}) == len(counts))
        names = [name for _, name in counts if name]
        check(len(set(names)) == len(names))
        return counts

    def profile(self, uid, name):
        slug = name + "/" + name
        base = "/repos/" + slug

        def owner():
            # Apply the same active/public/nonfork checks and bind both metadata
            # reads to the PR author's numeric account, even after login reuse.
            data = self.obj(base)
            check(principal(data.get("owner")) == (uid, name))
            return self.validate_metadata(slug, data)

        identity = owner()
        head = self.head(base, identity[1])
        _, raw = self.pinned_file(base, head)
        flags = decode(raw)
        check(set(flags) == {"openpool", "profile"} and type(flags["openpool"]) is int
              and flags["openpool"] == 1 and flags["profile"] is True)
        check(self.head(base, identity[1]) == head and owner() == identity)


# Only project totals and positively consented per-project counts survive.
# No PR numbers, nonconsenting author rows, titles, bodies or profile content.
SCHEMA = (
    """CREATE TABLE IF NOT EXISTS observed(
       slug TEXT PRIMARY KEY, rid INTEGER, head TEXT, at INTEGER, merged INTEGER, authors INTEGER)""",
    """CREATE TABLE IF NOT EXISTS named(
       slug TEXT, uid INTEGER, login TEXT, n INTEGER, PRIMARY KEY(slug,uid), UNIQUE(slug,login))""",
    "CREATE INDEX IF NOT EXISTS named_login ON named(login,uid)",
    """CREATE TRIGGER IF NOT EXISTS withdraw_observed AFTER UPDATE OF visible ON projects
       WHEN NEW.visible=0 BEGIN
         DELETE FROM named WHERE slug=NEW.slug;
         DELETE FROM observed WHERE slug=NEW.slug;
       END""",
)

CURRENT = """ FROM named n JOIN observed a ON n.slug=a.slug JOIN projects p ON p.slug=a.slug
 WHERE p.rid=a.rid AND p.head=a.head AND p.visible=1 AND p.checked=a.at
 AND p.checked>:since AND p.checked<=:now"""


class ObservedDirectory(Directory):
    """Opt in by using this class instead of Directory. Manual holds stay independent."""
    _profiles = "SELECT DISTINCT 'contributor',n.login" + CURRENT + " AND ({person})"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        with self.db(True) as db:
            for statement in SCHEMA:
                db.execute(statement)

    def _observe(self, db, reader, slug, head, now):
        db.execute("DELETE FROM named WHERE slug=?", (slug,))
        db.execute("DELETE FROM observed WHERE slug=?", (slug,))
        obs = Observation(reader)
        rid, branch, _ = reader.identity
        try:
            try:
                counts = obs.authors(slug, rid, now)
            except Refusal:
                counts = None
            approved = []
            if counts is not None:
                obs.max_calls = obs.calls + PROFILE_CALLS
                for (uid, name), n in sorted(counts.items()):
                    # A changed name or ID cannot inherit any other project's card.
                    db.execute("""DELETE FROM named WHERE (uid=? OR login=?)
                                  AND (uid!=? OR login IS NOT ?)""", (uid, name, uid, name))
                    if not name:
                        continue
                    try:
                        obs.profile(uid, name)
                    except (Refusal, Hold):
                        # A withdrawal or uncertain recheck applies across projects.
                        db.execute("DELETE FROM named WHERE uid=? OR login=?", (uid, name))
                    else:
                        approved.append((slug, uid, name, n))
            # Never join credit across a move, default branch change or changed head.
            obs.max_calls = obs.calls + 2
            check(obs.head("/repos/" + slug, branch) == head and
                  obs.metadata(slug) == reader.identity, "not_eligible")
            check(now <= self.now() <= now + 25)
            if counts is not None:
                db.execute("INSERT INTO observed VALUES(?,?,?,?,?,?)",
                           (slug, rid, head, now, sum(counts.values()), len(counts)))
                db.executemany("INSERT INTO named VALUES(?,?,?,?)", approved)
        finally:
            reader.pause = max(reader.pause, obs.pause)

    def _refresh_target(self, db, kind, slug, now):
        if kind != "contributor":
            return super()._refresh_target(db, kind, slug, now)
        # Only already attributed, current projects for one unambiguous public identity.
        # Never construct a repository name from the requested login.
        return db.execute("""WITH linked AS (
                SELECT p.slug,p.rid,p.checked,n.uid""" + CURRENT + """ AND n.login=:login)
            SELECT l.* FROM linked l JOIN work w ON w.slug=l.slug
            WHERE l.checked<=:cut AND w.due<=:now AND w.attempts=0
            AND (SELECT count(DISTINCT uid) FROM linked)=1
            ORDER BY l.checked,l.slug LIMIT 1""",
            dict(login=slug, now=now, since=now-TTL, cut=now-TTL//2)).fetchone()

    def _metric(self, db, kind, slug, now):
        if kind == "contributor":
            row = db.execute("SELECT sum(n.n),count(*),min(a.at),count(DISTINCT n.uid)"
                             + CURRENT + " AND n.login=:login",
                             dict(since=now-TTL, now=now, login=slug)).fetchone()
            check(row[0] and row[3] == 1, "not_found")
            return metric(kind, slug, row[2], merged=row[0], projects=row[1])
        result = super()._metric(db, kind, slug, now)
        row = db.execute("""SELECT a.merged,a.authors FROM observed a JOIN projects p ON a.slug=p.slug
                            WHERE p.slug=? AND a.rid=p.rid AND a.head=p.head AND a.at=p.checked""",
                         (slug,)).fetchone()
        result.update(merged=row[0] if row else None, contributors=row[1] if row else None)
        return result

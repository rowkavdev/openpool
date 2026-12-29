"""Opt-in service reads. No account tokens, worker, new routes or background tasks."""

from base64 import b64encode
from collections import OrderedDict
import re

from .github import PublicREST, Reader, Refusal, check, valid_slug
from .observed import Observation, ObservedDirectory
from .store import Directory, TTL, set_state, state

# Every GET counts locally, even a 304. (rolling minute, rolling hour)
LANES = {"manual": (70, 900), "due": (104, 3600)}
CACHE_SIZE = 512
RECENT = 30
DDL = """CREATE TABLE IF NOT EXISTS verification_load(
         lane TEXT, stamp INTEGER, n INTEGER, PRIMARY KEY(lane,stamp))"""


class PublicAppREST:
    """Only a trusted server OAuth application's own client ID and client secret."""
    def __init__(self, public_oauth):
        check(callable(public_oauth))
        self._app = public_oauth

    def __call__(self, path, timeout, etag):
        # Paths come exclusively from Reader and Observation. No authorization header input.
        check(path.startswith("/repos/") and path.isascii() and 0 < timeout <= 4)
        try:
            pair = self._app()
            check(type(pair) is tuple and len(pair) == 2 and
                  all(type(x) is str and re.fullmatch("[a-zA-Z0-9]{1,128}", x) for x in pair))
            auth = b64encode(":".join(pair).encode("ascii")).decode("ascii")
            headers = {"Authorization": "Basic " + auth}
            if etag:
                headers["If-None-Match"] = etag
            return PublicREST._get(path, timeout, headers)
        except Exception:
            raise Refusal() from None


def admit(db, now, slug, scheduled, worst):
    lane = "due" if scheduled else "manual"
    minute, hour = LANES[lane]
    if not scheduled:
        recent = db.execute("SELECT checked FROM projects WHERE slug=? AND visible=1", (slug,)).fetchone()
        if recent and recent[0] > now-RECENT:
            raise Refusal("rate_limited", recent[0]+RECENT)
    db.execute("DELETE FROM verification_load WHERE stamp<=?", (now-3600,))
    short, long, latest = db.execute("""SELECT coalesce(sum(n*(stamp>?)),0),coalesce(sum(n),0),max(stamp)
        FROM verification_load WHERE lane=?""", (now-60,lane)).fetchone()
    check(latest is None or latest <= now)
    if short+worst > minute or long+worst > hour:
        raise Refusal("rate_limited")
    reset = state(db, "service_reset")
    if reset > now and state(db, "service_remaining") < worst:
        raise Refusal("rate_limited", reset)
    return lane, min(minute - short, hour - long) - worst


class Session:
    """Bound to one existing SQLite writer transaction, including any credit checks."""
    def __init__(self, db, lane, transport, clock):
        self.db, self.lane, self.transport, self.clock = db, lane, transport, clock
        self.refs = {}
        self.public = set()

    def __call__(self, path, timeout):
        parts = path.split("/", 4)
        check(len(parts) >= 4 and parts[:2] == ["", "repos"])
        slug = "/".join(parts[2:4])
        check(valid_slug(slug) and path.isascii() and "#" not in path and "\\" not in path)
        tail = parts[4] if len(parts) == 5 else ""
        ref = bool(re.fullmatch(r"git/ref/heads/[A-Za-z0-9_./-]{1,150}", tail))
        if tail:
            check(slug in self.public and ".." not in tail.split("/") and
                  (ref or re.fullmatch(r"git/(?:trees|blobs|commits)/[a-f0-9]{40}|pulls/[1-9][0-9]*"
                                       r"|issues\?[a-zA-Z0-9=&%_.~-]+|labels\?per_page=100&page=[12]", tail)))
        now = int(self.clock())
        check(state(self.db, "pause") <= now)
        self.db.execute("""INSERT INTO verification_load VALUES(?,?,1)
            ON CONFLICT(lane,stamp) DO UPDATE SET n=n+1""", (self.lane, now))
        tag, cached = self.refs.get(path, (None, None))
        status, headers, data = self.transport(path, timeout, tag)
        check(not headers.get("x-oauth-scopes"))
        if status in (403,429) or "retry-after" in headers:
            return status, headers, None  # Reader owns the cooldown and error response.
        if status == 401:
            set_state(self.db, "pause", now+300)
            raise Refusal()
        remaining = int(headers.get("x-ratelimit-remaining", "-1"))
        reset = int(headers.get("x-ratelimit-reset", "0"))
        check(remaining >= 0 and reset > now)
        set_state(self.db, "service_remaining", remaining)
        set_state(self.db, "service_reset", reset)
        if not tail:
            # Private, absent and redirected roots have the same public answer.
            if status in (301,302,307,308,404,410,451) or (status == 200 and
                    (type(data) is not dict or data.get("private") is not False
                     or data.get("visibility") != "public")):
                return 404, headers, None
            if status == 200:
                try:
                    Reader.validate_metadata(slug, data)
                except Refusal as exc:
                    if exc.code == "not_eligible":
                        return 409, headers, None
                    raise
                self.public.add(slug)
        if status == 304:
            check(ref and tag and cached and headers.get("etag") == tag and data is None)
            return 200, headers, cached
        if ref and status == 200:
            self.refs.pop(path, None)
            value = headers.get("etag")
            if type(value) is str and re.fullmatch(r'(?:W/)?"[!#-~]{1,160}"', value):
                target = data.get("object") if type(data) is dict else None
                if type(target) is dict:
                    self.refs[path] = value, dict(ref=data.get("ref"), object={
                        "type":target.get("type"), "sha":target.get("sha")})
        return status, headers, data


class ServiceReader(Reader):
    def __init__(self, session, clock, cache):
        super().__init__(session, clock)
        self.cache = cache

    def read_policy(self, slug, identity, head):
        # Git commits are immutable. Only the validated filters may be reused. Always
        # reread public metadata, branch tip, candidates and any attribution evidence.
        prior = self.get.db.execute("SELECT head,blob,checked FROM projects WHERE slug=? AND visible=1",
                                    (slug,)).fetchone()
        cached = self.cache.pop(slug, None)
        if (prior and cached and cached[:2] == (identity,head) and prior[0] == head
                and prior[1] == cached[2][0] and 0 <= self.clock()-prior[2] < TTL):
            result = cached[2]
        else:
            result = super().read_policy(slug, identity, head)
        self.cache[slug] = identity, head, result
        if len(self.cache) > CACHE_SIZE:
            self.cache.popitem(last=False)
        return result


class Service:
    """A shared budget for cooperating clients of a single operator and SQLite store."""
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.cache = OrderedDict()
        with self.db(True) as db:
            db.execute(DDL)

    def _reader(self, db, slug, now, scheduled):
        credit = Observation.max_calls if isinstance(self, ObservedDirectory) else 0
        lane, spare = admit(db, now, slug, scheduled, Reader.base_calls + credit)
        reader = ServiceReader(Session(db, lane, self.public, self.clock), self.clock, self.cache)
        # Keep the original small-project admission threshold and credit headroom.
        reader.extra_calls = min(reader.extra_calls, spare)
        reader.reserve = 2 + credit
        return reader


class ServiceDirectory(Service, Directory):
    pass


class ServiceObservedDirectory(Service, ObservedDirectory):
    pass

"""Bounded public GitHub REST reads. Nothing here follows URLs from a response."""

import base64
import binascii
import http.client
import json
import re
import time
from typing import NamedTuple
from urllib.parse import quote, urlencode

from openpool import categories
from openpool.io import Hold, blob_id, decode, fields, number, require
from openpool.policy import LABEL, POLICY, manual

OWNER = r"[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?"
SLUG = OWNER + r"/[a-z0-9_.-]{1,100}"
DEFAULTS = ("good first issue", "help wanted")
MAX_RESPONSE = 2_000_000
PAGE = 25
# Keep the normal query for small directories. These fixed byte classes cover
# the minimum config, LF, CRLF and longer policies through the verifier limit.
SIZES = ("", "14", "15", "16", "17..127", "128..1023", "1024..65536")
STATUS = dict(invalid_url=400, not_found=404, no_config=404, invalid_config=422, disabled=409,
              not_eligible=409, rate_limited=429, unavailable=503)


class Refusal(Exception):
    def __init__(self, code="unavailable", retry=0):
        super().__init__(code)
        self.code, self.retry = code, retry


def check(ok, code="unavailable"):
    if not ok:
        raise Refusal(code)


def valid_slug(name):
    return (type(name) is str and re.fullmatch(SLUG, name) and not name.endswith(".git")
            and name.split("/")[1] not in (".", ".."))


def submitted(url):
    check(type(url) is str and url.isascii() and len(url) <= 170, "invalid_url")
    match = re.fullmatch(r"https://github\.com/("+SLUG+r")/?", url.lower())
    check(match and valid_slug(match[1]), "invalid_url")
    return match[1]


def positive(n):
    return type(n) is int and 0 < n < 2**63


def sha(value):
    check(type(value) is str and re.fullmatch("[a-f0-9]{40}", value))
    return value


def policy(raw, slug):
    """Return candidate filters. No permission to claim or execute is granted."""
    try:
        data = decode(raw)
        if "openpool" in data:
            require(set(data) <= {"openpool", "enabled", "labels"} and number(data["openpool"]) == 1)
            enabled = data.get("enabled", True)
            require(type(enabled) is bool)
            labels = data.get("labels", list(DEFAULTS))
            require(type(labels) is list and 1 <= len(labels) <= 8
                    and all(type(s) is str and re.fullmatch(r"[ -~]{1,50}", s)
                            and s == s.strip() and s for s in labels)
                    and len({s.casefold() for s in labels}) == len(labels))
            check(enabled, "disabled")
            return dict(labels=labels)
        check(data.get("enabled") is not False, "disabled")
        if data.get("version") == 2:
            labels = categories.validate(data, slug, manual)
            return dict(labels=labels, exclude=data["exclude_labels"], deny=data["exclude_issues"],
                        delegated=data["authority"] == "delegated-users")
        fields(data, "version", "enabled", "repository", "label", "lease_minutes", "issues")
        require(number(data["version"]) == 1 and data["enabled"] is True
                and data["repository"] == slug and data["label"] == LABEL)
        number(data["lease_minutes"], 2, 30)
        require(type(data["issues"]) is dict)
        for key, rule in data["issues"].items():
            require(re.fullmatch("[1-9][0-9]{0,9}", key) and type(rule) is dict)
            if rule.get("recipe") == "readme-anchor-v1":
                fields(rule, "recipe", "link_text", "document", "old_anchor", "heading")
                require(all(type(v) is str and 0 < len(v) <= 72 for v in rule.values())
                        and re.fullmatch(r"docs/[a-z][a-z0-9-]{0,39}\.md", rule["document"])
                        and re.fullmatch("[a-z0-9-]+", rule["old_anchor"])
                        and all(re.fullmatch("[A-Za-z0-9 ]+", rule[k]) for k in ("heading","link_text")))
            else:
                manual(rule)
        return dict(labels=[LABEL], allow=[int(k) for k in data["issues"]])
    except (Hold, ValueError, TypeError, KeyError) as exc:
        raise Refusal("invalid_config") from exc


class PublicREST:
    """Explicit, unauthenticated, proxy-free public transport. No credentials or redirects."""
    def __init__(self, *, allow_public_read=False):
        check(allow_public_read is True)

    def __call__(self, path, timeout):
        check(path.startswith("/repos/") and path.isascii())
        return self._get(path, timeout, {})

    @staticmethod
    def _get(path, timeout, extra):
        conn = http.client.HTTPSConnection("api.github.com", timeout=timeout)
        try:
            conn.request("GET", path, headers={"User-Agent": "OpenPool-directory/1",
                         "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2026-03-10",
                         "Cache-Control": "no-cache", **extra})
            response = conn.getresponse()
            headers = {k.lower(): v for k, v in response.getheaders()}
            # A repeated Link header must not hide a continuation.
            if "link" in headers:
                headers["link"] = response.getheader("Link")
            if response.status != 200:
                return response.status, headers, None
            raw = response.read(MAX_RESPONSE + 1)
            check(len(raw) <= MAX_RESPONSE)
            def unique(items):
                result = dict(items)
                check(len(result) == len(items))
                return result
            return 200, headers, json.loads(raw.decode(), object_pairs_hook=unique)
        finally:
            conn.close()


class CodeSearchREST:
    """Operator-only authorization hook. Never used by the public repository reader."""
    def __init__(self, authorization):
        check(callable(authorization))
        self.authorization = authorization

    def __call__(self, path, timeout):
        check(path.startswith("/search/code?") and path.isascii())
        try:
            header = self.authorization()
            check(type(header) is str and re.fullmatch(r"Bearer [!-~]+", header))
            return PublicREST._get(path, timeout, {"Authorization": header})
        except Exception:
            raise Refusal() from None


def more_pages(headers, page, count):
    """Use only relation names. Ambiguous pagination is never a terminal page."""
    if "link" not in headers:
        return False
    link = headers["link"]
    if not isinstance(link, str) or len(link) > 8192:
        return None
    rels = set()
    for item in link.split(","):
        match = re.fullmatch(r'<[^<>\s,]+>;\s*rel="(first|prev|next|last)"', item.strip())
        if not match or match[1] in rels:
            return None
        rels.add(match[1])
    if page == 1 and rels.intersection(("prev", "first")):
        return None
    if "next" in rels:
        return True if count == 100 else None
    return False if "last" not in rels else None


class IssueFacts(NamedTuple):
    labels: frozenset
    pull: bool
    locked: bool
    assigned: bool
    identity: int | None
    updated: str | None


def issue_facts(row):
    # Compare only structured observations, never bodies, titles, links or people.
    check(type(row) is dict and positive(row.get("number")) and row["number"] < 2**53
          and row.get("state") == "open" and type(row.get("assignees")) is list
          and type(row.get("locked")) is bool and type(row.get("labels")) is list
          and all(type(x) is dict and type(x.get("name")) is str and x["name"] for x in row["labels"]))
    names = frozenset(x["name"] for x in row["labels"])
    check(len(names) == len(row["labels"]) and ("id" not in row or positive(row["id"]))
          and ("updated_at" not in row or type(row["updated_at"]) is str))
    return row["number"], IssueFacts(names, "pull_request" in row, row["locked"],
                                     bool(row["assignees"]), row.get("id"), row.get("updated_at"))


def eligible(number, facts, filters):
    labels = {name.casefold() for name in facts.labels}
    if facts.pull or facts.locked or facts.assigned or number in filters.get("deny", []):
        return False
    if "allow" in filters and number not in filters["allow"]:
        return False
    if "delegated" in filters and (not filters["delegated"] or
            sum(s.startswith("openpool:") for s in labels) != 1):
        return False
    return bool(labels.intersection(x.casefold() for x in filters["labels"]) and
                not labels.intersection(x.casefold() for x in filters.get("exclude", [])))


def label_facts(row):
    check(type(row) is dict and positive(row.get("id")) and type(row.get("name")) is str and row["name"])
    return row["id"], row["name"]


class Reader:
    """A single page or repository operation. The caller persists the cooldown."""
    base_calls = 10
    extra_calls = 10
    max_calls = base_calls + extra_calls
    # Final head and identity, plus a minimal optional credit pass.
    reserve = 5

    def __init__(self, get, clock):
        self.get, self.clock = get, clock
        self.calls = self.pause = 0
        self.until = time.monotonic() + 20

    def fetch(self, path):
        check(self.calls < self.max_calls and time.monotonic() < self.until)
        if self.pause > self.clock():
            raise Refusal("rate_limited", self.pause)
        self.calls += 1
        try:
            try:
                status, headers, data = self.get(path, min(4, max(.1, self.until-time.monotonic())))
            except Exception:
                raise Refusal() from None
            now = int(self.clock())
            remaining = int(headers.get("x-ratelimit-remaining", "-1"))
            reset = int(headers.get("x-ratelimit-reset", "0"))
            wait = int(headers.get("retry-after", "0"))
            if status in (403, 429) or remaining == 0 or "retry-after" in headers:
                self.pause = max(now + (wait if wait > 0 else 60), reset if remaining == 0 else 0)
                if status != 200 or wait:
                    raise Refusal("rate_limited", self.pause)
            if status in (404, 410):
                raise Refusal("not_found")
            if status in (301, 302, 307, 308, 409, 451):
                raise Refusal("not_eligible")
            check(status == 200 and remaining >= 0 and reset > now
                  and headers.get("age", "0") == "0" and time.monotonic() <= self.until)
            self.remaining = remaining
            return data, headers
        except (OSError, http.client.HTTPException, ValueError, TypeError, AttributeError,
                OverflowError, RecursionError) as exc:
            raise Refusal() from exc

    def obj(self, path):
        data, _ = self.fetch(path)
        check(type(data) is dict)
        return data

    def search(self, page, band=0, *, stats=None):
        check(type(page) is int and 1 <= page <= 1000 // PAGE
              and type(band) is int and 0 <= band < len(SIZES))
        stats = {} if stats is None else stats
        keywords = "openpool in:path filename:openpool.json path:.github"
        if band:
            keywords += " size:" + SIZES[band]
        query = urlencode(dict(q=keywords, per_page=PAGE, page=page))
        data = self.obj("/search/code?" + query)
        items, total = data.get("items"), data.get("total_count")
        stats["problem"] = "incomplete" if data.get("incomplete_results") is True else "malformed_page"
        check(data.get("incomplete_results") is False and type(items) is list
              and type(total) is int and 0 <= total < 2**63
              and len(items) == min(PAGE, max(0, total-(page-1)*PAGE)))
        stats.update(total=total, malformed=0, skipped=0, duplicates=0, problem=None)
        found, conflicts = {}, set()
        for row in items:
            try:
                check(type(row) is dict and type(row.get("path")) is str)
                if row["path"] != POLICY:
                    stats["skipped"] += 1
                    continue
                repo = row.get("repository")
                check(type(repo) is dict and type(repo.get("private")) is bool
                      and type(repo.get("fork")) is bool)
                if repo["private"] or repo["fork"] or repo.get("visibility","public") != "public":
                    stats["skipped"] += 1
                    continue
                slug, rid = repo.get("full_name"), repo.get("id")
                check(type(slug) is str and slug.isascii() and valid_slug(slug.lower()) and positive(rid))
                slug, hit = slug.lower(), (rid, sha(row.get("sha")))
            except Refusal:
                stats["malformed"] += 1
                continue
            if slug in found:
                stats["duplicates"] += 1
                if found[slug] != hit:
                    conflicts.add(slug)
            found[slug] = hit
        for slug in conflicts:
            del found[slug]
        stats["malformed"] += len(conflicts)
        more = page*PAGE < min(total, 1000)
        return found, page+1 if more else 1

    def metadata(self, slug):
        return self.validate_metadata(slug, self.obj("/repos/" + slug))

    @staticmethod
    def validate_metadata(slug, data):
        name, rid, branch = data.get("full_name"), data.get("id"), data.get("default_branch")
        check(type(name) is str and name.isascii() and name.lower() == slug and positive(rid)
              and data.get("visibility") == "public" and data.get("mirror_url", 1) is None
              and all(data.get(k) is False for k in ("fork", "private", "archived", "disabled")),
              "not_eligible")
        check(type(branch) is str and re.fullmatch("[A-Za-z0-9_./-]{1,150}", branch)
              and all(x not in ("", ".", "..") for x in branch.split("/")), "not_eligible")
        return rid, branch, data.get("has_issues") is True

    def head(self, base, branch):
        ref = self.obj(base + "/git/ref/heads/" + quote(branch, safe="/"))
        target = ref.get("object")
        check(ref.get("ref") == "refs/heads/" + branch and type(target) is dict
              and target.get("type") == "commit")
        return sha(target.get("sha"))

    def entry(self, base, oid, name, kind, mode):
        data = self.obj(base + "/git/trees/" + oid)
        rows = data.get("tree")
        check(data.get("sha") == oid and data.get("truncated") is False
              and type(rows) is list and all(type(x) is dict and type(x.get("path")) is str for x in rows))
        hits = [x for x in rows if x["path"] == name]
        check(hits, "no_config")
        check(len(hits) == 1 and hits[0].get("mode") == mode and hits[0].get("type") == kind,
              "invalid_config")
        return sha(hits[0].get("sha")), hits[0].get("size")

    def _budget(self, needed):
        # Never take reads already needed for final identity checks or credits.
        check(needed <= min(self.extra_calls, self.max_calls - self.calls - 2,
                            self.remaining - self.reserve) and time.monotonic() + 8 < self.until)

    def _pages(self, path, parse, *, optional=False):
        result = {}
        for page in (1, 2):
            if optional:
                self._budget(1)
                self.extra_calls -= 1
            rows, headers = self.fetch(path + str(page))
            check(type(rows) is list and len(rows) <= 100)
            for row in rows:
                key, value = parse(row)
                check(key not in result)
                result[key] = value
            more = more_pages(headers, page, len(rows))
            if page == 2 and not rows:
                more = None
            if more is not True:
                break
        return result, more, page

    def _complete(self, path, parse):
        # A deletion while paging can silently skip a row. Re-read both pages
        # when split, without increasing the operation's fixed budget.
        rows, more, pages = self._pages(path, parse, optional=True)
        check(more is False)
        if pages > 1:
            check(self._pages(path, parse, optional=True) == (rows, False, pages))
        return rows

    def _by_label(self, base, query, filters, initial):
        # GitHub accepts a comma-separated list. Use a union of individual
        # names with GitHub's spelling, never an assumed OR or comma escape.
        wanted = {name.casefold() for name in filters["labels"]}
        check(not any("," in name for name in wanted))
        path = base + "/labels?per_page=100&page="
        self._budget(2)
        catalog, more, pages = self._pages(path, label_facts, optional=True)
        check(more is False)
        names = [name for name in catalog.values() if name.casefold() in wanted]
        check(len(names) == len({name.casefold() for name in names}))
        self._budget(len(names) + pages)
        found, membership = {}, {}
        for name in names:
            rows = self._complete(query + "&assignee=none&labels=" + quote(name, safe="") + "&page=", issue_facts)
            membership[name] = set(rows)
            for number, facts in rows.items():
                check(name in facts.labels and not facts.assigned and initial.get(number, facts) == facts
                      and found.get(number, facts) == facts)
            found.update(rows)
        # Require both directions of the overlap, even if the first query
        # missed a row that appears under a later label.
        for number, facts in (initial | found).items():
            for label in facts.labels:
                if not facts.assigned and label.casefold() in wanted:
                    check(number in membership.get(label, ()))
        # A rename or deletion must not turn an invalidated filter into a zero.
        check(self._pages(path, label_facts, optional=True) == (catalog, False, pages))
        return found

    def candidates(self, base, filters):
        query = base + "/issues?state=open&sort=created&direction=asc&per_page=100"
        rows, more, _ = self._pages(query + "&page=", issue_facts)
        result = [n for n in rows if eligible(n, rows[n], filters)]
        if more is False:
            return result
        if more is None or len(result) >= 200:
            return None
        try:
            rows = self._by_label(base, query, filters, rows)
        except Refusal as exc:
            if exc.code == "rate_limited":
                raise
            return None
        result = sorted(n for n in rows if eligible(n, rows[n], filters))
        return result if len(result) <= 200 else None

    def pinned_file(self, base, head):
        commit = self.obj(base + "/git/commits/" + head)
        check(commit.get("sha") == head and type(commit.get("tree")) is dict)
        root = sha(commit["tree"].get("sha"))
        folder, _ = self.entry(base, root, ".github", "tree", "040000")
        oid, size = self.entry(base, folder, "openpool.json", "blob", "100644")
        check(positive(size) and size <= 65536, "invalid_config")
        blob = self.obj(base + "/git/blobs/" + oid)
        check(blob.get("sha") == oid and blob.get("encoding") == "base64"
              and positive(blob.get("size")) and blob["size"] == size
              and type(blob.get("content")) is str and len(blob["content"]) <= 100000)
        try:
            raw = base64.b64decode(blob["content"].replace("\n", ""), validate=True)
        except (ValueError, binascii.Error) as exc:
            raise Refusal() from exc
        check(len(raw) == size and blob_id(raw) == oid)
        return oid, raw

    def read_policy(self, slug, identity, head):
        oid, raw = self.pinned_file("/repos/" + slug, head)
        return oid, policy(raw, slug)

    def inspect(self, slug):
        check(valid_slug(slug), "invalid_url")
        base = "/repos/" + slug
        identity = self.metadata(slug)
        rid, branch, issues = identity
        head = self.head(base, branch)
        oid, filters = self.read_policy(slug, identity, head)
        candidates = self.candidates(base, filters) if issues else None
        check(self.head(base, branch) == head and self.metadata(slug) == identity, "not_eligible")
        self.identity = identity
        return rid, head, oid, candidates

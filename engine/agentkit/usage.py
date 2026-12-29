"""Local, advisory token counts. Each import represents one non-overlapping observation."""
import argparse
from contextlib import closing, contextmanager
from datetime import datetime
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
import sys

PROVIDERS = {"codex-cli": "codex", "codex-app": "codex",
             "openai-responses": "openai", "anthropic-messages": "anthropic"}
EFFORTS = {"none", "minimal", "low", "medium", "high", "xhigh", "max", "auto"}
LIMIT = 2**53 - 1
MAX_BYTES = 16384
META = {"run_id", "issue", "model", "ended_at", "source"}
COUNTS = ("input", "output", "total", "cached", "cache_write", "reasoning")
APP_ID = 0x4F505531
TABLE = "CREATE TABLE runs (run_id TEXT PRIMARY KEY, data TEXT NOT NULL) WITHOUT ROWID"
GUARDED_ID = 0x4F505532
HOLDS = ("CREATE TABLE holds (run_id TEXT PRIMARY KEY, binding TEXT NOT NULL, "
         "state TEXT NOT NULL CHECK(state IN ('waiting','conflict'))) WITHOUT ROWID")


class UsageError(ValueError):
    """Fixed, printable error code. No input fragments."""


def _check(condition, code="invalid_usage"):
    if not condition:
        raise UsageError(code)


def _keys(obj, required, optional=()):
    _check(type(obj) is dict and required <= obj.keys() <= required.union(optional))


def _pairs(pairs):
    obj = dict(pairs)
    _check(len(obj) == len(pairs))
    return obj


def decode(data):
    """Decode one bounded UTF-8 object. Reject duplicate keys and non-integer numbers."""
    def reject(_):
        raise UsageError("invalid_usage")

    _check(type(data) is bytes and len(data) <= MAX_BYTES)
    try:
        value = json.loads(data.decode("utf-8"), object_pairs_hook=_pairs,
                           parse_constant=reject, parse_float=reject)
    except (ValueError, RecursionError):
        raise UsageError("invalid_usage") from None
    _check(type(value) is dict)
    return value


def _int(n):
    _check(type(n) is int and 0 <= n <= LIMIT)
    return n


def _match(value, pattern, maximum):
    _check(type(value) is str and len(value) <= maximum and re.fullmatch(pattern, value, re.ASCII))
    return value


def _issue(value):
    _match(value, r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?/[A-Za-z0-9_.-]{1,100}#[1-9][0-9]{0,9}", 151)
    owner, repo = value.lower().split("/")
    name = repo.split("#")[0]
    _check("--" not in owner and name not in {".", ".."} and not name.endswith(".git"))
    return value.lower()


def _time(value):
    _match(value, r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z", 20)
    try:
        datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ")
    except ValueError:
        raise UsageError("invalid_usage") from None
    return value


def _attempt_meta(obj):
    source, effort = obj["source"], obj.get("effort")
    _check(type(source) is str and source in PROVIDERS)
    _check(effort is None or (type(effort) is str and effort in EFFORTS))
    rid = _match(obj["run_id"], r"[A-Za-z0-9][A-Za-z0-9_.-]*", 64)
    model = _match(obj["model"], r"[A-Za-z0-9][A-Za-z0-9_.:-]*", 96)
    for label in (rid, model):
        _check(not label.lower().startswith(("sk-", "ghp_", "gho_", "github_pat_", "xoxb-")))
    issue = _issue(obj["issue"]) if obj["issue"] is not None else None
    return dict(schema=1, run_id=rid, issue=issue,
                provider=PROVIDERS[source], source=source, model=model, effort=effort)


def _meta(obj):
    return _attempt_meta(obj) | {"ended_at": _time(obj["ended_at"])}


def _counts(inp, out, cached, write, reasoning):
    total = _int(_int(inp) + _int(out))
    for n in (cached, write, reasoning):
        if n is not None:
            _int(n)
    _check((cached or 0) + (write or 0) <= inp and (reasoning or 0) <= out)
    return dict(input=inp, output=out, cached=cached, cache_write=write,
                reasoning=reasoning, total=total)


def _responses(u):
    _keys(u, {"input_tokens", "output_tokens", "total_tokens"},
          {"input_tokens_details", "output_tokens_details"})
    i, o = u.get("input_tokens_details"), u.get("output_tokens_details")
    i, o = ({} if i is None else i), ({} if o is None else o)
    _keys(i, set(), {"cached_tokens", "cache_write_tokens", "cache_write_tokens_details"})
    _keys(o, set(), {"reasoning_tokens"})
    ttl = i.get("cache_write_tokens_details")
    if ttl is not None:
        _keys(ttl, {"ttl_12h_tokens", "ttl_30m_tokens"})
        _check(sum(map(_int, ttl.values())) == _int(i.get("cache_write_tokens")))
    counts = _counts(u["input_tokens"], u["output_tokens"], i.get("cached_tokens"),
                     i.get("cache_write_tokens"), o.get("reasoning_tokens"))
    _check(counts["total"] == _int(u["total_tokens"]))
    return counts


def normalize(envelope):
    """Validate selected usage counters and metadata, returning a new, flat v1 record."""
    _keys(envelope, META | {"usage"}, {"effort"})
    meta = _meta(envelope)
    source, u = meta["source"], envelope["usage"]
    if source == "openai-responses":
        counts = _responses(u)
    elif source == "codex-cli":
        _keys(u, {"input_tokens", "output_tokens"},
              {"cached_input_tokens", "cache_write_input_tokens", "reasoning_output_tokens"})
        counts = _counts(u["input_tokens"], u["output_tokens"], u.get("cached_input_tokens"),
                         u.get("cache_write_input_tokens"), u.get("reasoning_output_tokens"))
    elif source == "codex-app":
        # Only tokenUsage.last. The cumulative total would count earlier work again.
        _keys(u, {"inputTokens", "outputTokens", "totalTokens", "cachedInputTokens",
                  "reasoningOutputTokens"}, {"cacheWriteInputTokens"})
        counts = _counts(u["inputTokens"], u["outputTokens"], _int(u["cachedInputTokens"]),
                         u.get("cacheWriteInputTokens"), _int(u["reasoningOutputTokens"]))
        _check(counts["total"] == _int(u["totalTokens"]))
    else:
        _keys(u, {"input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"})
        read, write = _int(u["cache_read_input_tokens"]), _int(u["cache_creation_input_tokens"])
        counts = _counts(_int(u["input_tokens"]) + read + write, u["output_tokens"], read, write, None)
    return meta | counts


def _encode(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), allow_nan=False)


def _stored(rid, data):
    _check(type(data) is str)
    obj = decode(data.encode())
    _keys(obj, META | {"provider", "schema", "effort", *COUNTS})
    rebuilt = _meta(obj) | _counts(obj["input"], obj["output"], obj["cached"],
                                   obj["cache_write"], obj["reasoning"])
    _check(rebuilt["run_id"] == rid and _encode(rebuilt) == data)
    return rebuilt


@contextmanager
def _ledger(path, write, *, create=False, access="ordinary"):
    """A dedicated file under a trusted private local directory, never a SQLite URI from input."""
    try:
        name = os.fspath(path)
        _check(type(name) is str and name.endswith(".sqlite") and not name.startswith(("//", "\\\\"))
               and ":" not in os.path.splitdrive(name)[1] and "\0" not in name, "invalid_ledger")
        file = Path(name).absolute()
        _check(not str(file).startswith(("//", "\\\\")), "invalid_ledger")
        if write and create:
            try:
                fd = os.open(file, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            except FileExistsError:
                pass
            else:
                os.close(fd)
        info = file.lstat()
        _check(stat.S_ISREG(info.st_mode) and info.st_nlink == 1, "invalid_ledger")
        if os.name == "posix":
            _check(not info.st_mode & 0o077 and info.st_uid == os.geteuid(), "invalid_ledger")
        uri = file.as_uri() + ("?mode=rw" if write else "?mode=ro")
        with closing(sqlite3.connect(uri, uri=True, isolation_level=None, timeout=5)) as db:
            db.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, MAX_BYTES)
            db.execute("PRAGMA trusted_schema=OFF")
            db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
            identity = db.execute("PRAGMA application_id").fetchone()[0]
            schema = db.execute("SELECT sql FROM sqlite_schema ORDER BY rowid LIMIT 3").fetchall()
            if write and create and not identity and not schema and file.stat().st_size == 0:
                db.execute(TABLE)
                db.execute(f"PRAGMA application_id={APP_ID}")
            elif identity == GUARDED_ID:
                _check(schema == [(TABLE,), (HOLDS,)], "invalid_ledger")
                _check(access in ("guard", "report"), "protected_ledger")
                if access == "report":
                    # All reports, even filtered ones, check holds in the same snapshot as runs.
                    _check(not db.execute("SELECT 1 FROM holds LIMIT 1").fetchone(), "receipt_hold")
            else:
                _check(identity == APP_ID and schema == [(TABLE,)], "invalid_ledger")
                _check(access != "guard", "unprotected_ledger")
            yield db
            db.commit()
    except (OSError, sqlite3.Error, UnicodeError, TypeError, OverflowError):
        raise UsageError("ledger_unavailable") from None


def initialize(path):
    """Explicitly create or validate a private ledger. Never clear an existing one."""
    with _ledger(path, True, create=True):
        pass


def record(path, envelope, *, create=True):
    """Atomically insert one record. Set create=False to require an existing ledger."""
    _check(type(create) is bool)
    row = normalize(envelope)
    rid, data = row["run_id"], _encode(row)
    with _ledger(path, True, create=create) as db:
        found = db.execute("SELECT data FROM runs WHERE run_id=?", (rid,)).fetchone()
        if found:
            _check(found[0] == data, "run_conflict")
            return "duplicate"
        db.execute("INSERT INTO runs VALUES (?, ?)", (rid, data))
        return "recorded"


class _Totals:
    def __init__(self):
        self.runs = 0
        self.first = self.last = None
        self.known = dict.fromkeys(COUNTS, 0)
        self.coverage = dict.fromkeys(COUNTS, 0)

    def add(self, row):
        self.runs += 1
        t = row["ended_at"]
        self.first = min(t, self.first or t)
        self.last = max(t, self.last or t)
        for key in COUNTS:
            if row[key] is not None:
                self.known[key] = _int(self.known[key] + row[key])
                self.coverage[key] += 1

    def result(self):
        counts = {k: self.known[k] if self.coverage[k] == self.runs else None for k in COUNTS}
        return dict(runs=self.runs, first=self.first, last=self.last, counts=counts,
                    known=self.known, coverage=self.coverage)


def summary(path, *, issue=None, budget=None, reserved=0, since=None, until=None, by_model=False,
            by_issue=False):
    """Aggregate [since, until) UTC. Budget and reservation apply only to this selection."""
    _check(type(by_issue) is bool and type(by_model) is bool)
    if by_issue:
        # Private attribution is meaningful only for a complete period.
        _check(issue is None and since is None and until is None, "whole_ledger_required")
        by_model = True
    if issue is not None:
        issue = _issue(issue)
    if since is not None:
        since = _time(since)
    if until is not None:
        until = _time(until)
    _check(not since or not until or since < until)
    _int(reserved)
    if budget is not None:
        _int(budget)
    else:
        _check(reserved == 0)
    totals, groups, parts = _Totals(), {}, {}
    with _ledger(path, False, access="report") as db:
        for rid, raw in db.execute("SELECT run_id, data FROM runs"):
            row = _stored(rid, raw)
            if issue is not None and row["issue"] != issue:
                continue
            if (since and row["ended_at"] < since) or (until and row["ended_at"] >= until):
                continue
            totals.add(row)
            if by_model:
                key = row["source"], row["model"], row["effort"]
                if key not in groups:
                    groups[key] = _Totals()
                groups[key].add(row)
                if by_issue:
                    slot = key, row["issue"]
                    if slot not in parts:
                        _check(len(parts) < 250, "attribution_too_large")
                        parts[slot] = _Totals()
                    parts[slot].add(row)
    result = totals.result()
    if by_model:
        result["by_model"] = [
            dict(source=s, provider=PROVIDERS[s], model=m, effort=e, **g.result())
            for (s, m, e), g in groups.items()
        ]
    if by_issue:
        # Reference existing groups. Exclude individual IDs and per-issue timestamps.
        indexes = {key: i for i, key in enumerate(groups)}
        result["by_issue"] = [
            dict(group=indexes[key], issue=ref, runs=part.runs, known=part.known, coverage=part.coverage)
            for (key, ref), part in parts.items()
        ]
    balance = None if budget is None else budget - reserved - result["counts"]["total"]
    report = dict(schema=1, **result, advisory=True, whole_ledger=issue is None and since is None and until is None,
                  budget=budget, reserved=reserved,
                  remaining=None if balance is None else max(0, balance),
                  over_by=None if balance is None else _int(max(0, -balance)))
    if by_issue:
        # Leave room for a UTF-8 BOM and CRLF when redirecting the CLI.
        _check(len(_encode(report).encode("utf-8")) <= 131072 - 5, "attribution_too_large")
    return report


class _Parser(argparse.ArgumentParser):
    def error(self, message):
        raise UsageError("invalid_arguments")


def _number(text):
    return _int(int(_match(text, r"0|[1-9][0-9]*", 16)))


def main(argv=None):
    parser = _Parser(prog="python -B -m agentkit.usage", allow_abbrev=False, description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("normalize", help="validate one usage envelope from stdin")
    init = commands.add_parser("init", allow_abbrev=False, help="create or validate an explicit private ledger")
    add = commands.add_parser("record", allow_abbrev=False, help="append one envelope from stdin")
    report = commands.add_parser("summary", allow_abbrev=False, help="report selected token counts")
    for cmd in (init, add, report):
        cmd.add_argument("--ledger", required=True, help="dedicated private local .sqlite path")
    for key in ("issue", "since", "until"):
        report.add_argument("--" + key)
    report.add_argument("--by-model", action="store_true")
    report.add_argument("--by-issue", action="store_true",
                        help="private full report including repository names, issue numbers and model groups")
    report.add_argument("--budget", type=_number)
    report.add_argument("--reserved", type=_number, default=0)
    try:
        a = parser.parse_args(argv)
        if a.command == "init":
            initialize(a.ledger)
            result = {"status": "ready"}
        elif a.command == "summary":
            result = summary(a.ledger, issue=a.issue, since=a.since, until=a.until,
                             budget=a.budget, reserved=a.reserved, by_model=a.by_model, by_issue=a.by_issue)
            if a.by_issue:
                print("Private report includes repository names, issue numbers and model groups. "
                      "Keep it outside shared folders.", file=sys.stderr)
        else:
            obj = decode(sys.stdin.buffer.read(MAX_BYTES + 1))
            result = normalize(obj) if a.command == "normalize" else {"status": record(a.ledger, obj)}
    except UsageError as error:
        print(_encode({"error": str(error)}))
        return 2
    except OSError:
        print(_encode({"error": "io_error"}))
        return 2
    print(_encode(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

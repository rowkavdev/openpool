"""Two local MCP tools for one OpenPool conversation. Run with python -I -B."""

import asyncio
import logging
import os
from pathlib import Path
import stat
import sys
from threading import Lock
import time
from uuid import uuid4

from mcp import types
from mcp.server.lowlevel import Server
from mcp.server.stdio import stdio_server

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "engine"))
from agentkit import selection
from agentkit.planner import Allowance, Planner
from registry.local import LocalDirectory


OFFER, REVIEW = "openpool_offer", "openpool_review"
COVERAGE = ("unknown", "known")


def _local(path):
    raw = os.fspath(path)
    if (not os.path.isabs(raw) or raw.replace("\\", "/").startswith("//")
            or ":" in os.path.splitdrive(raw)[1]):
        raise ValueError
    return Path(raw)


def _read(path):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
        raise ValueError
    with path.open("rb") as stream:
        return selection.loads(stream.read(selection.MAX_INPUT + 1))


def _rules(data, end):
    if "windows" not in data:
        return {}
    windows = data["windows"]
    selection._object(windows, "", "weekly session")
    if not windows:
        raise ValueError
    for rule in windows.values():
        selection._object(rule, "resetsAt ceiling")
        selection._int(rule["resetsAt"], end)
        selection._int(rule["ceiling"], 1, 100)
    return windows


class _Meter:
    """Only in-memory high-water marks for this process and these fixed windows."""

    def __init__(self, rules):
        self.rules = rules
        self.observed = 0
        self.used = {name: 0 for name in rules}

    def check(self, data, now):
        selection._object(data, "observedAt allowed complete windows")
        observed = selection._int(data["observedAt"])
        windows = data["windows"]
        selection._object(windows, " ".join(self.rules))
        used = {}
        for name, rule in self.rules.items():
            sample = windows[name]
            selection._object(sample, "resetsAt used")
            if selection._int(sample["resetsAt"]) != rule["resetsAt"]:
                raise ValueError
            used[name] = selection._int(sample["used"], 0, 100)

        # A denied or over-ceiling reading must not be undone by an older file.
        ok = self.observed <= observed and 0 <= now - observed <= 120
        self.observed = max(self.observed, observed)
        for name, value in used.items():
            ok = ok and self.used[name] <= value < self.rules[name]["ceiling"]
            self.used[name] = max(self.used[name], value)
        if not ok or data["allowed"] is not True or data["complete"] is not True:
            raise ValueError


def connect(private, directory):
    """The operator supplies two absolute local locations at process startup."""
    folder = _local(private)
    studio = LocalDirectory(_local(directory))
    period_end = None
    meter = None
    invalid_guard = False

    def clock():
        # Planner checks again after the directory and ledger reads. A process
        # must not carry an offer across the end of its host's budget period.
        guarded = meter is not None and bool(meter.rules)
        if guarded:
            sample = _read(folder / "reading.json")
        now = int(time.time())
        if period_end is not None and now >= period_end:
            raise ValueError
        if guarded:
            meter.check(sample, now)
        return now

    def allowance():
        nonlocal period_end, meter, invalid_guard
        # Pin before the first meter check. If the first configuration cannot
        # even be parsed, require a restart rather than risk a silent downgrade.
        if invalid_guard:
            raise ValueError
        try:
            data = _read(folder / "allowance.json")
        except ValueError:
            invalid_guard = meter is None
            raise
        invalid_guard = meter is None and type(data) is dict and "windows" in data
        selection._object(data, "limit reserved allowed expiresAt", "windows")
        end = selection._int(data["expiresAt"])
        rules = _rules(data, end)
        if meter is None:
            if not rules and end <= clock():
                raise ValueError
            period_end, meter = end, _Meter(rules)
            invalid_guard = False
        if end != period_end or rules != meter.rules:
            raise ValueError
        clock()
        return Allowance(data["limit"], data["reserved"], data["allowed"])

    return Planner(ledger=folder / "period.sqlite", directory=studio,
                   approvals=lambda: _read(folder / "approvals.json"), allowance=allowance, clock=clock)


def _option(row):
    # Project only the approved fields, even if the host adds diagnostics later.
    selection._identity(row["id"])
    if (row["scope"] not in selection.SCOPES or row["effort"] not in selection.EFFORTS
            or row["holdCoverage"] not in COVERAGE):
        raise ValueError
    for rating in (row["need"], row["impact"]):
        if rating is not None and (type(rating) is not int or not 1 <= rating <= 5):
            raise ValueError
    return {key: row[key] for key in ("id", "scope", "effort", "need", "impact", "holdCoverage")}


def _held():
    return {"status": "held", "authorized": False}


class Conversation:
    """Pair each reply with the offer that prompted it, even for identical lists."""

    def __init__(self, planner):
        self.planner = planner
        self._pending = None
        self._lock = Lock()

    def call(self, name, arguments):
        # Keep replacement and consumption in the same order as the planner calls.
        with self._lock:
            return self._call(name, arguments)

    def _call(self, name, arguments):
        previous, self._pending = self._pending, None
        try:
            if name == OFFER and type(arguments) is dict and not arguments:
                rows = self.planner.offer()
                if type(rows) is not list or not 1 <= len(rows) <= selection.MAX_OPTIONS:
                    return _held()
                options = [_option(row) for row in rows]
                ids = {row["id"] for row in options}
                if len(ids) != len(options):
                    return _held()
                # A public correlation ID carries no host data or authority.
                # A new process also gets fresh IDs, even for the same issue list.
                offer_id = uuid4().hex
                self._pending = (offer_id, ids)
                return {"status": "offered", "offerId": offer_id, "options": options,
                        "authorized": False}
            # Malformed attempts consume the outstanding offer too. Never pass a
            # policy, path, prompt, receipt or other client object to the host.
            choice = None
            if (name == REVIEW and previous is not None and type(arguments) is dict
                    and set(arguments) == {"id", "offerId"}
                    and type(arguments["offerId"]) is str and arguments["offerId"] == previous[0]):
                value = arguments["id"]
                if type(value) is str and value in previous[1]:
                    choice = value
            result = self.planner.review(choice)
            if (choice is not None and result["status"] == "suggested"
                    and result["authorized"] is False and result["selected"] == choice
                    and result["holdCoverage"] in COVERAGE):
                return {"status": "suggested", "id": choice, "authorized": False,
                        "holdCoverage": result["holdCoverage"]}
        except Exception:
            # SDK error text can reach the model. Never propagate host exceptions.
            pass
        return _held()


def make_server(planner):
    app = Server("openpool-planner", version="2.0.0")
    conversation = Conversation(planner)
    annotations = types.ToolAnnotations(readOnlyHint=True, destructiveHint=False,
                                        idempotentHint=False, openWorldHint=False)

    @app.list_tools()
    async def tools():
        return [
            types.Tool(name=OFFER, annotations=annotations,
                       description="Get a fresh offerId and locally reviewed options. Replaces any previous offer. "
                       "No permission to work. Unknown hold coverage means availability is unconfirmed.",
                       inputSchema={"type": "object", "properties": {}, "additionalProperties": False}),
            types.Tool(name=REVIEW, annotations=annotations,
                       description="Return one exact issue id and the offerId from that same offer. "
                       "One attempt consumes the offer. Never starts or claims work. Stop if held.",
                       inputSchema={"type": "object", "properties": {
                           "id": {"type": "string", "minLength": 5, "maxLength": 151},
                           "offerId": {"type": "string", "minLength": 32, "maxLength": 32,
                                       "pattern": "^[0-9a-f]{32}$"}},
                           "required": ["id", "offerId"], "additionalProperties": False}),
        ]

    # Validate at the one-shot boundary. Automatic SDK validation can quote bad
    # argument values and would skip consumption of malformed review attempts.
    @app.call_tool(validate_input=False)
    async def call(name, arguments):
        return conversation.call(name, arguments)

    return app


async def serve(planner):
    app = make_server(planner)
    async with stdio_server() as (reader, writer):
        await app.run(reader, writer, app.create_initialization_options())


if __name__ == "__main__":
    logging.disable(logging.CRITICAL)
    try:
        if len(sys.argv) != 3:
            raise ValueError
        asyncio.run(serve(connect(*sys.argv[1:])))
    except Exception:
        sys.exit("OpenPool planner unavailable. Check the local setup.")

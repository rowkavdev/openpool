"""Two local MCP tools for one OpenPool conversation. Run with python -I -B."""

import asyncio
import logging
import os
from pathlib import Path
import stat
import sys
import time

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


def connect(private, directory):
    """The operator supplies two absolute local locations at process startup."""
    folder = _local(private)
    studio = LocalDirectory(_local(directory))
    period_end = None

    def clock():
        # Planner checks again after the directory and ledger reads. A process
        # must not carry an offer across the end of its host's budget period.
        now = int(time.time())
        if period_end is not None and now >= period_end:
            raise ValueError
        return now

    def allowance():
        nonlocal period_end
        data = _read(folder / "allowance.json")
        if (type(data) is not dict or set(data) != {"limit", "reserved", "allowed", "expiresAt"}
                or type(data["expiresAt"]) is not int or not clock() < data["expiresAt"] <= 2**53 - 1
                or (period_end is not None and data["expiresAt"] != period_end)):
            raise ValueError
        period_end = data["expiresAt"]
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
    """One serial stream per planner. Track only IDs actually exposed in this stream."""

    def __init__(self, planner):
        self.planner = planner
        self.visible = set()

    def call(self, name, arguments):
        previous, self.visible = self.visible, set()
        try:
            if name == OFFER and type(arguments) is dict and not arguments:
                rows = self.planner.offer()
                if type(rows) is not list or not 1 <= len(rows) <= selection.MAX_OPTIONS:
                    return _held()
                options = [_option(row) for row in rows]
                ids = {row["id"] for row in options}
                if len(ids) != len(options):
                    return _held()
                self.visible = ids
                return {"status": "offered", "options": options, "authorized": False}
            # Malformed attempts consume the outstanding offer too. Never pass a
            # policy, path, prompt, receipt or other client object to the host.
            choice = None
            if name == REVIEW and type(arguments) is dict and set(arguments) == {"id"}:
                value = arguments["id"]
                if type(value) is str and value in previous:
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
    app = Server("openpool-planner", version="1.0.0")
    conversation = Conversation(planner)
    annotations = types.ToolAnnotations(readOnlyHint=True, destructiveHint=False,
                                        idempotentHint=False, openWorldHint=False)

    @app.list_tools()
    async def tools():
        return [
            types.Tool(name=OFFER, annotations=annotations,
                       description="Replace the shortlist with locally reviewed options. "
                       "No permission to work. Unknown hold coverage means availability is unconfirmed.",
                       inputSchema={"type": "object", "properties": {}, "additionalProperties": False}),
            types.Tool(name=REVIEW, annotations=annotations,
                       description="Return one exact ID from the current shortlist for advisory review. "
                       "One attempt consumes the offer. Never starts or claims work. Stop if held.",
                       inputSchema={"type": "object", "properties": {"id": {
                           "type": "string", "minLength": 5, "maxLength": 151}},
                           "required": ["id"], "additionalProperties": False}),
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

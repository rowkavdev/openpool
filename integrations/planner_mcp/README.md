# OpenPool planner over stdio

An optional two-tool MCP adapter for [the local planner](../../docs/planner.md). The core has no new dependencies. No studio listener, HTTP transport, GitHub access or model is required.

| Tool | Input | Result |
| --- | --- | --- |
| `openpool_offer` | `{}` | `offered` and up to ten approved options, replacing the previous offer |
| `openpool_review` | `{"id":"example/core#4"}` | `suggested`, the exact ID and its hold coverage, after a fresh check |

Every response includes `authorized: false`. A failed check returns only `{"status":"held","authorized":false}`. Read `structuredContent.status` even on protocol success. Stop on a hold. Never automatically retry a paid model turn. A suggested issue is for human review only. No result grants permission, reserves an issue or starts work.

## Offline check

Use a dedicated Python 3.11+ virtual environment. The only direct package is the [official MCP Python SDK](https://github.com/modelcontextprotocol/python-sdk), pinned separately in [requirements.txt](requirements.txt). From a trusted checkout root, use that environment’s interpreter.

```sh
python -m pip install -r integrations/planner_mcp/requirements.txt
python -I -B integrations/planner_mcp/test_server.py -v
```

Installation needs an approved package source or local wheel cache. Tests use synthetic temporary state and a real client/server stdio session. They exercise revoked approval, changed usage, period expiry, withdrawal, malformed and concurrent replies, and missing state. No client configuration is changed.

## Host setup

Use a trusted local copy outside the repository under review. Keep the following files together in a private, non-synced directory. Use regular files and trusted local parents. Do not let the model read or edit that directory.

- `approvals.json` can be saved from [Work in the local studio](../../docs/work.md). It contains only your reviewed [approval object](../../docs/choosing.md), with `fixture` false. Public records often lack hold data. They are excluded unless you explicitly set `allowUnknownHolds` true. The resulting `unknown` marker means availability is unconfirmed.
- `period.sqlite` is an existing dedicated [usage ledger](../../docs/usage.md). The adapter never creates or resets it. Record usage outside this process.
- `allowance.json` has four required keys. For example, `{"allowed":false,"limit":4000,"reserved":250,"expiresAt":0}` is deliberately disabled. Supply a future integer Unix expiry in seconds and set `allowed` true only after independently checking the baseline. The planner deducts all recorded usage and the reserve from the **total** token ceiling. This estimate cannot enforce a spend limit.

The separate studio input is the existing `directory.sqlite.public` from public mode. Refresh stale listings independently. The adapter only reads local snapshots.

For a trusted stdio client, use the absolute path to that environment’s Python executable as the command. Supply these **five separate arguments** in order. Replace the placeholders locally.

```json
["-I", "-B", "<absolute checkout>/integrations/planner_mcp/server.py", "<absolute private directory>", "<absolute studio directory>/directory.sqlite.public"]
```

Use one process per conversation and budget period. Restart when the expiry changes. Keep launch arguments and logs private. Do not forward credentials or attach a remote transport. A client with separate filesystem or shell access could bypass this separation. Use host permissions to isolate the state.

## Optional percentage guard

Use [Limits in the studio](../../docs/work.md#plan-around-a-reset) or add `windows` to `allowance.json` to require both the token check and a host reading on every offer and review. With this field omitted, the adapter ignores `reading.json`. It never estimates percentages from tokens or queries an account.

Example `allowance.json` with synthetic times in Unix seconds

```json
{"allowed":true,"limit":4000,"reserved":250,"expiresAt":1800000600,
 "windows":{"weekly":{"resetsAt":1800001200,"ceiling":80}}}
```

Matching private `reading.json` from a trusted host at time 1800000000

```json
{"observedAt":1800000000,"allowed":true,"complete":true,
 "windows":{"weekly":{"resetsAt":1800001200,"used":79}}}
```

Use `weekly`, `session` or both. Set expiry no later than the earliest reset. Replace the reading atomically with exactly the configured windows and matching resets. Both flags must be true. Times and percentages must be integers. Each `used` (0–100) must stay **below** its `ceiling` (1–100). A reading must be 0–120 seconds old, including after ledger reads.

The first check pins the mode, expiry, resets and ceilings even if the reading fails. Restart after correcting an unreadable first allowance or invalid initial guard, or to change rules or periods. Observation time and counters cannot decrease within a process, even after a well-formed denied reading. The adapter keeps these checks in memory only. The host is responsible for trustworthy readings and continuity across restarts. Passing both checks does not predict the cost of a future turn.

## What the model sees

Only the offered IDs and their local scope, effort, need, impact and hold coverage. Share those ratings only with a client you trust. The review tool accepts one string ID. The planner rechecks the policy, directory, clock, allowance and whole ledger. Any review attempt reaching the handler consumes the offer, even a bad reply. A new offer replaces the old one. An ID alone cannot distinguish two offers containing that same ID. Serialize the conversation and discard delayed replies.

Offer lifetime is at most 120 seconds. Recording the cost of a planning turn can invalidate the choice. An empty or changed shortlist can indirectly reveal that eligibility changed. No private snapshot, reason, budget, receipt or issue text is returned. Recheck the current issue and obtain permission yourself.

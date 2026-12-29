# Hold planning until final receipts arrive

An optional Python host can protect a single local period. All summaries then fail closed while **any** attempt is waiting or conflicted. This includes filtered reports, the ordinary Planner and the MCP adapter. MCP callers receive a generic hold. Existing ledgers keep their current format unless explicitly upgraded.

## Enable once

Start with a verified [private ledger](usage.md). Stop writers, reconcile any prior calls, verify the whole-period baseline and keep a consistent private backup. Use a fresh period only for a known zero baseline. Use Python 3.11+ and SQLite with durable writes under a trusted local directory.

```python
from agentkit import guard

guard.protect(period_ledger)  # Operator action only, once, while quiescent.
```

This one-way transaction validates existing receipts, preserves them, adds one `holds` table and changes the SQLite application ID. It refuses a missing, already protected or nonzero-user-version database. Upgrade readers first. Old releases reject the file. Current ordinary `usage.record`, CLI imports, `initialize`, `receipts.check_attempt` and `record_response` reject it too. Use the following host API for **every** new attempt. Do not mix it with the in-memory Calls example. No extra dependencies, server settings or persistent companion files are needed.

To check a saved ledger on its own, follow [Check just the ledger](../integrations/planner_mcp/PREFLIGHT.md#check-just-the-ledger). The read-only check distinguishes a pending final, a receipt awaiting confirmation and a conflict. It cannot clear a hold or authorize work. A clean ledger still needs a fresh offer and full checks.

## Register and settle

The host independently decides permission, issue, current eligibility and capacity. A suggestion cannot grant authority. Keep a durable host record of the decision, attempt ID and actual final observation. Never give the chooser control of file paths, IDs or callbacks.

```python
from agentkit import guard

# After independent approval, before any possible charge.
guard.register(period_ledger, run_id=attempt.id, source="openai-responses",
               model=attempt.model, issue=decision.issue, effort=attempt.effort)

# Later, from the trusted host's final callback, including after restart.
status = guard.deliver(period_ledger, run_id=attempt.id, counters=final_usage,
                       ended_at=attempt.original_completion_utc)
```

Proceed only after registration returns successfully. Assign a unique local ID to each billable attempt, including retries. For unrelated accounting, use `issue=None`. Omit effort when unknown. Support for final [receipt shapes](receipts.md) includes Responses, Messages and Codex CLI. For `codex-app` pass only the exact `tokenUsage.last` counter dictionary from [the usage format](usage.md), never an overlapping turn or cumulative total. The host must establish finality.

- Independent attempts may register concurrently and settle out of order. One writer wins a given ID. Missing counters never expire into zero. Late receipts still count after authority expires.
- A successful delivery inserts the normalized row and removes its hold in one SQLite transaction. Replay with the original counters and UTC time returns `duplicate`. Unknown IDs are rejected. A malformed final leaves a hold, including malformed redelivery of a settled ID. A corrected exact delivery clears that hold.
- A different valid observation for an already recorded ID leaves that row unchanged and commits a permanent conflict hold. New registrations stop. Other outstanding receipts may still settle. No replay clears a conflict.
- On restart, keep permission disabled. Check `guard.outstanding(period_ledger)` privately for waiting and conflict IDs. Reconcile **all** independent records, including interrupted callbacks, before resuming. A transaction lost before commit cannot remember an uncommitted observation. Redeliver only a verified original final. Never repeat the work to obtain a missing receipt. On uncertainty or conflict stop and reconcile offline. There is no automatic retry, expiry or force-clear.

## Limits

Reports read a consistent snapshot. Neither a report nor registration reserves budget. Hosts must coordinate concurrent grants and recheck spend limits. An already completed read cannot see later registrations. All participating hosts must use the same correct period file. Replacing, restoring or modifying the file outside the API can lose history. A valid ordinary replacement still looks ordinary to a reader. Keep independent host evidence, protect SQLite recovery files and never reset the database to resolve a hold. Source rollback does not downgrade private data.

From `engine/` run `python -B -S -m unittest discover -s tests -p test_agent_guard.py`. The synthetic tests interrupt short-lived processes inside SQLite writes. The optional MCP integration test also exercises pending and conflicted receipts over stdio.

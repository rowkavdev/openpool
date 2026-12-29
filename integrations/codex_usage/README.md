# Count a completed Codex turn

Use this optional adapter when your trusted Python host already receives a final Codex CLI event. It records reported token counts **after work**. No starting token estimate is required. Check subscription limits separately with a fresh [account reading](../codex_meter/README.md).

Try the fictional example from the repository root with Python 3.11+ and SQLite.

```sh
python -I -B -S integrations/codex_usage/demo.py
python -I -B -S integrations/codex_usage/test_turn.py
```

The sample turn used 1,000 input and 200 output tokens. The total is **1,200**. Cache reads and writes are already included in input. Reasoning is part of output. Delivering the same receipt twice adds zero the second time.

## Connect an existing host

Use the existing [protected local ledger](../../docs/guard.md) and put the trusted repository root and its `engine` directory on your host's Python import path. Do not initialize, upgrade or replace a real period in a callback. Ledger preparation is a separate operator decision.

```python
from agentkit import guard
from integrations.codex_usage.turn import finish

# Before any possible charge, after the host has independently approved work.
guard.register(period, run_id=job.id, source="codex-cli", model=job.model,
               issue=job.issue, effort=job.configured_effort)

# Later, in the trusted completion handler.
result = finish(period, run_id=job.id, ended_at=job.completed_utc,
                completion=original_final_bytes,
                verified_single_turn=job.verified_single_turn)
```

1. Bind one stable local ID to this independently approved attempt. Preserve the original completion time in UTC seconds and the host's decision across restarts. A new billable attempt gets its own ID.
2. Set `verified_single_turn` to true only after the host verifies a fresh, isolated invocation with exactly one complete turn, one matching final receipt and no overlapping work. Exclude resumed threads, incomplete runs, uncertain retries and repeated or conflicting terminal events. The field is a host assertion. This helper cannot establish finality from the event alone.
3. Pass the **original single terminal JSON event** as UTF-8 bytes, up to 16 KiB. Follow the [existing CLI receipt contract](../../docs/receipts.md). Require exactly `type` equal to `turn.completed` and `usage` containing integer `input_tokens`, `cached_input_tokens` and `output_tokens`. Optional `cache_write_input_tokens` and `reasoning_output_tokens` stay unknown when missing or null. Reject additional fields, duplicate keys and invalid totals. Never pass transcripts or strip fields to make an event fit.
4. Display `result["counts"]["total"]` for this one turn. `status` is `recorded` or `duplicate`. Only a newly committed record has a nonzero `added` value when tokens were used. For period totals use [usage.summary](../../docs/usage.md) after all pending receipts settle. Never sum callback responses to reconstruct a period.
5. On any failure keep planning paused and reconcile using the [protected ledger guidance](../../docs/guard.md). Missing usage never becomes a zero. Redeliver a verified original with the same ID and time after a delivery failure. A malformed repeat restores a hold. A conflicting valid receipt blocks new registrations. Do not repeat the work to recover a missing receipt.

## Limits

Desktop `turn/completed` events do not carry an authoritative complete token count in the supported schema. A thread's cumulative balance, the latest breakdown, repeated notifications and individual upstream responses cannot establish a whole turn. The adapter rejects all of them. Never rewrap one as a CLI event or also import the same work through another path.

The host remains responsible for provenance, eligibility, fresh capacity and authorization. The adapter cannot verify model identity, enforce spending or infer a percentage, price, credit balance or reset from token counts. It opens no provider connections, reads no account history and runs no commands. Keep unencrypted ledger files, host records and receipts in a trusted private directory outside repositories and sync folders.

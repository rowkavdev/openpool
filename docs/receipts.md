# Record usage in a Python host

Call the adapter in the trusted host's existing completion handler. Pass just the final usage object and your own stable metadata. It uses the [local token ledger](usage.md) and requires Python 3.11+ with SQLite. Use an existing private ledger for a verified budget period.

```python
from agentkit.receipts import record_response

status = record_response(
    ledger, source="openai-responses", usage=response.usage,
    run_id=call.id, ended_at=call.completed_utc, issue=call.issue,
    model=call.model, effort=call.configured_effort,
)
```

Here `call` is your local record. Keep the same opaque ID and UTC timestamp across redelivery, for example `call-17` and `2026-01-04T13:20:11Z`. Use `issue="example/core#12"` or `None` for unattributed work. Omit `effort` if the configured setting is unknown. Never infer it from token counts.

For a fixed source, model and issue you can bind them once with the standard library.

```python
from functools import partial

capture = partial(record_response, ledger, source="anthropic-messages",
                  model="example-b", issue="example/core#12")
status = capture(usage=message.usage, run_id=call.id, ended_at=call.completed_utc)
```

## Register an attempt

For durable holds across ordinary planners and MCP conversations, use [a protected ledger](guard.md).
Choose that option before integrating writers. It replaces the ordinary import and callback paths.

For a complete example run `python -I -B -S examples/host/demo.py` from the repository root. The [host example](../examples/host/README.md) stops planning while final usage is missing. Import the [fictional summary](../examples/host/sample-summary.json) in **Usage → Open summary** to inspect the two issues.

A trusted host can call `agentkit.receipts.check_attempt` with the existing ledger path, source, run ID, model, issue and optional effort before a new billable attempt. This checks metadata and committed IDs without writing. Register attempts serially. Two independent callers could both pass before either writes. Keep your own durable pending records, reconcile them after restarts and use the original callback for a redelivery.

## Choose one final observation

| Source | Host passes | Accounting |
|---|---|---|
| `openai-responses` | [ResponseUsage](https://github.com/openai/openai-python/blob/main/src/openai/types/responses/response_usage.py) | Checks total and any cache lifetime breakdown. Cached input and reasoning output are subsets. |
| `anthropic-messages` | Final [Messages Usage](https://github.com/anthropics/anthropic-sdk-python/blob/main/src/anthropic/types/usage.py) | Adds ordinary input, cache reads and creations once. Both cache counts must be explicit, including zero. Output is inclusive. The v1 ledger leaves reasoning unknown, even when [thinking details](https://github.com/anthropics/anthropic-sdk-python/blob/main/src/anthropic/types/output_tokens_details.py) exist. |
| `codex-cli` | `event["usage"]` from [turn.completed](https://github.com/openai/codex/blob/main/codex-rs/exec/src/exec_events.rs) | Requires a mapping with input, output and at least one Codex-specific counter. Two bare counts can be confused with incomplete Messages input. |

The adapter accepts mappings and trusted Python usage models exposing explicit field sets or ordinary instance fields. It reads selected counters and skips known unrelated Messages fields. Unexpected fields fail closed. Omitted SDK defaults stay unknown when the SDK provides explicit field sets. No SDK import, serialization of provider objects, network request or background listener is required.

## Delivery contract

- Use a private, local `.sqlite` file per budget period. At the start of a verified zero period, call `usage.initialize(ledger)` once. Otherwise import existing records and verify the baseline. The completion handler refuses to create a missing ledger. Stop on any unexplained gap. Keep the unencrypted ledger and sidecars outside shared folders and source control.
- `recorded` means one committed observation. `duplicate` means the same normalized row already exists, including a manual import. Conflicting metadata or counters for the same ID raise `agentkit.usage.UsageError("run_conflict")`. Handle all usage errors before trusting the balance.
- Redelivery reuses the ID. A separate billable attempt gets a separate ID. Never combine overlapping receipts, partial stream updates, cumulative app counters or interim snapshots. The adapter cannot verify finality, recover a call lost before recording, detect identical calls under different IDs or count hidden retries.
- Use `agentkit.usage.summary(ledger, by_model=True)` to inspect coverage and effort. A local budget is advisory. No account percentage or spending cutoff follows from a receipt.

Offline verification from `engine/` uses `python -B -m unittest discover -s tests -p test_receipts.py`. Fixtures mirror public field shapes and exercise the real SQLite ledger without a provider SDK or account.

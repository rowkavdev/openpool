# Charge final usage to the reviewed issue

From a trusted checkout, with Python 3.11+ and SQLite, run the fictional example and its tests. No provider SDK or account is involved.

```sh
python -I -B -S examples/host/demo.py
python -I -B -S examples/host/test_calls.py -v
```

The [planner](../../docs/planner.md) sees committed usage. In the test a final callback is missing and the ledger alone still offers four choices. [Calls](calls.py) keeps the host's allowance disabled across conversations until every registered attempt has a receipt. An absent receipt never becomes a zero charge. The existing [receipt adapter](../../docs/receipts.md) handles counters and duplicate detection.

## Attach to a trusted host

Make `engine/` and this example directory importable in the trusted host. Use one `Calls` per **reconciled period** and a separate real Planner for each conversation. Supply the absolute private ledger path, current allowance function, directory reader and policy loader from your host. Never take these from a model or repository. Use the existing ledger for that period. Only the demo initializes a new one.

```python
from calls import Calls

calls = Calls(period_ledger, current_allowance)
planner = calls.planner(directory=directory, approvals=read_approvals)
options = planner.offer()                  # Only these rows go to the chooser.
# After receiving one exact ID paired with this offer, keep the result private.
suggestion = planner.review(returned_id) if options else None
```

Stop on a hold. A suggestion has `authorized: false`. Independently check identity, current eligibility, permission and spend policy. If the host declines, do nothing. Otherwise bind the host's **own** decision to its existing call record before the attempt. Never copy the suggested ID into the decision as a shortcut.

```python
finish = calls.expect(
    suggestion, host_issue=decision.issue, run_id=attempt.id,
    source="openai-responses", model=attempt.model,
    effort=attempt.configured_effort if record_effort else None,
)
# Retain this specific callable with the attempt. Later, on final delivery:
status = finish(counters=response.usage, ended_at=attempt.completed_utc)
```

Registration checks metadata against the receipt rules and refuses an ID already recorded in the period ledger. An invalid ID or model alias stops the attempt before the callback is created. This binds accounting only. It cannot attest to the decision or start work. Pass just the trusted final usage object. For `anthropic-messages` use final message usage, for `codex-cli` the completed turn's usage mapping. Keep source, safe model alias and optional configured effort from the host. Never infer effort from task size or reasoning tokens.

- Assign each billable attempt its own stable, period-unique [run ID](../../docs/usage.md#envelope-and-api). A delivery retry uses the **same callback** and original UTC completion time. `recorded` and `duplicate` both acknowledge the observation. A new billable retry needs independent review and its own callback.
- Stop on errors. If counters are missing or malformed, keep the attempt outstanding until a verified final delivery succeeds. A conflict blocks planning for this instance even after a matching replay. Reconcile against the host's durable attempt records before resuming. Never reset the ledger to clear a hold.
- Serialize planning and attempt registration in one host. Completions can arrive concurrently or out of order. This example keeps pending IDs and conflicts in memory. It cannot detect unregistered calls, crashes, hidden retries or other processes. Keep `current_allowance` disabled until the host has checked all outstanding records, including after restart.
- A paid chooser's own cost also matters. Record that separately as unattributed usage when appropriate. If the ledger changes before review, discard the stale offer. Never retry a paid turn automatically.

## Expected synthetic results

With a total ceiling of 3,500 and a reserve of 250, the initial estimate is 3,250. The demo replays each delivery once.

| Final usage | Issue | Charged once | Remaining | Choices |
| --- | --- | ---: | ---: | ---: |
| Responses, high effort | example/core#4 | 900 | 2,350 | 4 → 3 |
| Codex CLI, separate attempt | example/core#4 | 1,200 | 1,150 | 3 → 1 |
| Messages, cache included | example/core#5 | 650 | 500 | 1 → 0 |

Open [sample-summary.json](sample-summary.json) in the studio under **Usage → Open summary**. Choose **Project** and `example/core`. Six deliveries produce three records. The private issue report attributes 2,100 tokens to the first issue and 650 to the second. Future planning always uses the **whole ledger**. This is advisory accounting. It cannot reserve capacity, predict a turn's cost or enforce a provider limit.

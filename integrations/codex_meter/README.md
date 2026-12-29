# Codex subscription windows

To see the percentages used and upcoming resets in a trusted local tab, use the [optional private paste adapter](PASTE.md). It needs an existing client reading. The result is for human review only.

## A Codex account reading for adapter 2

Optional Python 3.11+ helper for the [percentage guard](../planner_mcp/README.md#optional-percentage-guard). It only transforms bytes in memory. It cannot collect a reading, identify the active account, touch a file or authorize work.

## Trusted host

Use only a complete, already collected v2 `account/rateLimits/read` result. Keep its original observation time. Independently pin the expected account and plan and verify that only the ordinary included Codex pool applies. If another model, service tier, credit source or limit could apply, stop. Never filter a response down to a supported shape.

```python
import json
from integrations.codex_meter.reading import to_reading

reading = to_reading(
    response_bytes, observed_at=observed_unix_seconds, now=current_unix_seconds,
    account_id=expected_account_id, plan_type=expected_plan,
    allowance=allowance_bytes,
)
payload = json.dumps(reading, separators=(",", ":")).encode("utf-8")
```

Both inputs are original UTF-8 JSON bytes, at most 64 KiB each. Supply the result object without a transport envelope and the same private `allowance.json` used by the adapter. Use integer Unix seconds. Keep all inputs outside model control and logs.

### Invalidate on failure

Serialize updates with tool calls. The trusted host owns the private file. Use a guarded allowance with `windows`. A token-only allowance ignores `reading.json`.

1. Atomically replace `reading.json` with `payload` **even when the mapper returns None**. That encodes as JSON `null`, which the guard rejects. Skipping replacement can leave a recent success usable.
2. If collection or conversion fails before a payload exists, invalidate the old file with JSON `null`. Stop calls on any failure or denial. If replacement itself fails, keep calls blocked until a fresh reading has been safely installed.
3. Resume only after a new, independently verified reading passes. Never redate an old sample. See [the synthetic host](check_guard.py) for failure and recovery checks.

## Supported subset

- Require the full `GetAccountRateLimitsResponse`, including explicit nullable fields. No sparse updates. Require a matching visible ASCII account ID (1–256 characters), pinned `plus` or `pro` plan and exactly one named `codex` bucket. Its legacy `rateLimits` mirror must agree including types and window positions.
- Require a boolean `ordinaryUsageAllowed`, `spendControlReached: false` and null `limitName`, `normalModelSlug`, `individualLimit`, `rateLimitReachedType` and `rateLimitUpsell`. Reset credits must be null or exactly `{"availableCount":0,"credits":[]}`. Reject unknown fields, duplicate keys and non-integer numbers.
- `credits` must be null or a complete inactive snapshot such as `{"hasCredits":false,"unlimited":false,"balance":"0.00"}`. Both flags must be boolean false. The balance must be null or the ASCII string `"0"` optionally followed inside the string by a decimal point and one or more zeros. Numeric zero, signs, whitespace, leading zeros, exponents and nonzero amounts are rejected. Both copies must match exactly, even for zero strings.
- A 10,080-minute week is required. A 300-minute session may accompany it in either slot. A lone week must be primary with explicit null secondary. Require exactly the configured windows, matching future resets within each duration and a live, enabled allowance expiring by the earliest reset.
- Keep the actual 0–100 whole percentages and original observation time (age 0–120 seconds). A known ordinary-usage denial or any stop-at ceiling reached produces a complete reading with `allowed: false` and the real counters. Missing data never becomes zero.

The helper cannot detect omitted upstream constraints, a falsely refreshed timestamp or a changed account behind a trusted input. No provider feed is assumed to match this subset. The guard still checks freshness, pinned rules and rollback. The planner checks the ledger separately. Restart the host and adapter when changing accounts, plans or periods.

## Offline checks

From a trusted checkout root, run the first check with the standard library alone. The second uses the existing optional MCP environment, a disposable synthetic host and real stdio.

```sh
python -I -B -S integrations/codex_meter/test_reading.py -v
python -I -B integrations/codex_meter/check_guard.py -v
```

See [the synthetic example](test_reading.py) for complete input shapes.

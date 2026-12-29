# A private Codex reading for a local tab

Use this only when a trusted client **already has** a complete v2 `account/rateLimits/read` result. This helper reads no account, runs no commands and makes no connection. A screenshot, update notification, chat or usage log cannot supply this input.

1. Have the client check the active account and plan independently. Keep the full response and both checks inside that client. Record the original observation time in whole Unix seconds. Never refresh a timestamp on cached data.
2. Display only the resulting short line locally. It contains usage percentages and exact times, which can still be sensitive. Avoid shared clipboard history, logs, chat and public pages.
3. In a trusted local OpenPool tab that accepts `codex-windows` version 1, paste the line before it expires. Check both reset times. Decide separately how many percentage points to keep or make available before each reset. A new reset or changed account needs a new reading and a new review.

## For the client developer

Python 3.11+ with the standard library, from a trusted source checkout. Clear the previous preview **before** each refresh, including when collection fails.

```python
from integrations.codex_meter.paste import Unavailable, to_paste

try:
    preview = to_paste(
        response_bytes, observed_at=original_observation_seconds,
        account_id=expected_account_id, plan_type=expected_plan,
    ).decode("ascii")
except Unavailable:
    preview = None
```

Pass original UTF-8 JSON result bytes without a transport envelope. Alternatively the client may send one UTF-8 object to `python -I -B -S integrations/codex_meter/paste.py` on private stdin, then close the stream. Its only fields are `response` (the full result object), `observedAt` (integer seconds), `expectedAccountId` and `expectedPlan` (independent strings). Do not derive those expectations from the response. Keep raw data out of command arguments and terminal history. Each input is limited to 64 KiB. Accept stdout only on exit 0. Exit 2 means discard any output and clear the earlier preview.

The line contains exactly `openpool` (1), `kind` (`codex-windows`), `observedAt` and `windows`. Each row has `minutes`, `used` and `resetAt`. The week (10080 minutes) comes first. A 300-minute session follows unless the full response explicitly has a primary week and null secondary.

The [same narrow snapshot checks](README.md#supported-subset) require a matching Plus or Pro plan, one ordinary Codex pool, matching mirrors and whole percentages. Unsupported credits, aliases, extra pools, unknown or denied ordinary use and missing data produce no paste. A genuine 0 or 100 stays visible when otherwise valid. Readings expire at the earlier of 120 seconds from observation or the first reset. Recheck at paste time and discard on expiry, changed windows or falling counters within the same period.

This one-shot format cannot prove identity, completeness or freshness. It carries no permission. Never use it as `reading.json`. The separate guard stays authoritative. A preview cannot transfer capacity or stop a running agent.

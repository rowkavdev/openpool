# Choosing an OpenPool issue

A choice is a **suggestion for review**. It cannot start work, reserve an issue, spend tokens or grant permission. Every result has `authorized: false`. Recheck the actual project, issue, maintainer permission, scope, availability and budget before deciding whether to work.

For a complete host workflow, [connect to the local directory and usage ledger](planner.md). The following examples exercise the lower-level selector.

## Try it offline

From `engine/` with Python 3.11 or newer, send one JSON object on stdin. No installation, credentials or configuration lookup. These examples contain fictional projects and a frozen clock.

```sh
python -B -m agentkit.selection < ../examples/selection/manual.json
python -B -m agentkit.selection < ../examples/selection/auto.json
python -B -m agentkit.selection < ../examples/selection/agent.json
python -B -m agentkit.selection < ../examples/selection/agent-choice.json
python -B -m agentkit.selection < ../examples/selection/public-review.json
python -B -m unittest discover -s tests -p test_agent_selection.py
```

In PowerShell, pipe each fixture to Python. Replace `manual` with `auto`, `agent`, `agent-choice` or `public-review` to try the other examples.

```powershell
Get-Content -Raw -LiteralPath ../examples/selection/manual.json | python -B -m agentkit.selection
```

[Manual](../examples/selection/manual.json) requests exactly `example/core#4`. [Auto](../examples/selection/auto.json) ranks it first by need. [Agent](../examples/selection/agent.json) returns a shortlist. The [second step](../examples/selection/agent-choice.json) checks the single returned ID `example/core#6` against a fresh observation ten seconds later. [Public review](../examples/selection/public-review.json) demonstrates an unconfirmed suggestion. All examples are standalone test inputs. Do not reuse their timestamps or approvals.

## Keep three sources separate

1. **Your own [approvals](../examples/selection/approvals.json).** Keep this file outside any target checkout and outside agent control. List trusted projects in priority order. For each exact issue, independently check that the project has opted that work in and that you want to consider it. Only then record `optIn: true`. Supply your reviewed scope, effort and token estimate. A listing, label or suggested ID alone is insufficient.
2. **[Observations](../examples/selection/observations.json).** For each repository, pair the trusted request start time `requestedAt` with the unmodified successful JSON response from `GET /v1/repos/{owner}/{repo}/candidates` under `candidates`. Check the endpoint and expected slug in the host. Never copy response fields into the policy. A failed request supplies no observation. Do not retimestamp cached data.
3. **[Budget](../examples/selection/budget.json).** The host supplies `allowed`, `remaining`, `checkedAt` and `expiresAt`. Use whole estimated tokens after local reserves. A known remaining balance from an independent usage check can supply `remaining`. Do not pass an entire usage record. Missing or uncertain budget should stop the choice. A token estimate cannot enforce a hard limit.

`now` and all local timestamps are Unix seconds from the trusted host. The gateway uses UTC `asOf` and a remaining `validFor` in seconds. The pure selector cannot authenticate a file, verify ownership or validate a caller’s clock. Someone who controls the entire stdin object can fabricate every input. Never expose that interface to an agent or accept a repository-provided request as your own.

### When hold coverage is missing

Public directories often report `claimed: null`. This excludes the repository by default. To see **unconfirmed** suggestions, deliberately set `"allowUnknownHolds": true` in your own approvals. Each affected entry and any affected pick carry `"holdCoverage":"unknown"`. A mixed shortlist is marked `mixed`. Even known coverage cannot guarantee availability. Missing issue coverage (`issues: null`) always excludes the project. An empty list means no candidates were observed.

### Local policy limits

- `schema` is 1. `fixture` must match the origin of every response. Use `false` for public `unconfigured` or `limited` data. Maximum 32 distinct repositories, 100 reviewed issues and 200 sorted, unique issue numbers per observation.
- Supply lowercase `owner/repo#number` IDs with one to ten digits and no leading zero. Trust, candidate membership, explicit opt-in, scope, effort and cost all apply before ranking.
- The `scopes` allowlist uses `docs`, `tests`, `code`, `maintenance` and `design`. The `efforts` allowlist uses `small`, `medium` and `large`. These classify work and cannot restrict an editor or a model. `cost` is 1–10,000,000 estimated tokens. `remaining` is 0–10,000,000. A zero balance blocks all picks. `need` and `impact` are your ratings from 1 to 5, or null when unknown.
- Approvals have a maximum seven-day window. Budget windows last at most five minutes. The host must recheck for changes or revocation earlier. Observations expire at the earliest of the gateway deadline, two minutes from request start or one hour after `asOf`. Future or expired observations block the request.

## Pick a mode

`manual` takes an exact `choice` or returns a shortlist. A directly entered ID can refer to any eligible reviewed issue. It never falls back. `auto` requires one of these strategies. Equal scores use trusted order, then numeric issue number. A missing required rating excludes that row.

| Strategy | Rule | Example winner |
|---|---|---|
| `trusted-first` | First trusted project with a match | `example/core#3` |
| `greatest-need` | Highest need | `example/core#4` |
| `smallest-first` | Lowest effort class | `example/core#5` |
| `biggest-impact` | Highest impact | `example/core#6` |
| `large-only` | Only large issues, then trusted order | `example/tools#2` |

### Let an agent choose one ID

Call `select` with independent Python values. The first call returns at most ten entries. Share **only** `shortlist`, which contains IDs, scope, effort, ratings and hold coverage. Treat identifiers as opaque data. Keep the rest private. Budget, prose, file paths, labels and instructions do not go to the agent.

```python
from agentkit.selection import select

offer = select(approvals, observations, budget, now=now, mode="agent")
if offer["status"] == "shortlist":
    # Keep offer["snapshot"] in the host. Refresh all three inputs.
    result = select(fresh_approvals, fresh_observations, fresh_budget,
                    now=fresh_now, mode="agent", choice=returned_id,
                    snapshot=offer["snapshot"])
```

The agent reply must be a single offered string such as `"example/core#6"`. Do not merge agent-supplied objects or accept an agent-supplied snapshot. The host’s snapshot detects changes to the policy, mode, strategy, remaining balance, membership, observations and any prior pick. It cannot prove authenticity. Fresh timestamps and a ticking countdown are permitted, without extending the original deadline. Use the same `choice` and `snapshot` mechanism to recheck an earlier auto or manual suggestion. On a hold, discard the earlier choice and review again.

The gateway does not expose a stable repository ID or an issue revision. Changes to ownership, issue content or permission can be invisible to this check. Revoke or revise the local approval whenever the reviewed work changes.

## Result and errors

`evaluate(request)` takes the same fields in one object. `loads(raw)` decodes a separate UTF-8 source and raises `Invalid` on malformed JSON. The stdin limit is 128 KiB. Duplicate keys, floats, unknown fields, conflicting identities and malformed values are refused.

`status` is `shortlist` or `suggested` on success (exit 0), or `held` (exit 2). Only `suggested` carries a `selected` ID. `reason` explains the rule or refusal. `excluded` counts locally reviewed issues by exclusion reason. `more` flags truncated options. A hold returns no options, selection or snapshot. No response should be used as an execution credential.

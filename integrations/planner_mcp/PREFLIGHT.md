# Diagnose a held offer privately

Run this once in a private terminal from a trusted checkout. Use the [adapter's Python environment](README.md#offline-check) and the same two absolute local arguments as the server. Replace the placeholders yourself.

```sh
python -I -B integrations/planner_mcp/preflight.py "<private folder>" "<public studio database>"
```

This checks a **new offer** against current local state. It never contacts a provider, refreshes the studio, starts a server or consumes an existing offer. Keep the arguments and result private. Even a category can reveal something about your setup. Never register this command as a tool, expose it to the model or send it to a shared log.

- **Exit 0** means a fresh check found an advisory option. No work or spending is authorized. The real adapter checks again.
- **Exit 2** means held or inconclusive. Start with the one correction shown. More than one input may need attention. Recheck manually after a change.

| Hint | What to check |
| --- | --- |
| Usage ledger | Verify the original period file and permissions. A missing or unreadable ledger never establishes a zero baseline. |
| Pending, confirmation or conflict | See the private receipt check below. No summary filter can avoid a receipt hold. |
| Approvals | Recheck consent in public mode. Export fresh approvals if appropriate. Sample reviews cannot substitute. |
| Allowance or token estimate | Verify the approved period, reserve and whole ledger. Respect the user's limits. |
| Meter reading | Use a complete fresh observation with matching resets. Never redate a sample or remove a guard to bypass a hold. Token-only setups ignore the meter. |
| Public directory or candidates | Use the public studio database. Check for stale, incomplete or withdrawn listings in the studio. |
| Hold coverage or no matching review | Verify actual availability, opt-in, scope and estimates. A missing claim record does not establish availability. |

The check uses the same local connection and planner evaluation as an offer. Some generic failures need a second look at the private inputs. That can refine a hold but never convert it to success. Use trusted, stable local files. The check declines WAL databases and journal sidecars because even read-only SQLite access may create auxiliary files. Never delete journals. Use consistent standalone rollback-mode databases.

A fresh process cannot reconstruct a running adapter's pinned limits, counter history, expired or replaced offers, or replays. A review can still be held. Do not restart a conversation to bypass a hold or automatically retry paid calls.

## Check just the ledger

For a host without MCP, or when another input blocks the offer first, use Python 3.11+ with SQLite. Supply the absolute private folder containing `period.sqlite`. The operator check requires no SDK, approvals, meter or public directory.

```sh
python -I -B -S integrations/planner_mcp/preflight.py --ledger "<private folder>"
```

Here **exit 0** means a readable snapshot without a recorded hold. It says nothing about eligibility, coverage or permission. **Exit 2** means held or inconclusive. Keep the result private.

- **Ordinary ledger** cannot track pending calls. If protection was expected, stop and verify the correct original file. **Protected ledger** checks the entire period. An empty history needs independent baseline evidence. Only validated receipts can produce the explicit zero category.
- **Pending** means an attempt has no committed receipt. Check the host's private records. If still running, wait. If the verified original final is available, use the host's normal [delivery path](../../docs/guard.md#register-and-settle) with the original attempt ID, counters and UTC completion time. Never repeat the work, invent zeros or substitute a new ID.
- **Confirmation** means a receipt exists but the hold remains, as after a malformed repeat. Only a matching final can be acknowledged as a duplicate. **Conflict** takes priority over pending and confirmation. Preserve all records, stop new attempts and reconcile offline. Replay cannot clear a conflict.

The check reports hold categories without inspecting the pending payloads. It cannot validate a provider, recover missing evidence or detect an older replacement ledger. It never repairs files. Do not delete or recreate a ledger or its journals. If an attempt is uncertain or storage is inconsistent, keep planning disabled. After independent reconciliation, run the full preflight again with current inputs. An earlier offer stays consumed.

## Offline test

```sh
python -I -B integrations/planner_mcp/test_preflight.py -v
```

This uses disposable synthetic inputs, the real CLI and an SDK client over local stdio. No client setup is changed.

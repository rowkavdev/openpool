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
| Usage ledger | Restore the dedicated period ledger with its original history. A missing ledger is never a zero baseline. |
| Approvals | Recheck consent in public mode. Export fresh approvals if appropriate. Sample reviews cannot substitute. |
| Allowance or token estimate | Verify the approved period, reserve and whole ledger. Respect the user's limits. |
| Meter reading | Use a complete fresh observation with matching resets. Never redate a sample or remove a guard to bypass a hold. Token-only setups ignore the meter. |
| Public directory or candidates | Use the public studio database. Check for stale, incomplete or withdrawn listings in the studio. |
| Hold coverage or no matching review | Verify actual availability, opt-in, scope and estimates. A missing claim record does not establish availability. |

The check uses the same local connection and planner evaluation as an offer. Some generic failures need a second look at the private inputs. That can refine a hold but never convert it to success. Use trusted, stable local files. The check declines WAL databases and journal sidecars because even read-only SQLite access may create auxiliary files. Never delete journals. Use consistent standalone rollback-mode databases.

A fresh process cannot reconstruct a running adapter's pinned limits, counter history, expired or replaced offers, or replays. A review can still be held. Do not restart a conversation to bypass a hold or automatically retry paid calls.

## Offline test

```sh
python -I -B integrations/planner_mcp/test_preflight.py -v
```

This uses disposable synthetic inputs, the real CLI and an SDK client over local stdio. No client setup is changed.

# Compare usage across projects

**Private export.** This file connects repository names and issue numbers to model, source and configured effort. Protect it like the local ledger. Keep it and any screenshots away from shared folders, public tickets and source control. Use the ordinary [usage summary](usage.md) without `--by-issue` if you only need model totals.

Start in `engine/` with the complete private ledger for one budget period. Set `$ledger` and `$report` to separate private file paths. Choose a fresh output name. For PowerShell 7, a fictional budget example is

```powershell
python -B -m agentkit.usage summary --ledger "$ledger" --by-issue --budget 4000 --reserved 250 > "$report"
```

The privacy warning goes to standard error. Keep it separate from the JSON. Check that the command succeeded before opening the report. In Python, use `usage.summary(path, by_issue=True, budget=4000, reserved=250)`. The flag includes model groups automatically.

1. In **Usage**, select **Open summary**. Project names stay out of the initial model view.
2. Select **Project** for ranked totals and record counts. Unattributed records have no issue reference and still count toward usage.
3. Open a project to compare issues. Expand an issue for its sources, effort and cache and reasoning coverage. **← Projects** restores your filter and keyboard position.

Shares always use all reported tokens. A filter changes only the rows in view. The balance still uses the whole ledger. Cache reads and reasoning are subsets of input and output. A partial subtotal cannot establish a complete count.

The optional `by_issue` array partitions each `by_model` group by canonical issue or null. Each part includes the zero-based group index, issue, record count, known counters and coverage. No run IDs or per-issue timestamps are added. Do not reorder model groups independently. The browser checks each partition against its model totals. This checks consistency, but cannot authenticate the labels or prove that every call was recorded.

Issue and date filters are incompatible with this export. More than 250 issue and model-group combinations or JSON over 128 KiB including a five-byte encoding allowance stops export. No partial export is produced. Use the model-only summary if needed. Existing reports without attribution keep their original views.

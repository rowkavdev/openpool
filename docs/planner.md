# Let your agent recommend an issue

Run the entire example offline from the repository root. Python 3.11+ with SQLite is enough.

```sh
cd engine
python -B -m agentkit
```

The example uses a frozen directory, a temporary ledger and a deterministic stand-in for a model. Manual and ranked choices work without a model. Five choices reach the stand-in. It picks `example/core#6` for impact. Four synthetic receipts count once each despite eight imports. The earlier choice is held. Of 4,000 tokens, 3,140 were reported and 250 reserved. The remaining 610 are below the cheapest estimate. All temporary files are removed.

For a client that speaks MCP, use the [optional local adapter](../integrations/planner_mcp/README.md). It keeps the host files out of tool arguments. If a new offer is held, [diagnose it privately](../integrations/planner_mcp/PREFLIGHT.md). That command inspects current local state without contacting a model or using up a pending offer.

## Connect an existing studio

1. Use [public mode](directory.md) to check the projects you care about. A separate local process can read candidate numbers even after the studio stops, until the snapshot expires.
2. Keep [your approval policy](choosing.md) in a private folder you control. Save it from [Work](work.md) or start with the `approvals` object in the [public example](../examples/selection/public-review.json). Replace the fictional repository, issue numbers, scope, costs and Unix timestamps with values you reviewed. Keep `fixture` false. Do not use the sample timestamps.
3. Use a dedicated, private `.sqlite` ledger for each budget period. On first use only, call `usage.initialize(ledger)` to start at zero if you have verified that baseline. Otherwise import existing usage first. Opening an existing ledger this way preserves its rows. Do not automatically create a missing ledger when you start the planner.
4. Use one planner instance per independent conversation. The trusted host chooses the files, budget and directory. Give the model only the value of `options`.

```python
from pathlib import Path
from agentkit import selection, usage
from agentkit.planner import Allowance, Planner
from registry.local import LocalDirectory

def connect(private_folder, studio_folder, current_allowance):
    folder = Path(private_folder)
    return Planner(
        ledger=folder / "period.sqlite",
        directory=LocalDirectory(Path(studio_folder) / "directory.sqlite.public"),
        approvals=lambda: selection.loads((folder / "approvals.json").read_bytes()),
        allowance=current_allowance,
    )

# The host keeps these paths and the allowance function private.
def review_next(host, ask_for_one_id):
    options = host.offer()
    if not options:
        return {"status": "held", "reason": host.last_reason, "authorized": False}
    reply = ask_for_one_id(options)
    return host.review(reply)
```

Use absolute local paths in trusted directories. The studio folder defaults to `Path.home() / ".openpool"` or the directory given to `--data`. `LocalDirectory` opens the existing public-mode SQLite file read-only. It cannot add a listing, trigger refresh, read the sample store or make an HTTP request. Refresh stale listings in the studio. A public listing often lacks evidence of active claims. Omit `allowUnknownHolds` to exclude those issues. Enabling it makes them eligible for **unconfirmed review** only.

The host-supplied `current_allowance()` returns, for example, `Allowance(4000, reserved=250, allowed=True)` only while the host's independent checks allow suggestions. The default is disabled. The limit is the total ceiling for the period, including already recorded usage. The planner subtracts every reported turn in the ledger, even unrelated or unattributed work, and the reserve. Do not supply a remaining balance as the original ceiling. Missing data, conflicting work, an expired period or an uncertain baseline should disable the allowance.

`ask_for_one_id` is your host's interface, not a command line. Accept only one plain ID, without tools, files, prompt text, repository prose or credentials. Issue scope, size, need and impact are local ratings. A model can use them to rank a shortlist. Keep the planner and all callbacks outside the model's reach. The library does not invoke the model or inspect its responses for usage. [Import selected counters](usage.md) or [record a final usage object](receipts.md) in your trusted host. The optional MCP adapter can also [check percentage ceilings](work.md#plan-around-a-reset) based on independent readings.

## What the second check does

`host.review("owner/repo#17")` consumes the outstanding offer, even on failure. It re-reads approvals, every trusted project's candidates, allowance and ledger. Changes in membership, policy or remaining tokens discard the old choice. Starting another choice replaces the previous offer. Do not interleave conversations on one planner. A stale or missing trusted project holds the whole offer. Fix the source, then start again. The window lasts at most 120 seconds and can end earlier.

With this direct Python interface, keep the reply tied to the original call. An ID alone cannot distinguish two offers of the same issue. If using MCP, [adapter 2](../integrations/planner_mcp/README.md#upgrade-to-adapter-2) requires the original `offerId` alongside the issue ID.

The model call itself may have a cost. If recording it changes the ledger before review, the old offer is deliberately held. Rebuild the list and use manual review of the returned ID if appropriate. Avoid an automatic paid retry loop.

Use `host.manual("owner/repo#17")` or `host.automatic("greatest-need")` for a single local suggestion without a pending agent offer. See [all strategies](choosing.md#pick-a-mode).

A suggested result is always `authorized: false`. No part of this interface grants write access, reserves an issue or starts work. A transfer, an edit to the issue text, a competing contributor or unrecorded usage can escape these checks. Read the current issue and obtain permission separately.

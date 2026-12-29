# Prepare a shortlist in the studio

Start with [the studio quick start](../README.md#try-the-studio). Open **Work** in the local page. No model sign-in, remote worker or SSH connection is involved.

## Try the example in under a minute

1. With **Sample data** in the header, load `example/core`. Two known holds have already been excluded. Four of the six remaining issues have fictional reviews.
2. Choose **My agent** and **Preview shortlist**. Four IDs fit the example balance of 4,000 tokens. Switch to **Automatic ranking** and choose **Biggest impact** to suggest `example/core#6`. **I choose** checks a single reviewed ID.
3. Open **Usage**. The sample has four records from the bundled [usage examples](usage.md). Of 4,000 tokens, 3,140 have been reported and 250 reserved. Select **Use balance in Work**. With 610 left, none of the four reviewed issues fits.
4. Review issue 8. Choose a kind, size and an estimate of 400 tokens. Verify the example and save the review. Select **My agent** again and preview the shortlist. Only issue 8 fits.
5. Save a sample policy. The `fixture` flag and frozen clock keep it separate from public records.

## Compare combinations

Select **My agent → Preview shortlist**. With at least two choices, open **Compare combinations**. The studio checks every mix of the issues shown, up to ten. The available balance already accounts for any reserve applied in Usage.

| Goal | How it chooses | `example/core` at 4,000 tokens |
| --- | --- | --- |
| Most issues | Fit the largest number | #3 and #5, leaving 1,000 |
| Top impact | Highest sum of impact ratings | #5 and #6, six points |
| Top need | Highest sum of need ratings | #3 and #4, seven points |
| One large | Cheapest issue marked large | None here. Add `example/tools` to the queue for #2 |

For equal scores, lower cost wins, then earlier shortlist order. Each rating-based goal considers only issues with that rating. Tick the boxes to try a mix yourself. Missing ratings leave the corresponding total unknown. Going over budget disables **Pick**.

**Pick** moves a single issue to **I choose**. Select **Check choice** to request a fresh review. Confirm availability and maintainer permission before starting, especially when claims are unknown. Update your balance after spending tokens. Estimates cannot enforce a provider limit.

The mix stays in the dialog. Closing it discards your selections. A separate policy download still includes **all reviews** in the preview, including ones outside the mix.

## Try a coding chat

Choose **My agent → Preview shortlist → Choose with a chat**. Review the shared rows and open **View exact request** to inspect the JSON. Copy it into a trusted chat with tools off. Your chat service can retain what you paste and may charge for a message. Only a fixed instruction, protocol version, random one-time reference and up to ten issue IDs with kind and size are copied. The local studio never contacts the chat.

Paste the single JSON object back here and choose **Recheck choice**. It must contain exactly `v` (the integer 1), `offer` (the unchanged reference) and `id` (one listed ID). No code fences, extra fields or escapes. Each submission uses up the request, even on error. To try again, preview a fresh shortlist.

You can switch to the chat and return to this tab while the countdown runs. Hiding clears the preview, pasted reply, policy download and any suggestion. Only a pending handoff survives, for at most the original 120 seconds. An edit, navigation or cancellation ends it. The studio checks all original inputs and listings again before showing a match. A suggestion grants no permission. The studio cannot verify who wrote a reply or enforce instructions in another app.

The result shows your estimate and how much would remain if the estimate holds. It does not debit the ledger. The chat field `offer` belongs to this tab. The [MCP adapter](#hand-off-a-decision) and the offline picker use a different `offerId` format. Replies are not interchangeable.

## Compare projects

With the four default reviews on `example/core`, select **Add to queue**. Select **Load example/tools**, then **Add to queue**. The second project has one sample review. In **Selection**, change **Current project** to **Queue (2)**. Adding a project alone leaves the selection unchanged.

You now have five reviews. Preview **My agent** to inspect both projects together. **I choose** uses the full repository and issue number. **Automatic ranking** can give priority to the first trusted project. Use the arrows beside each project to change the order.

Select **Compare rules** with 4,000 tokens available and `example/core` first. Each row uses the same five reviews.

| Rule | First choice | Estimate | Left |
| --- | --- | ---: | ---: |
| Trusted project first | `example/core#3` | 2,000 | 2,000 |
| Greatest need | `example/core#4` | 2,000 | 2,000 |
| Smallest task | `example/core#5` | 1,000 | 3,000 |
| Biggest impact | `example/core#6` | 3,000 | 1,000 |
| Large tasks only | `example/tools#2` | 4,000 | 0 |

Close the comparison and try 3,750. The large task drops out. Size comes from the review. Two small tasks can have different token estimates. **Use this rule** sets the automatic preference. **Check choice** checks the queue again before you can save anything. Comparing alone never exports a policy.

Open a project in the queue to edit its reviews. Update the queue or discard the edits before switching. The queue lives only in this tab and is lost on reload. Downloaded files remain on disk. To build a programmatic preview, see the [request and response rules](queue.md).

## Review a public listing

Use `python -B start.py --public`. In **Explore**, check the project's full GitHub URL. Choose **Review issues**, or enter the existing `owner/repository` in **Work**.

- Each review starts with the issue on GitHub. Check the work, maintainer intent and other contributors. Only include issues you want considered. Task size describes the work. Reasoning effort describes a model setting.
- For similar issues, save one new review, then open another unreviewed issue in the same project. **Reuse estimate** shows the source issue and the three values it can copy. Check the kind, size and estimated tokens. Set need or impact separately and confirm the new issue. Editing a field clears confirmation. The shortcut never approves work and cannot carry reviews between projects or fill in a previous policy.
- Add up to five projects with at most 20 reviews in total. The request must fit within 16 KiB. Each included project needs at least one review. The need and impact ratings are yours. Leave them blank when unknown. A rule that depends on a missing rating skips that issue.
- If claim status is unknown, the default blocks a selection. You can explicitly include unconfirmed issues for review. Check their actual availability before proceeding. This setting applies to the whole saved policy. Keep unknown claims in a separate queue and opt in for each affected project. Mixing known and unknown coverage blocks export.
- Enter a balance **after** subtracting reported usage and a reserve. This previews what fits. A checked choice cannot start work or charge an account.
- Save `approvals.json` in a private folder outside all checkouts and sync services. Keep it outside the model's reach. The download includes **all reviewed issues**, including those too costly at the current balance. The host independently reads the current allowance. The file contains no receipts, provider keys or token balance. A public policy lasts one hour. Revoke it sooner by removing the file or the relevant rows.

The local preview and download re-read the studio's candidate data. A change to the visible numbers, timestamp or claim count blocks export. The preview expires within two minutes. The server does not re-fetch GitHub on each preview. Changes on GitHub may not yet be visible, including edits to an issue or a transfer. Recheck projects in Explore. A downloaded policy is never proof of identity or permission.

## Resume a review

A saved policy can prefill your ratings, even after expiry. Treat the file as untrusted. Numbers alone cannot tell you whether the work, owner or permission has changed.

1. Recheck public projects in **Explore**. Return to **Work → Open previous reviews → Choose file**. Use a sample policy in sample mode and a public policy in public mode. The browser reads the file locally.
2. Choose **Check local listings**. The studio compares issue numbers against the current local directory. It does not fetch issue bodies from GitHub.
3. For a public issue, use **Read on GitHub** to inspect the project, issue and current discussion. This opens a new tab. On return, check the listings again. Changed listings need fresh confirmation. Leave uncertain issues out.
4. Choose **Review** on each issue to keep. Check the ratings, permission and current availability. If you keep just some of the rows, select **Leave out** to acknowledge exactly how many you are skipping. Only individually confirmed rows can enter the queue.
5. Choose **Add to queue**, check project order and enter a fresh balance after your reserve. Preview the new selection before saving. Keep the original private file separate until you have checked the replacement.

## Inspect a private usage report

Generate a report from one budget period using [the local ledger](usage.md). From `engine/`, set `$ledger` and `$report` to private absolute paths. The output is plain JSON. Choose a new output filename.

```sh
python -B -m agentkit.usage summary --ledger "$ledger" --by-model --budget 4000 --reserved 250 > "$report"
```

In Windows PowerShell 5.1, use `| Set-Content -LiteralPath $report -Encoding UTF8` instead of redirecting with `>`.

Open **Usage → Open summary** and select that JSON file. The browser checks the totals, per-model sums and counter coverage. The view accepts UTF-8 summaries up to 128 KiB with up to 250 groups. A partial reasoning count shows how many records reported it. Extra fields and conflicting totals are refused.

Group the records by **Model**, **Source** or **Effort**. Filter the displayed groups or open a row for the underlying counts. Shares and remaining tokens still use the full report. Filtering the display differs from exporting part of a ledger.

To see which issues used the tokens, export [a private project report](project-usage.md) with `--by-issue` instead of `--by-model`. Select **Project**, then a repository. Expand an issue to compare sources, input and output, cache reads and writes, and reported reasoning. Ordinary reports omit these project links.

The report is parsed in the browser. The studio does not upload the file, persist it in web storage or look for provider logs. Changing the budget or reserve clears any previously applied balance. Filtered summaries are view-only. Even a whole-ledger summary is only as complete as the imported receipts. Check for other usage before applying its balance. These files are not authenticated.

## Plan around a reset

An issue can fit your token budget while your weekly allowance is nearly gone. **Limits** lets you check these separately. No percentage is derived from a token count.

1. In **Usage**, open a complete private summary for the current period, set a total budget and reserve, then choose **Plan around a reset**. For a dry run, keep the fictional example. It cannot produce an active allowance.
2. Include every limit that applies. Enter current usage, your stop percentage and each exact reset in UTC, including seconds. For example, 61% used with a 65% ceiling leaves four percentage points. The remaining 35% is for your own work. If either window is at its ceiling, pause.
3. In public mode with a full local report and room in every window, confirm your settings and save `allowance.json` alongside the private policy. It includes the **total** token ceiling, reserve, reset times, percentage ceilings and expiry. It omits usage readings, history, account details and estimates for individual issues. It expires at the first reset or after an hour, whichever comes first.
4. Your trusted host must separately supply [a fresh reading](../integrations/planner_mcp/README.md#optional-percentage-guard) in `reading.json` with matching windows and reset times. Recheck all limits before each choice. Never update the timestamp on an old observation. Restart the local adapter when changing the policy or period.

For a trusted host that already receives complete Codex readings, the [optional converter](../integrations/codex_meter/README.md) checks a narrow set of supported windows. Invalidate the previous reading if conversion fails.

### Pause the shortlist in this tab

**Work** starts in tokens-only mode. Turn on **Check limits in Work** under **Limits** to check both the token balance and your manual readings. In the sample, set a total of 7,390 in **Usage**. The example has spent 3,140 and keeps 250 in reserve, leaving 4,000. Set session usage to 55%, its stop point. **Work** pauses even with the tokens available.

For the sample, lower the reading to 54% and select **Confirm & use balance in Work**. With a real account, enter only current readings. Check again after editing your settings. A reading expires after two minutes or at its UTC reset, whichever comes first. While paused you cannot compare rules, preview an issue, use the chat handoff or save a policy. Reloading clears this tab's check.

The calculator has no access to your account. It keeps current percentages in the tab and has no effect on a running task. The optional MCP adapter checks both constraints on an offer and on the returned choice. A single turn can exceed the headroom, and another application can consume it first.

## Hand off a decision

Use the [trusted host interface](planner.md) or the [optional two-tool MCP adapter](../integrations/planner_mcp/README.md). The MCP client receives structured options and a public `offerId`. [Return the original reference](../integrations/planner_mcp/README.md#upgrade-to-adapter-2) alongside the chosen issue ID. An old reply or an ID alone results in a hold. A selection is always advisory.

The studio sends candidate numbers, local ratings, selection settings and the available amount to its loopback preview endpoint. No usage file or agent session is sent. The preview handler reads the directory without writing to it or contacting GitHub. Keep the studio on loopback.

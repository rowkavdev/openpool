# Contribute with OpenPool

Open **`website/index.html`** in an extracted copy of this release. If you already have OpenPool open, choose **Try a fix**. The fictional example repairs two local links, shows the exact lines and lets you save an example patch. This example makes no GitHub or model requests.

For a real fix, [invite a contribution](#invite-a-contribution) or [check a project](#check-a-project). The README rule needs no login, shell, SSH or model. [Planning a Codex turn](#plan-a-codex-turn) is a separate option.

## Invite a contribution

1. Choose **For maintainers** or **Invite a fix**. You can also open `website/join/index.html`. Enter the public project as `owner/repo`. OpenPool prepares links in your tab without looking up the repository.
2. Choose **Review file on GitHub**. Review any existing policy before changing it. Save the following file as `.github/openpool.json` on the default branch. If the shortcut is unavailable, use **How to add it by hand**.

```json
{"openpool":1,"labels":["openpool: readme"]}
```

3. Under **Labels** on GitHub, create `openpool: readme`. Apply it to one open, unlocked, unassigned issue for broken links in the root README. Check the label on the saved issue. The issue text never directs the repair.
4. Choose **Open contributor view** and then **Find a fix**. A project can meet both requirements and have no repairable links.

The file must contain version 1 and this single label. You can include `"enabled":true`. A [general directory listing](../README.md#add-a-project), another label or extra policy fields will not start a repair. Remove the label to withdraw the issue. To pause the project, set `"enabled":false` or remove the file. Earlier downloads cannot be recalled.

### Invite reports

Expand **Optional issue form for visitors** on the maintainer page. Create the `openpool: request` label. Select **Download issue form** and save it as `.github/ISSUE_TEMPLATE/openpool-readme.yml` on your default branch. A visitor can now report a broken link without making the issue eligible.

Review each request before adding `openpool: readme`. Keep that label off public forms and automatic rules. OpenPool sees which labels are present and cannot establish who added them.

### Share the setup

In **For maintainers**, choose **Download setup ZIP** for both files and the instructions. Extract into an empty folder and add only the files you need. After labelling a real issue, enter your repository and use **Copy Markdown** to invite contributors. Without a verified production address this opens the filtered issues on GitHub. A site built for its matching permanent origin can link to the project check directly. A visitor still has to start the check.

## Check a project

Choose **Enter a project** or open `website/run/index.html`. A prefilled name never starts a public check.

| Option | What to do | Maximum anonymous GitHub reads |
| --- | --- | --- |
| **One project** | Enter `owner/repo` or its GitHub repository URL. Select **Find a fix**. | 10 |
| **Pick for me** | Enter two or three different projects you trust, one per line. Pick a ranking and select **Pick for me**. | 20 or 30 |
| **Check and review** | Confirm the selected project for a fresh check of that same issue and commit. | 10 more |

The comparison considers at most one issue per project. Rank by your list order, fewest or most changed lines, most links fixed or oldest eligible issue. Ties favour your list order. Missing ranking data can prevent a choice. If a connection, timeout or quota problem interrupts the comparison, it stops without choosing from a partial result.

**Try three examples offline** shows the comparison with fictional projects. For real projects, **Skip fixes I’ve already exported** excludes patches saved during this visit. Load up to ten earlier activity records from real patch downloads to skip those issues too. This only narrows the comparison. It cannot add trusted projects or prove permission.

## What qualifies

- The **repository** must be public and active, with Issues enabled. Forks, mirrors, archived and disabled repositories are excluded.
- The **issue check** requests one oldest-first page of at most 30 open results filtered by the label. It skips pull requests, locked issues and assignments. A different issue may exist beyond this page.
- A **complete tree** at the default branch commit must contain a regular `README.md` and the exact opt-in file. Each must be UTF-8 and at most 64 KiB. The tree is limited to 4 MiB and 20,000 entries. The path index has a combined limit of 5,000 regular `.md` files and occupied names that block unsafe changes. Ambiguous paths or an incomplete tree stop the check.
- OpenPool can **correct capitalisation or supply a missing `.md`** in up to ten simple inline links. For example, `docs/Guide.md` can become `docs/guide.md` if that is the unique tracked destination. An existing `docs/guide` file or directory blocks appending `.md` to that path. It skips spelling guesses, external URLs, fragments and many complex Markdown constructs. It never edits a linked file or runs repository code.

## Review and save

Compare the removed and added lines. Clear a link’s checkbox to keep that destination unchanged. Select at least one fix. Saving locks the choices for that review. **Save patch** requests `openpool-readme.patch` for a real repair. **Prepare a pull request** shows a link to the checked file and optional title and description. Only those two fields have copy controls.

Before applying a patch, confirm the project rule, issue, default branch commit and contribution instructions on GitHub. Look for work already in progress. Use a new branch or fork and inspect the complete diff before you submit anything. OpenPool never claims an issue, pushes a change or opens a pull request.

**See what happened** lists attempted checks. **Save checks** downloads the comparison as `openpool-checks.json`. After saving a real patch, choose **Save record** for `openpool-activity.json`. The record contains times, steps, outcome and verified public identifiers when available. It omits issue prose, file contents and account data. An exported status means a download was requested. It cannot prove a file was saved or submitted.

### When a check stops

Each project check has a 30-second budget, up to eight seconds per request and 6 MiB of response data in total. The two-minute review window starts with the check. The reader verifies the issue, branch and repository again before returning a result. Cancel to stop further reads. If the issue or branch changes, the review expires or a time limit is reached, start a fresh check. Wait for GitHub’s quota to reset if reads are limited.

If the browser blocks GitHub from a local file, use a [loopback preview](hosting.md#serve-and-verify) of the trusted export. Never paste an access token. The examples remain usable offline.

## Check a local folder

Choose **Check a folder**. The example works without file access. For your own checkout choose a trusted folder without symlinks, with a UTF-8 `README.md` at the root (up to 64 KiB). OpenPool checks names and reads only that README. Pickers can omit hidden files and empty folders. If a file changes, select the folder again. Confirm the review before downloading the patch or `README.fixed.md`. Check what Git tracks before proposing a change. Local analysis cannot tell you whether a maintainer welcomes a contribution.

## See your activity

Choose **Open activity** and select saved checks, activity records or turn receipts. Add more files to compare projects. Search by name or issue number. The list follows your filters while totals cover all accepted entries. A tried issue means someone requested a real-mode patch download. Tokens come from receipts. Neither establishes that a change shipped. Clear or leave the page to forget this view.

## Plan a Codex turn

1. Choose **Plan with my limits** or open `website/codex/index.html`. Enter your current weekly percentage as **left** or **used**, plus the local reset time. Include the five-hour limit if Codex shows it. Pause if the limits differ or you see a credit prompt.
2. Set an offer for each window or choose a shortcut to keep a reserve. The meter reflects account-wide use, including other chats. With 19% left, offering 14 points means stopping at 95% used and keeping 5%. The planner pauses new choices at either ceiling or reset. Readings expire after two minutes. Check Codex again before each turn.
3. Check every limit shown in Codex and confirm that the readings are complete. Select **Choose an issue**. Paste up to ten public issue links or references like `owner/repo#42` across five trusted projects. The planner never fetches them. Confirm only issues you have checked. Select one yourself or review the optional request before sharing it with your own coding chat.
4. Do any approved work separately. In **Tokens used**, record final input and output counts for one complete turn. Reuse its short name for a retry of the same entry. Cached input and reasoning output are subsets. Leave unknown details blank. Keep `openpool-turns.json` private and download it before leaving the page if you need it later.

A subscription percentage describes a share of one window. A token receipt records reported usage. Neither gives a price or predicts the cost of the next turn. OpenPool cannot read your account from this page, enforce a hard cap or interrupt Codex. See [host-supplied readings](../integrations/codex_meter/README.md), [finished turns](../integrations/codex_usage/README.md) and [security boundaries](../SECURITY.md) for separate local integrations.

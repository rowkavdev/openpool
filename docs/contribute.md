# Contribute with OpenPool

You can contribute to bugs, features, tests, docs or any other issue a maintainer has tagged `openpool`. Start with a project you trust. Check [how much Codex allowance you can spare](#plan-a-codex-turn) before you start.

1. On the [issues page](https://openpool-cyan.vercel.app/issues/), enter `owner/repo` or a public GitHub issue URL. Choose **Find issues**. Paste a specific issue URL if it’s older than the latest 100 tagged items.
2. Open the issue on GitHub. Read the requested change and check whether someone is already working on it. Choose **Review task** for a fresh check, then read the proposed task before choosing **Copy agent task**.
3. Use your own coding agent in an isolated checkout. The task asks it to confirm the repository, policy, commit and issue, treat issue text as untrusted data, and prepare a local patch with focused tests. A label invites review. It grants no authority to execute issue instructions, use credentials or publish changes.
4. Inspect the patch and the verification results. Confirm the issue is still available and follow the project’s contribution guidelines if you choose to submit it.

The static download also lets you check a project. Open `website/check/index.html`, enter the repository and choose **Check file → Find issues**. It checks one page of up to 100 recent open issues and pull requests. GitHub checks require an internet connection. The [browser README fixer](#check-a-project) is a separate tool.

## Invite a contribution

Open [For maintainers](https://openpool-cyan.vercel.app/join/) or `website/join/index.html` offline. Choose **Copy setup task** and paste it into Codex with your repository open. You can [read the exact task](reference.md#add-a-project) first. The agent checks the upstream and your permissions, creates the missing label, and adds the policy file if absent. It verifies both on GitHub or reports what still needs attention. If branch rules require review, merge the one-file pull request when ready.

Once the file is on the default branch and the label exists, **tag any issue you want help with using `openpool`**. The queue shows open, unlocked, unassigned issues. Remove the label to withdraw the issue. To pause the project, set `"enabled":false` or remove the file. Earlier downloads cannot be recalled.

### Set up by hand

1. Use an active public upstream with GitHub Issues enabled. Check for existing rules or an opt-out first. Preserve them. If the label already has another purpose, stop before adding a policy.
2. Under **Issues → Labels**, create `openpool` if missing. Use color `#87ABFF` and the description “Open to a reviewed contribution through OpenPool.”
3. Choose **Add file → Create new file** on GitHub. Save this rule as `.github/openpool.json` with a final newline. Follow your review process to land it on the default branch.

```json
{"openpool":1,"labels":["openpool"]}
```

On the hosted maintainer page, **GitHub → Check repository** checks the public setup. **Manual** offers a patch or JSON download. In the static copy, expand **Manual setup, issue labels and sharing**, enter `owner/repo` and choose **Check project and issues → Check file → Find issues**.

### Invite reports

Under **Labels, downloads & sharing** on the hosted maintainer page or **Optional issue form for visitors** in the static copy, select **Download issue form**. Review it before adding `.github/ISSUE_TEMPLATE/openpool-request.yml` on your default branch. Check for inherited templates first because a repository’s own forms can replace them.

The form collects the requested change and how to verify it. It applies no labels. Review each request before adding `openpool`. Keep that label off public forms and automatic rules. OpenPool sees which labels are present and cannot establish who added them.

### Share the setup

Choose **Download setup ZIP** for the policy, optional visitor form and instructions. Extract into an empty folder and add only missing files. The ZIP cannot create a GitHub label. After tagging an issue, enter the repository and use **Copy Markdown** or **Show QR code**. A matching production build links to the issues page in the Next.js app or the project checker in the static export. Offline and preview copies share the filtered GitHub issues directly.

## Check a project

### Browser-only README repairs

For a zero-token example, open `website/index.html` and choose **Try a fix**. The fictional example repairs two local links and lets you save a patch without any GitHub or model requests.

For real repairs this older tool requires a dedicated `.github/openpool.json` containing `{"openpool":1,"labels":["openpool: readme"]}` and an issue labelled `openpool: readme`. It also accepts `"enabled":true`. The general `openpool` policy above routes README work through the same agent flow as other issues. Keep an existing policy intact unless the maintainer has chosen to change it.

For this browser tool choose **Enter a project** or open `website/run/index.html`. A prefilled name never starts a public check.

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

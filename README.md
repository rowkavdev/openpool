# OpenPool

**Before your weekly Codex reset, decide how much allowance to keep and find a contribution you can review.** With 19% left, you could offer 14 percentage points to open source and keep 5 for yourself. The planner uses the percentages you enter. It never converts them to tokens or money.

**[Find tagged issues](https://openpool-cyan.vercel.app/issues/) · [Community](https://openpool-cyan.vercel.app/community/) · [Plan your reset](https://openpool-cyan.vercel.app/codex/) · [Invite contributors](https://openpool-cyan.vercel.app/join/) · [OpenPool home](https://openpool-cyan.vercel.app/)**

[Download the source ZIP](https://github.com/rowkavdev/openpool/archive/refs/heads/main.zip) · [Add a project](#add-a-project) · [Start the studio](#try-the-studio) · [Host the site](docs/hosting.md)

**Maintainers** can invite help on any issue by tagging it `openpool` after [one-time setup](#add-a-project). **Contributors** can check a project or issue URL, review the work on GitHub and copy a task for their own coding agent. The task asks for a local patch for review.

For a browser-only demo, [try a README fix](https://openpool-cyan.vercel.app/run/#example). Choose which links to repair in a fictional project, inspect the diff and save a patch. To work offline, extract the whole source ZIP and open **`website/index.html`** in your browser. The [Next.js site](web/README.md) adds agent handoff, an opt-in directory and public participation counts.

![OpenPool home with a weekly allowance example and a link to try a README fix](docs/media/home.png)

## Make a contribution

On the [issues page](https://openpool-cyan.vercel.app/issues/), enter `owner/repo` or a public GitHub issue URL. Choose **Find issues**, read the issue on GitHub, then select **Review task → Copy agent task**. Confirm the scope and your remaining allowance before you start a turn. Inspect the local changes and test results before deciding whether to contribute them.

The static download includes these tools. Real public checks require an internet connection.

| From the static home page | What happens |
| --- | --- |
| **Enter a project** | For projects using the separate `openpool: readme` policy, enter `owner/repo` and choose **Find a fix**. OpenPool checks the rule and an eligible issue, then shows a proposed change to `README.md`. |
| **Enter a project → Pick for me** | List two or three projects you trust. Rank by project order, changed lines, links fixed or issue age. Choose **Check and review** to verify the winner again. |
| **Plan with my limits** | Enter your weekly reading and reset time, plus your five-hour limit if present. Choose how much to keep in each window. Review issue links and record actual tokens after a separate Codex turn. |
| **Check a folder** | Inspect your own checkout offline. Review the suggested links and save a patch or a corrected README. Your files stay untouched. |
| **Open activity** | Combine saved project checks and turn receipts in one tab. See which issues you already tried and how many tokens you recorded. |
| **Check a project** | Check the repository’s public file, then choose **Find issues** to see eligible work under the project’s labels. |
| **README cards** | Download light and dark invitations with Markdown. The [studio](#try-the-studio) adds issue counts, contributor cards and more sizes. |

For repeat use, [build a single offline HTML file](docs/portable.md) from a trusted checkout. To try your own folder, choose one without symlinks and check the preview before using any download.

The README rule runs in your browser and uses **zero model tokens**. A real project check uses up to ten anonymous GitHub reads. A three-project comparison plus final review uses up to 40. GitHub limits apply separately from Codex. You decide whether to save a patch and submit a pull request. The browser cannot claim an issue, spend your allowance or stop a running turn.

[Walk through a contribution](docs/contribute.md) · [Plan around a reset](#set-aside-capacity-before-a-reset) · [Understand the safety model](SECURITY.md)

## Add a project

Open your public repository in Codex and paste this task, or use **Copy setup task** on [the maintainer page](https://openpool-cyan.vercel.app/join/). Your agent uses your own GitHub permissions. It leaves issue selection to you.

```text
Set up OpenPool in the current repo. Verify the exact GitHub upstream, default branch and my permissions. Continue only for one active public non-fork project with Issues enabled. Stop if the target, paths or permissions are unclear, either path is a link, an existing policy differs or the label is already used for something else.
Create the GitHub label "openpool" if missing (color 87ABFF, description "Open to a reviewed contribution through OpenPool."). Never change existing labels or tag issues.
If missing, add only .github/openpool.json with this JSON and a final newline:
{"openpool":1,"labels":["openpool"]}
Follow branch rules. Publish only this file if authorized, using a pull request when required. Never include unrelated changes, force push, run repo scripts or install anything. Verify the label and default-branch file on GitHub. Report any pending review or blocker. Leave issue selection to me.
```

Once the file is on the default branch and the label exists, **tag any open, unlocked, unassigned issue with `openpool`**. Bugs, features, tests and documentation all qualify. If your project requires a pull request, review and merge the setup change first.

For [manual setup](docs/contribute.md#invite-a-contribution), create the GitHub label once and save this rule as `.github/openpool.json` with a final newline. Preserve existing policies.

```json
{"openpool":1,"labels":["openpool"]}
```

Keep the label under maintainer control. The [optional visitor form](docs/contribute.md#invite-reports) leaves requests unlabelled. Remove the label to withdraw an issue, or remove the file or set `"enabled":false` to pause the project. Existing downloads remain with their owners.

The [browser README fixer](docs/contribute.md#check-a-project) is a separate tool for projects with the single-label `openpool: readme` policy. A standard `openpool` invitation can include README work through the same agent flow as any other issue.

<details>
<summary>List a project in the general directory or choose other issue labels</summary>

The general directory also accepts a shorter configuration. It enables the directory’s default labels. Use the explicit `openpool` rule above for the agent issue queue.

```json
{"openpool":1}
```

OpenPool looks for open, unlocked and unassigned issues labelled `good first issue` or `help wanted`. To change the labels, name yours in the same file.

```json
{"openpool":1,"labels":["docs help","agent candidate"]}
```

Open **Which issues would qualify? → Try a sample** in the editor. Changing to the dedicated `agent candidate` label adds issue 43 and drops 41 and 42 in that example. You can [test your own labels](docs/directory.md#preview-issue-labels) against one saved page of public issues.

To generate this file, choose **Advanced planning tools → Edit project labels** on the home page or choose **Explore → Set up OpenPool** in the studio. Keep the defaults or choose up to eight issue labels. Extract the downloaded ZIP into a fresh folder. Review the file before copying it into your repository. Already have the file? Choose **Open existing file** and **Edit a copy** to review a change before downloading. Editing labels on a disabled listing keeps it disabled. [Which files can I edit?](docs/directory.md#edit-an-existing-file)

Use **Check a project** on the static website to check your public file. The file check and optional issue lookup are separate steps. Browsers can block GitHub requests from local files. In that case, use an HTTPS copy of the site or [run the studio](#try-the-studio) in public mode.

For a searchable local directory, paste the repository URL into a public-mode studio. An operator can also enable [limited automatic discovery](docs/directory.md). If the directory shows zero candidates, open [List an issue](docs/directory.md#list-an-issue) to see which labels qualify. A listing invites review. Maintainers still decide which contributions to accept.

Missing the file? **Set up this project** opens a [step-by-step guide](docs/directory.md#add-the-file-on-github). Copy the path and JSON, review the change on GitHub and return to check it.

A directory must see a withdrawal or let its snapshot expire. Previously exported images remain on disk.

</details>

## Try the studio

For the full local directory, card renderer, usage reports and private agent planner, start in a fresh, trusted source folder. With Python 3.11+ including SQLite and Node.js 24 on PATH, run this command.

```sh
python -I quick.py
```

On first use this downloads two pinned renderer packages directly from the npm registry, including a native binary. Later launches verify and reuse them. No npm command is needed. [Offline setup and supported platforms](docs/quick.md).

Open the printed `http://127.0.0.1` address. Select `example/core` to inspect six fictional issues. Choose a project or contributor, switch size and theme, then download SVG or PNG. For a public README, choose **Static file → Download README kit**. Copy the images and example markup into your repository. A card for a verified public listing opens its project or contributor profile on GitHub. Samples have no destination. [Refresh the same paths later](docs/directory.md#refresh-a-readme-kit). A localhost preview link works only on your computer.

![Studio showing a fictional project with six candidate issues and README card controls](docs/media/studio.png)

Press Ctrl+C to stop. The quick launcher uses temporary data by default. For real public repositories, start a separate session.

```sh
python -I quick.py --public
```

<details>
<summary>Prefer npm or already using the studio?</summary>

Use a separate checkout for this method. If npm dependencies are already installed, skip the first command. These commands use the regular studio's persistent data directory. To check public projects add `--public` to the last command.

```sh
npm ci --prefix renderer --ignore-scripts --no-audit --no-fund
python -B start.py --check
python -B start.py
```

For operator discovery, data locations and other flags, see [Run a directory](docs/directory.md).

</details>

Paste `https://github.com/rowkavdev/openpool` into the search box and select **Check**. On an empty directory, **Try rowkavdev/openpool** fills in the address for you. Search by name after it has been added. Open **How projects appear** to see whether discovery is running and check a missing repository by `owner/name`. If you only know the organization or user, try [**Find by owner**](docs/directory.md#look-under-one-owner). A search can cost 25 anonymous GitHub reads. Selecting a result only fills the form. Choose **Check** to verify the project again and list it. Samples and public records are kept separately. [How discovery, credit and refresh work](docs/directory.md).

## Choose work locally

1. In **Explore**, select `example/core` and choose **Review issues**.
2. Choose **Add to queue**, **Load example/tools**, then **Add to queue** again.
3. In **Selection**, choose **Queue (2)**. Preview **My agent** to see five reviewed options. No model runs in the preview.
4. Choose **Compare rules**. At 4,000 tokens each rule picks a different issue. **Biggest impact** leaves 1,000 tokens. **Large tasks only** uses the whole estimate. Select **Use this rule**, then **Check choice** to preview it again.
5. Select **My agent → Preview shortlist → Choose with a chat**. Inspect what you would share. To try it, copy the request to a trusted chat with tools disabled. Paste its one-time reply into the studio to see the [rechecked estimate](docs/work.md#try-a-coding-chat). You can also cancel without sending anything.
6. Open **Usage** and choose **Use balance in Work**. Preview again. With only 610 tokens left, none of these five issues fits.

Want to take on more than one issue? Open [Compare combinations](docs/work.md#compare-combinations) after a shortlist preview. See how many fit, maximise your impact or need ratings, or try a mix of your own. Check one choice at a time.

Reviewing similar issues? **Reuse estimate** fills in kind, size and estimated tokens from your last new review in the same project. Check and approve each issue separately.

The studio keeps up to five trusted projects and 20 reviews in this tab. Reloading clears the queue. To reuse ratings from a saved policy, [open previous reviews](docs/work.md#resume-a-review) and confirm the issues again. [How to review and save a policy](docs/work.md) · [Queue request format](docs/queue.md)

Try the full decision path with just Python. The sample uses fictional projects, a temporary ledger and a deterministic stand-in for a model.

```sh
cd engine
python -B -m agentkit
```

Five choices go in. One ID comes back. Four sample receipts leave only 610 tokens after a reserve, so the planner holds the earlier choice. [Connect your own host to the local studio](docs/planner.md).

| Mode | What happens |
| --- | --- |
| Manual | Request a specific issue you have reviewed. |
| Automatic | Rank your approved issues by trust, need, size or impact. You can also limit the list to large tasks. |
| Agent | Give your model up to ten approved options. Return one offered ID to your host for a fresh check. |

[Run the examples](docs/choosing.md) to see each mode. For MCP clients, the [optional local adapter](integrations/planner_mcp/README.md) exposes only `openpool_offer` and `openpool_review`. [Adapter 2](integrations/planner_mcp/README.md#upgrade-to-adapter-2) pairs each choice with the original `offerId` so a late reply cannot accidentally match a replacement list.

If the adapter returns a hold, [check your local setup privately](integrations/planner_mcp/PREFLIGHT.md) before spending another model call. A [ledger-only check](integrations/planner_mcp/PREFLIGHT.md#check-just-the-ledger) can identify a pending or conflicting receipt even after the offer expires. Unknown holds exclude work by default. Every suggestion has `authorized: false`. Nothing clones a project, connects over SSH, claims work, edits a checkout or opens a pull request.

## Keep track of usage

The [local ledger](docs/usage.md) accepts selected counters from Codex, OpenAI Responses and Anthropic Messages. It records input, output, cached and reasoning tokens when reported, along with the configured effort setting. It rejects conflicting retries and keeps missing values unknown. No prompts, reasoning text or credentials are required.

If your host receives usage later, it can [hold suggestions while receipts are missing](docs/guard.md). This optional, one-way upgrade changes how every writer records calls. Read the migration steps before enabling it.

Try **Usage → Project → example/core**. In the four fictional records, issue 7 used 2,750 tokens across three calls. Issue 8 used 390. Open a row to see the sources and reasoning coverage. Use [an optional private issue report](docs/project-usage.md) to do the same with your own data. Standard summaries omit repository names and issue numbers.

To see what a retry costs, open [sample-summary.json](examples/host/sample-summary.json) from your extracted folder in **Usage → Open summary**. [Six deliveries](examples/host/README.md) represent three calls. After the reserve, 500 tokens remain.

For a Python integration, [record a finished call](docs/receipts.md) from the final usage object your host already receives. The handler accepts Responses, Messages and Codex CLI counters. It requires an existing ledger and counts a repeated delivery once.

## Set aside capacity before a reset

On the home page, choose **Plan with my limits**. Enter the current percentage and local reset time for each limit Codex shows. If you have 19% of the week left and offer 14 points, your stop line is 95% used. Recheck Codex before each new turn. A turn can exceed your target. Stop if the reading is incomplete or Codex asks for paid credits.

Use **Choose an issue** to compare up to ten public issue links across five projects without fetching them. The planner can prepare a request for a separate coding chat. You control any sharing and execution. After work, **Tokens used** records final usage you provide. [See the full workflow](docs/contribute.md#plan-a-codex-turn).

For a token budget alongside a percentage limit, open **Limits** in the studio. In the example, 61% used with a 65% ceiling leaves four percentage points for contributions. Change usage to 65% to see the pause. To pause the shortlist too, turn on **Check limits in Work**. This tab uses the readings you enter for up to two minutes or until the first reset. Work starts in tokens-only mode.

The [optional account check](docs/work.md#plan-around-a-reset) works alongside your token budget. A trusted host must supply the actual meter readings. The MCP adapter stops suggesting issues when either limit is reached or a reading is missing. It cannot halt a running task, enforce a provider limit or predict resets.

The studio’s **Codex reset** link opens the percentage planner when its static assets are present. It does not connect your account.

A host that already receives a complete Codex account reading can use the [optional conversion helper](integrations/codex_meter/README.md). It handles a narrow range of plans and windows. It never contacts your account.

## Develop

See the [test instructions](CONTRIBUTING.md), [directory API](api/openpool.v1.openapi.json) and [third-party notices](NOTICES.md). Keep real usage and approval files outside source control.

## License

OpenPool uses the [MIT License](LICENSE). See the [component notices](NOTICES.md) for the renderer and fonts.

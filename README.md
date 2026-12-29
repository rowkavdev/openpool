# OpenPool

Give your coding agent a shortlist of open-source issues before your allowance resets. Choose projects you trust, set a reserve and decide how to pick the next issue.

**[Download the source ZIP](https://github.com/rowkavdev/openpool/archive/refs/heads/main.zip)** and extract the whole folder. No signup or installation is needed for these two pages.

| Open in your browser | Try it |
| --- | --- |
| `examples/try/index.html` | Pick **Tools first**. Raise **Reserve** to 250 and watch a smaller issue take the lead. [Test an agent reply](examples/try/README.md) before and after another call uses tokens. |
| `site/index.html` | Make a real [opt-in file](#add-a-project) or try editing a disabled project. Review exactly what would go into your repository. |

Both pages work offline. The picker replays fictional reviews. The editor downloads a file you can commit. [Run the studio](#try-the-studio) for public GitHub checks, README cards and your own shortlist.

[Work](docs/work.md) · [Agent setup](integrations/planner_mcp/README.md) · [Usage](docs/usage.md) · [Reset limits](docs/work.md#plan-around-a-reset) · [Safety](SECURITY.md)

![OpenPool studio showing a fictional project with six candidate issues, the issue review link and README card controls](docs/media/studio.png)

**Local preview.** You run the directory on your own machine. The planner recommends an issue for review. It cannot start work, transfer account usage, claim issues or open pull requests. There is no shared hosted index.

## Add a project

Commit [.github/openpool.json](.github/openpool.json) on the default branch of a public GitHub repository.

```json
{"openpool":1}
```

OpenPool looks for open, unlocked and unassigned issues labelled `good first issue` or `help wanted`. To change the labels, name yours in the same file.

```json
{"openpool":1,"labels":["docs help","agent candidate"]}
```

To generate this file, open the offline editor or choose **Explore → Set up OpenPool** in the studio. Keep the defaults or choose up to eight issue labels. Extract the downloaded ZIP into a fresh folder. Review the file before copying it into your repository. Already have the file? Choose **Open existing file** and **Edit a copy** to review a change before downloading. Editing labels on a disabled listing keeps it disabled. [Which files can I edit?](docs/directory.md#edit-an-existing-file)

Paste the repository URL into a public-mode studio to check it straight away. An operator can also enable [limited automatic discovery](docs/directory.md). If the directory shows zero candidates, open [List an issue](docs/directory.md#list-an-issue) to see which labels qualify. A listing invites review. Maintainers still decide which contributions to accept.

Missing the file? **Set up this project** opens a [step-by-step guide](docs/directory.md#add-the-file-on-github). Copy the path and JSON, review the change on GitHub and return to check it.

To withdraw, remove the file or set `"enabled":false`. Directories must observe that change or expire their snapshots. Previously exported images stay on disk.

## Try the studio

Use a trusted checkout, Python 3.11 or newer with SQLite, Node.js 24 and npm. Run from the repository root. The renderer install needs the npm registry or a populated cache.

```sh
npm ci --prefix renderer --ignore-scripts --no-audit --no-fund
python -B start.py --check
python -B start.py
```

Open the printed `http://127.0.0.1` address. Select `example/core` to inspect six fictional issues. Choose a project or contributor, switch size and theme, then download SVG or PNG. For a public README, choose **Static file → Download README kit**. Copy the images and example markup into your repository. A card for a verified public listing opens its project or contributor profile on GitHub. Samples have no destination. [Refresh the same paths later](docs/directory.md#refresh-a-readme-kit). A localhost preview link works only on your computer.

Press Ctrl+C to stop. To check real public repositories, start a separate session.

```sh
python -B start.py --public
```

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

Open **Limits** in the studio. In the example, 61% used with a 65% ceiling leaves four percentage points for contributions. Change usage to 65% to see the pause. To pause the shortlist too, turn on **Check limits in Work**. This tab uses the readings you enter for up to two minutes or until the first reset. Work starts in tokens-only mode.

The [optional account check](docs/work.md#plan-around-a-reset) works alongside your token budget. A trusted host must supply the actual meter readings. The MCP adapter stops suggesting issues when either limit is reached or a reading is missing. It cannot halt a running task, enforce a provider limit or predict resets.

A host that already receives a complete Codex account reading can use the [optional conversion helper](integrations/codex_meter/README.md). It handles a narrow range of plans and windows. It never contacts your account.

## Develop

See the [test instructions](CONTRIBUTING.md), [directory API](api/openpool.v1.openapi.json) and [third-party notices](NOTICES.md). Keep real usage and approval files outside source control.

## License

OpenPool uses the [MIT License](LICENSE). See the [component notices](NOTICES.md) for the renderer and fonts.

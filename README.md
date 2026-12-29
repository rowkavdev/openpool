# OpenPool

Turn spare coding allowance into an open-source contribution. Keep a reserve, compare issues from projects you trust and choose one yourself or ask your coding agent to pick.

**[Download the ZIP](https://github.com/rowkavdev/openpool/archive/refs/heads/main.zip)** · [Add your project](#add-a-project) · [Start the studio](#try-the-studio) · [Host the site](docs/hosting.md)

Extract the ZIP and open `website/index.html` in a browser. **No install or signup.** Drag the divider to keep 1,250 of the 4,000 example tokens. Choose **Compare combinations with this reserve** to take the same five issues into the planner.

![OpenPool with a 1,000-token reserve and four of five sample issues within budget](docs/media/home.png)

| I want to… | Start here |
| --- | --- |
| Plan real work | Choose **Plan a contribution**. Paste up to ten public GitHub issue links, one per line. Add an estimate after each link. The planner works locally without fetching the issues. |
| Join as a maintainer | Choose **Set up a project** and compare labels. Commit one [small file](#add-a-project) on your default branch. |
| Find a project | Enter `owner/repo` under **Find a project**. Select **Check file** to verify its public opt-in on GitHub. Try `rowkavdev/openpool`. |
| Invite contributors | Use **README cards** to download a light and dark invitation with Markdown. For issue counts, contributor cards or different sizes, use the [studio](#try-the-studio). |
| Connect a coding agent | [Try a reply offline](examples/try/README.md), [choose in a chat](docs/work.md#try-a-coding-chat) or use the optional [MCP integration](integrations/planner_mcp/README.md). |

OpenPool suggests work for review. It cannot spend or transfer your allowance, run repository commands, claim an issue or submit a pull request. Estimates can be wrong. Recheck the issue and follow the maintainer’s contribution rules.

[Work](docs/work.md) · [Usage](docs/usage.md) · [Reset limits](docs/work.md#plan-around-a-reset) · [Safety](SECURITY.md)

## Add a project

Commit [.github/openpool.json](.github/openpool.json) on the default branch of a public GitHub repository.

```json
{"openpool":1}
```

OpenPool looks for open, unlocked and unassigned issues labelled `good first issue` or `help wanted`. To change the labels, name yours in the same file.

```json
{"openpool":1,"labels":["docs help","agent candidate"]}
```

Open **Which issues would qualify? → Try a sample** in the editor. Changing to the dedicated `agent candidate` label adds issue 43 and drops 41 and 42 in that example. You can [test your own labels](docs/directory.md#preview-issue-labels) against one saved page of public issues.

To generate this file, open the offline editor or choose **Explore → Set up OpenPool** in the studio. Keep the defaults or choose up to eight issue labels. Extract the downloaded ZIP into a fresh folder. Review the file before copying it into your repository. Already have the file? Choose **Open existing file** and **Edit a copy** to review a change before downloading. Editing labels on a disabled listing keeps it disabled. [Which files can I edit?](docs/directory.md#edit-an-existing-file)

Use **Find a project** on the website to check your public file. A file check does not verify issues. Browsers can block GitHub requests from local files. In that case, use an HTTPS copy of the site or [run the studio](#try-the-studio) in public mode.

For a searchable local directory, paste the repository URL into a public-mode studio. An operator can also enable [limited automatic discovery](docs/directory.md). If the directory shows zero candidates, open [List an issue](docs/directory.md#list-an-issue) to see which labels qualify. A listing invites review. Maintainers still decide which contributions to accept.

Missing the file? **Set up this project** opens a [step-by-step guide](docs/directory.md#add-the-file-on-github). Copy the path and JSON, review the change on GitHub and return to check it.

To withdraw, remove the file or set `"enabled":false`. Directories must observe that change or expire their snapshots. Previously exported images stay on disk.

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

Open **Limits** in the studio. In the example, 61% used with a 65% ceiling leaves four percentage points for contributions. Change usage to 65% to see the pause. To pause the shortlist too, turn on **Check limits in Work**. This tab uses the readings you enter for up to two minutes or until the first reset. Work starts in tokens-only mode.

The [optional account check](docs/work.md#plan-around-a-reset) works alongside your token budget. A trusted host must supply the actual meter readings. The MCP adapter stops suggesting issues when either limit is reached or a reading is missing. It cannot halt a running task, enforce a provider limit or predict resets.

A host that already receives a complete Codex account reading can use the [optional conversion helper](integrations/codex_meter/README.md). It handles a narrow range of plans and windows. It never contacts your account.

## Develop

See the [test instructions](CONTRIBUTING.md), [directory API](api/openpool.v1.openapi.json) and [third-party notices](NOTICES.md). Keep real usage and approval files outside source control.

## License

OpenPool uses the [MIT License](LICENSE). See the [component notices](NOTICES.md) for the renderer and fonts.

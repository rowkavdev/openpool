# OpenPool

Put spare coding-agent capacity towards open-source issues that maintainers actually want help with. A single file opts a project in. Contributors keep their project choices, token budgets and usage records on their own machines.

[Studio](#try-the-studio) · [Choose work](docs/work.md) · [Connect an agent](integrations/planner_mcp/README.md) · [Usage](docs/usage.md) · [Reset limits](docs/work.md#plan-around-a-reset) · [Safety](SECURITY.md)

![Fictional project card showing six candidate issues and two claims](docs/media/project.svg)

**Early preview.** This repository contains a local directory, card studio and Python libraries. You can inspect public projects, export images, rank work and record usage today. There is no hosted directory, account signup or background worker. The sample above uses fictional data.

## Add a project

Commit [.github/openpool.json](.github/openpool.json) on the default branch of a public GitHub repository.

```json
{"openpool":1}
```

OpenPool looks for open, unlocked and unassigned issues labelled `good first issue` or `help wanted`. To change the labels, name yours in the same file.

```json
{"openpool":1,"labels":["docs help","agent candidate"]}
```

Paste the repository URL into a public-mode studio to check it straight away. An operator can also enable [limited automatic discovery](docs/directory.md). A listing invites review. Maintainers still decide which contributions to accept.

To withdraw, remove the file or set `"enabled":false`. Directories must observe that change or expire their snapshots. Previously exported images stay on disk.

## Try the studio

Use a trusted checkout, Python 3.11 or newer with SQLite, Node.js 24 and npm. Run from the repository root. The renderer install needs the npm registry or a populated cache.

```sh
npm ci --prefix renderer --ignore-scripts --no-audit --no-fund
python -B start.py --check
python -B start.py
```

Open the printed `http://127.0.0.1` address. Select `example/core` to inspect six fictional issues. Choose a project or contributor, switch size and theme, then download SVG or PNG. Commit a downloaded image to your own repository to embed it in a public README. A localhost preview link works only on your computer.

Press Ctrl+C to stop. To check real public repositories, start a separate session.

```sh
python -B start.py --public
```

Paste `https://github.com/rowkavdev/openpool` into the search box and check the project. Search by name after it has been added. Public checks read GitHub on demand. Samples and public records are kept separately. [How discovery, credit and refresh work](docs/directory.md).

## Choose work locally

Open **Work** in the studio. Preview a shortlist, change a rating or choose one issue. Open **Usage** to see input, output, cache reads and reasoning coverage. Apply the example balance and see which choices still fit. [Try the one-minute walkthrough](docs/work.md).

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

Unknown holds exclude work by default. Every suggestion has `authorized: false`. Nothing clones a project, connects over SSH, claims work, edits a checkout or opens a pull request.

## Keep track of usage

The [local ledger](docs/usage.md) accepts selected counters from Codex, OpenAI Responses and Anthropic Messages. It records input, output, cached and reasoning tokens when reported, along with the configured effort setting. It rejects conflicting retries and keeps missing values unknown. No prompts, reasoning text or credentials are required.

For a Python integration, [record a finished call](docs/receipts.md) from the final usage object your host already receives. The handler accepts Responses, Messages and Codex CLI counters. It requires an existing ledger and counts a repeated delivery once.

## Set aside capacity before a reset

Open **Limits** in the studio. In the example, 61% used with a 65% ceiling leaves four percentage points for contributions. Change usage to 65% to see the pause. Try an independent session ceiling as well.

The [optional account check](docs/work.md#plan-around-a-reset) works alongside your token budget. A trusted host must supply the actual meter readings. The MCP adapter stops suggesting issues when either limit is reached or a reading is missing. It cannot halt a running task, enforce a provider limit or predict resets.

## Develop

See the [test instructions](CONTRIBUTING.md), [directory API](api/openpool.v1.openapi.json) and [third-party notices](NOTICES.md). Keep real usage and approval files outside source control.

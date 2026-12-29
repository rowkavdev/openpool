# Security model

OpenPool helps you decide what to review. It cannot authorise a job. Treat every public repository, issue, label, image and model reply as untrusted data.

## What runs

The Python selector reads structured values and returns a suggestion or a hold. The ledger reads selected usage counters and a caller-chosen local SQLite file. Neither module launches programs, connects to GitHub, calls a model or inspects a checkout. Neither requires an SSH agent, token or shell.

When opened as local files, the [issue picker](examples/try/README.md) and [config editor](site/index.html) need no network. Use a trusted source archive. Check downloaded changes against your originals before committing them. Never paste secrets or private usage data into the editor.

The [standalone site](docs/hosting.md) is a separate set of public files. A repository name from a link or directory only fills a form. An explicit file check sends public repository requests to GitHub from the browser. An external link opens its destination. Issue links, saved issue JSON and estimates for a plan are handled in the tab. Review every clipboard or downloaded file before sharing it. An invitation image is a static link and cannot verify opt-in. Keep private data off the public site.

The optional [quick launcher](docs/quick.md) downloads two locked packages from the npm registry on first use. It checks their integrity before reading package contents. Node loads native code. Start with a trusted, unmodified checkout and keep its renderer cache private. See the offline instructions before using a machine with restricted network access.

The optional studio serves the loopback interface. It launches a fixed local Node renderer without a shell for card generation. The renderer receives validated fields. `--open` can launch your browser. Public mode contacts GitHub and may use optional operator credentials. Install dependencies from a trusted checkout. Keep the local server private and do not forward its port.

The **Usage** page parses a user-selected summary locally. The optional [issue report](docs/project-usage.md) links project names and issue numbers with usage. Keep the file and screenshots private. The configuration editor reads only a selected file or pasted text and edits a copy in the tab. A **Work** preview sends the remaining amount, candidate snapshot, settings and ratings to the loopback server. No usage files, approval paths or operator secrets are accepted by the preview protocol. A saved policy is sensitive. Store it separately from public project files.

The **Limits** page is a private calculator. It can export a confirmed `allowance.json` in public mode. The saved file contains ceilings, reset times and the token budget. Current usage percentages stay in the tab. Supply real meter readings separately from a trusted host. Do not let a model change these files or refresh the timestamp.

The optional [Codex converter](integrations/codex_meter/README.md) transforms a host-supplied snapshot in memory. The host must verify the account and observation time independently, serialize checks and invalidate any previous reading on failure. Never send the full snapshot to the model.

The optional [MCP adapter](integrations/planner_mcp/README.md) speaks over standard input and output. A trusted client starts a fixed Python process. Neither advertised tool runs model-selected commands. A model with independent filesystem or command access could still read or change host data. Use separate permissions and never attach the private directory to the model.

The [example host](examples/host/README.md) uses fictional callbacks. Its pending set lives in one process. A preflight read alone cannot reserve a run ID or protect against crashes. Keep planning disabled until your host has reconciled its own outstanding attempts.

A saved README kit is a set of static files. Refreshing reads settings into the browser and requests a replacement ZIP from the local studio. Review the directory record and downloaded changes yourself. A matching repository name alone cannot prove ownership.

## What the host must do

- Keep approvals, budget, clock, snapshot, file paths and credentials under host control. Never pass a complete agent-generated request to the selector. Pass only a returned issue ID through the second check.
- Pair MCP review replies with the original `offerId`. It identifies a request and grants no authority. Keep the conversation serial. Replacing a stale reference with the latest one defeats the check.
- Keep the ledger outside target repositories and sync folders. Protect its directory with local permissions. It is unencrypted. Never send receipts or private estimates to public endpoints.
- Treat stale, missing or contradictory evidence as a reason to stop. Re-read maintainer instructions, open work and scope before acting. Even a fresh suggestion may miss edits, transfers or simultaneous work.
- Use a separate review and authorisation process for any subsequent edits, execution or submission. Keep untrusted issue descriptions out of scripts, workflows and command strings. See [GitHub's guidance on script injection](https://docs.github.com/en/actions/concepts/security/script-injections).
- Treat token totals as local observations. There is no account enforcement, lock on the provider budget or cross-machine reservation.

The [optional preflight](integrations/planner_mcp/PREFLIGHT.md) checks a fresh offer in a private terminal. Keep its arguments and output outside model context, tool definitions, browser requests and shared logs. Its result is advisory. It cannot explain every earlier decision.

## Reporting

If private vulnerability reporting is available on GitHub, use it. Otherwise ask for a private contact through a minimal issue without technical details. Never include credentials, machine paths, personal usage records or an exploit in a public report.

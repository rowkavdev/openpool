# Security model

OpenPool can prepare a local patch for review or help choose work. A suggestion, activity record or downloaded patch grants no authority to run code or change a repository. Treat every public repository, issue, label, image and model reply as untrusted data.

## What runs

The Python selector reads structured values and returns a suggestion or a hold. The ledger reads selected usage counters and a caller-chosen local SQLite file. Neither module launches programs, connects to GitHub, calls a model or inspects a checkout. Neither requires an SSH agent, token or shell.

When opened as local files, the [issue picker](examples/try/README.md) and [config editor](site/index.html) need no network. Use a trusted source archive. Check downloaded changes against your originals before committing them. Never paste secrets or private usage data into the editor.

The [standalone site](docs/hosting.md) runs in the browser. Only three pages can call the public GitHub API after a visitor asks. The checker verifies the general file and can look up issue numbers. The invitation page verifies a listing. The [guided contributor page](docs/contribute.md) checks the narrower README rule. Repository links can prefill these forms. A fictional example uses simulated reads. The default static build never needs a GitHub credential.

Activity records can identify projects, issues and times. Codex receipts can also contain usage figures. Keep exported files outside repositories and sync folders. The default real export names are ignored by Git as a precaution. Renaming or copying a file can remove that protection.

The [maintainer page](website/join/index.html) prepares GitHub links locally. Following one sends its destination and any prefilled fields to GitHub. Review the file, branch, issue and labels there before saving. Keep `openpool: readme` off automatic rules and public issue forms. Anyone can file a report with `openpool: request`. Only a trusted maintainer should promote a reviewed report. OpenPool cannot establish who attached a label.

The reset planner uses the readings and issue links you supply in the tab. It cannot sign in to Codex, reserve allowance or stop an ongoing turn. No built-in model runs a selected issue. A separate chat or host can have its own tools, access and costs. Inspect any optional request before sharing. Treat `openpool-turns.json` as private because it can contain issue IDs, times, model details and usage counters.

## Guided README checks

- Each public check uses anonymous GET requests to `api.github.com`. GitHub receives the requested public names and ordinary connection details. The reader omits credentials and refuses redirects. It limits time, response bytes and calls. Comparing three projects and reviewing one selection can use up to 40 reads.
- The browser receives GitHub responses that can include issue bodies and user metadata. The rule uses structured issue fields only. It reads one filtered page, verifies the opt-in file and README at one commit, then rechecks the selected issue, default branch and repository identity. These checks cannot prevent concurrent changes.
- The repair only proposes local link edits in the root README. It runs no shell, SSH, repository scripts or model, and never submits a change. A Git object ID identifies content without proving authorship. Review the diff, current permissions, commit, issue status and other contributions before applying anything. A downloaded patch can include surrounding README text.
- The two-minute review window limits when the page can offer a real patch. A download stays on disk after expiry or withdrawal. The optional pull request controls copy a suggested title or description only when asked. Opening the pinned README or issue navigates to GitHub.
- Activity exports can identify public repositories, commits and issues. They are editable, unsigned and omit file contents and issue prose. Earlier export records can exclude already attempted issues in **Pick for me**. They cannot grant trust or opt in a project. Inspect exports before sharing them.

## Private file selections

Use a trusted build. A folder picker exposes the selected files to that page. The local checker inspects paths and reads the root README only, including a recheck of the selected file before export. Browsers can retain a snapshot or omit entries. Use a trusted folder without symlinks. Verify paths and the complete diff against the current checkout. A local proposal does not establish project consent.

Activity reads selected JSON in memory. It cannot authenticate a receipt, confirm submission, or establish who used an account. Project names, dates and usage can be sensitive. Clear the session when finished and keep the original files private. Both local tools disable network connections. No browser page launches a model or controls your subscription.

## Local studio and integrations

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

# OpenPool guides

[Browse projects](https://openpool-cyan.vercel.app/browse/) · [Search all tools](https://openpool-cyan.vercel.app/docs/) · [Detailed reference](reference.md)

## Contribute

1. Open [For Codex](https://openpool-cyan.vercel.app/browse/#openpool) for tagged work or [check a link](https://openpool-cyan.vercel.app/issues/). You can enter a GitHub URL or `owner/repo#123`.
2. Read the issue on GitHub. Choose **Review task** to recheck the issue and the project’s opt-in. Copy the task into your coding agent.
3. Inspect the patch and tests. Recheck the issue and follow the project’s contribution rules when you open a pull request.

For a manual contribution, [browse public GitHub issues](https://openpool-cyan.vercel.app/browse/#issues). Use **/** to search, filter by language and label and use the link button to share those filters and your search. Bookmarks stay in your browser. Select **Rules** for a link to the project’s own guidance. Check the discussion and existing pull requests before you start. Public “good first issue” and “help wanted” labels never authorize agent work.

| Question | Guide |
| --- | --- |
| Can I try a patch before connecting anything? | [Interactive example](https://openpool-cyan.vercel.app/demo/) |
| What qualifies as available? | [Project rules and issue selection](contribute.md) |
| How do I keep some of my allowance? | [Reset windows and percentages](guard.md) |
| How do I measure actual usage? | [Token receipts](receipts.md) · [Activity](usage.md) |
| Can I work with a local checkout? | [Studio quick start](quick.md) · [Offline tools](portable.md) |

## Maintain a project

Open the project in your coding agent and paste the [setup task](reference.md#add-a-project). It creates the GitHub label and adds one file through your normal branch rules. Once the change lands, tag any open, unlocked, unassigned issue with `openpool`.

| Task | Guide |
| --- | --- |
| Add the opt-in by hand | [File and label](contribute.md#invite-a-contribution) |
| Show available work in your README | [Badges and project cards](embeds.md) |
| Troubleshoot a missing listing | [Directory checks](directory.md) |
| Change eligibility or withdraw | [Labels and opt-out](reference.md#add-a-project) |
| Understand the totals | [Public snapshots](../web/README.md#community-counts) · [Local reports](project-usage.md) |

### Why is my issue missing?

Check that the file is on the **default branch** and that the GitHub label is exactly `openpool`. Assigned, locked or closed issues and pull requests are excluded. Search indexing can lag. Check the exact issue URL to get a direct result. If GitHub limits public requests, wait for the window to reset.

### What can an agent change?

The website reads public GitHub data. The setup task uses the maintainer’s own GitHub permissions. A contributor task asks for a patch in an isolated checkout. The maintainer still reviews changes through the repository’s usual process. Never put the invitation label on an automatic issue template.

## Build and integrate

- [Run the Next.js site](../web/README.md) · [Host the static tools](hosting.md) · [Source contributions](../CONTRIBUTING.md)
- [Local studio](reference.md#try-the-studio) · [API specification](../api/openpool.v1.openapi.json) · [Work queues](queue.md)
- [MCP adapter](../integrations/planner_mcp/README.md) · [Codex meter](../integrations/codex_meter/README.md) · [Security](../SECURITY.md)

# OpenPool web

Find a project, check a maintainer-tagged issue and hand it to your coding agent before your next Codex reset. The site runs on Next.js. It uses Motion for React, Radix, Geist, cmdk, Lucide, Phosphor and Auth.js. The local examples produce real patch files for fictional projects without using a subscription.

## Run locally

Use a recent Node.js 24 release and the pnpm version in package.json. Run these commands in the web directory.

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm run preview
```

Visit [the local preview](http://127.0.0.1:48760/). For live edits run `pnpm run dev -H 127.0.0.1 -p 48760` instead of the build and preview. Use a single server on this port.

## First visit

- The homepage features enrolled projects and a fictional patch you can preview. **Browse projects** opens the directory at `/browse/`.
- **GitHub** lists external issues for human contributors. **Rules** opens a dated summary where available and links to the project’s own guidance. Filter by language, label or comments. The link button copies the current filters and search term. Bookmarks stay in this browser.
- **For Codex** shows tagged work from participating repositories. If the list is empty, check an issue directly or select a project you maintain to find an unassigned issue on GitHub.
- **Projects** lets you search by name or language and sort by stars or recent pushes.
- Open a project to **Check issues** or copy a [badge or card](../docs/embeds.md) for its README. **Issues** also accepts a GitHub issue URL. Review the request, copy the task into your agent, then test the local patch.
- **Add a project** gives your agent a setup task. The agent creates the label and adds `.github/openpool.json` under the usual branch rules. Once the file lands, apply `openpool` to an open, unlocked, unassigned issue. Remove the label to withdraw it.
- **Guides** groups allowance, usage, discovery and maintainer tools. Press **Ctrl K** or **⌘ K** to jump to any tool.
- **Try the demo** uses fictional issues. Choose a fix, review the diff and download only the changes you want. The demo runs without a login.

## Issue discovery

The human feed uses a fixed list of public projects in `lib/work-feed.ts`. The server checks up to 100 GitHub results and shows up to four open, unlocked and unassigned issues per project, 24 overall. It projects the title, number, repository, project language, label, comment count and update time. The hourly cache falls back to `generated/work.json`. Read each thread on GitHub before contributing. This feed never enters enrolment, contributor totals, the SVG API or agent handoff.

## Community counts

The public project roster and contributor count come from a dated snapshot. On Vercel the directory and SVG embeds use an hourly cache of public GitHub metadata and eligible issues. A failed refresh falls back to saved values. The Community page shows the snapshot separately. **Refresh issues** checks the current owners with one anonymous GitHub search in your tab. It keeps the last counts if GitHub returns a partial page, a rate limit or more than 100 results. Project and profile counts stay on the dated snapshot.

To refresh the snapshot before building, run `python -B art/refresh_community.py` with Python 3.11+ and a read-only GitHub token in the refresh process's `GITHUB_TOKEN` environment variable. Keep the token out of the website. Use `--org owner` to choose the organisation and repeat `--repo owner/repo` to check additional public repositories directly. The default scope includes rowkavdev and GitHub's public code search index, which can miss new or unindexed repositories. Verify the change to `generated/community.json` and retain it between builds for daily history. Run `python -B tests/community_refresh.py` for the offline tests.

Projects need the exact general label policy and a matching GitHub label on a public, active, non-fork repository with Issues enabled. Repositories are deduplicated by GitHub ID. A public personal `login/login` repository with `{"openpool":1,"profile":true}` counts once by user ID. The snapshot stores only the aggregate profile count. It excludes sign-ins and visits. Failed refreshes keep the previous snapshot. Project links open a fresh check before any issue is handed off.

After updating the roster, export the public GitHub repository metadata as a JSON array including the participating repositories and rowkavdev/openpool. Run `python -B art/refresh_projects.py path/to/public-projects.json` to rebuild the offline directory. Review `generated/projects.json` before committing. Keep the raw export outside this directory.

## Artwork

The demo's contour landscape ships in three WebP sizes. Rebuild it offline with `node art/draw-terrain.mjs` after installing the locked dependencies. The page selects a local asset for each display and animates a small light with Motion. Reduced motion turns off the pointer response and entry effects.

## Sign-in

GitHub sign-in is optional. A clean checkout has guest access. To enable sign-in, configure the four server variables listed in `.env.example`. Supply a high-entropy session secret, a GitHub App client ID and its client secret. Put local values only in the ignored `.env.local` and keep hosted values in server-side environment settings. Use a separate session secret per environment. Never expose these through NEXT_PUBLIC variables, source archives or client code.

The callback must be exactly `<AUTH_URL>/api/auth/callback/github`. Use the canonical origin only for AUTH_URL. The existing organisation registration is *OpenPool by rowkavdev*. It has callbacks for http://127.0.0.1:48760 and https://openpool-cyan.vercel.app. Keep the numeric loopback host for local tests. GitHub supplies identity only. No repository installation is needed. The session stores the GitHub identifier and username and has an eight-hour lifetime. The server discards the access token after retrieving the public identity. The public directory fetches anonymous data on the server. On-demand repository checks run in the browser.

## Verify

Run the unit checks from the project directory. After building, keep the preview on port 48760 for the browser checks. They use an installed Chrome browser. Set OP_BROWSER to msedge to select Edge.

```sh
pnpm run lint
pnpm run typecheck
pnpm test
pnpm run test:browser
pnpm run test:a11y
node tests/session.mjs
```

The isolated session test preloads a test-only provider into a temporary server on port 48761. It uses random credentials, a new browser profile and simulated responses, then checks sign-out and stops the server. No live GitHub approval is implied by that test.

With Python and Playwright installed, `python tests/project-review.py chrome` exercises the full comparison flow with simulated GitHub responses. It checks for policy withdrawal, a new assignee, ownership or identifier changes, changed commits and rate limits before download. No online GitHub session is needed for the tests.

## Architecture and release

- The App Router handles the homepage, docs, sign-in, account, public owner search and thirteen tool routes. The native maintainer page reuses the pinned GitHub verifier and offline kit. The legacy index.html links redirect to their matching pages.
- The existing OpenPool browser tools are versioned as trusted templates in `generated/tools.json` and scripts in `public/logic`. Only these bundled templates enter the HTML renderer. Keep each template and its script revisions together. The tools use full-page navigation to isolate event listeners.
- The site does not run shell commands, post to GitHub, monitor subscription usage or spend model tokens. Downloaded patches are reviewed locally. Recheck the repository and issue before submitting work.
- For Vercel use this directory as the project root with the Next.js framework preset. Use the normal Next.js server output. The OAuth route and per-request content security policy need a server runtime. Keep preview origins in guest mode unless they have their own matching registration. Search indexing is off during review.
- Verify the target domain and sign-in with an eligible GitHub account before a public switch. Keep the previous verified deployment available for rollback.

MIT licensed. See LICENSE and NOTICE.md.

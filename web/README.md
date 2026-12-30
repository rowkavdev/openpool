# OpenPool web

A dark, responsive Next.js interface for planning a contribution before a Codex reset. It uses Motion for React, Radix, Geist, cmdk, Lucide, Phosphor and Auth.js. The local examples produce real patch files for fictional projects without using a subscription.

## Run locally

Use a recent Node.js 24 release and the pnpm version in package.json. Run these commands in the web directory.

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm run preview
```

Visit [the local preview](http://127.0.0.1:48760/). For live edits run `pnpm run dev -H 127.0.0.1 -p 48760` instead of the build and preview. Use a single server on this port.

## First visit

- Drag **Codex allowance** in the home demo. Choose a ranking, open **Review fix** and select just the changes to export. The planner uses percentage points of the whole limit. The subscription reading and actual token counts are entered by the contributor.
- Use **Explore** to check a repository, look up an owner or ask GitHub for projects tagged `openpool`. An owner lookup makes one anonymous request for up to 100 recent repositories. A search result alone never authorises a change.
- Open **For maintainers** with your repo open in a coding agent. Copy the setup task. The agent creates the GitHub label and adds `.github/openpool.json` under the usual branch rules. Once the file lands, apply `openpool` to any open, unlocked and unassigned issue you want help with. Remove the label to withdraw it. Keep the label off automated rules and public forms.
- Open **Tools → Tagged issues** or follow a project from **Community**. Choose a bug, feature, test or documentation issue and check its scope on GitHub. Review the task and copy it into your agent to prepare a local patch. The separate guided link repair tool still uses `openpool: readme`.
- **GitHub** checks the public branch and tree on request. The site only prepares an editor link when it can confirm the file is missing. To avoid a fork prompt, open it in a browser with maintenance access. Verify the path, contents and current branch before you save. **Manual** gives you the same rule as a new-file patch or JSON. The optional setup ZIP, issue form and invitation tools are under **Labels, downloads & sharing**.
- Press **Ctrl K** or **⌘ K** to jump between pages. The demo and local-file tools work without an account.

## Community counts

The site displays a dated snapshot. **Refresh issues** checks the current owners with one anonymous GitHub search in your tab. It keeps the last counts if GitHub returns a partial page, a rate limit or more than 100 results. Project and profile counts stay on the dated snapshot.

To refresh the snapshot before building, run `python -B art/refresh_community.py` with Python 3.11+ and a read-only GitHub token in the refresh process's `GITHUB_TOKEN` environment variable. Keep the token out of the website. Use `--org owner` to choose the organisation and repeat `--repo owner/repo` to check additional public repositories directly. The default scope includes rowkavdev and GitHub's public code search index, which can miss new or unindexed repositories. Verify the change to `generated/community.json` and retain it between builds for daily history. Run `python -B tests/community_refresh.py` for the offline tests.

Projects need the exact general label policy and a matching GitHub label on a public, active, non-fork repository with Issues enabled. Repositories are deduplicated by GitHub ID. A public personal `login/login` repository with `{"openpool":1,"profile":true}` counts once by user ID. The snapshot stores only the aggregate profile count. It excludes sign-ins and visits. Failed refreshes keep the previous snapshot. Project links open a fresh check before any issue is handed off.

## Artwork

The contour landscape ships in three WebP sizes. Rebuild it offline with `node art/draw-terrain.mjs` after installing the locked dependencies. The page selects a local asset for each display and animates a small light with Motion. Reduced motion turns off the pointer response and entry effects.

## Sign-in

GitHub sign-in is optional. A clean checkout has guest access. To enable sign-in, configure the four server variables listed in `.env.example`. Supply a high-entropy session secret, a GitHub App client ID and its client secret. Put local values only in the ignored `.env.local` and keep hosted values in server-side environment settings. Use a separate session secret per environment. Never expose these through NEXT_PUBLIC variables, source archives or client code.

The callback must be exactly `<AUTH_URL>/api/auth/callback/github`. Use the canonical origin only for AUTH_URL. The existing organisation registration is *OpenPool by rowkavdev*. It has callbacks for http://127.0.0.1:48760 and https://openpool-cyan.vercel.app. Keep the numeric loopback host for local tests. GitHub supplies identity only. No repository installation is needed. The session stores the GitHub identifier and username and has an eight-hour lifetime. The server discards the access token after retrieving the public identity. Anonymous repository requests happen in the browser on demand.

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
- Verify the target domain and sign-in with an eligible GitHub account before a public switch. Keep the existing static release available for rollback.

MIT licensed. See LICENSE and NOTICE.md.

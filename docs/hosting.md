# Host the public pages

For a personal trial, extract the trusted source ZIP and open **`website/index.html`**. Choose **Try a fix** for the offline example. These steps prepare a standalone site for other people. They require Python 3.11 or newer and run from the repository root.

```sh
python -B tools/test_build_site.py
python -B tools/build_site.py dist
```

Choose a **new** destination under an existing directory. A second build needs another name. The builder never empties an existing directory. Publish only the contents of a successful build, including `LICENSE`. Keep the checkout, local studio, credentials, account readings and ledgers outside the web root. No server-side code, dependency install or account is needed.

The file list lives in [build_site.py](../tools/build_site.py). Unexpected files under `website/`, missing inputs, linked files or changed editor anchors stop the build. The picker uses the checked-in [example](../examples/try/README.md), including its precomputed fictional outcomes. The setup editor uses the existing studio's local-file mode even when served over HTTP. The builder adjusts navigation and forces those branches in the output only. After an engine change, run `python -B examples/try/test_try.py` to check the outcomes before building.

The source copy links to tools elsewhere in the checkout. The **generated directory** contains all thirteen pages. The default [Find page](catalog.md) accepts direct project names without requiring a discovery service.

| Path in the export | Purpose | Browser connections to GitHub’s API |
| --- | --- | --- |
| `/`, `/codex/` | Start here and plan before a subscription reset | None |
| `/join/` | Prepare the exact README rule and optional issue form | None |
| `/run/` | [Check one project or compare up to three](contribute.md) | Only on an explicit public check |
| `/check/`, `/cards/invite/` | Verify a listing, look up issues or prepare a verified badge | Only on an explicit public check |
| `/find/`, `/cards/` | Find a project or prepare invitation images | None |
| `/plan/`, `/try/`, `/setup/` | Compare estimates, try the picker or edit labels | None |

A normal link can still take a visitor to GitHub. Repository names in URL fragments only prefill forms. Fictional examples run locally.

For a single offline file, use the [portable builder](portable.md) on the static export. Serve the original directory for web use.

## Serve and verify

For a local Linux container, follow the [Docker Compose example](../hosting/README.md). Its web server reads only the built directory and its own configuration. The browser handles any requested repository check directly.

Use any static host that preserves the directories, including a subpath. Keep the explicit `index.html` links and serve JavaScript and CSS with their correct MIME types. Disable directory listing, history fallback, injected scripts and analytics. Replace the entire build together to avoid mixing page and script versions.

For a private preview, open `dist/index.html` directly or run `python -m http.server 8000 --bind 127.0.0.1 --directory dist` and visit `http://127.0.0.1:8000/index.html`. Stop the preview with Ctrl+C. Check the browser network panel. Opening a page should make no automatic requests to external services. A browser or host policy can block optional GitHub checks. Keep the rest of the site usable without them.

Use this short acceptance check before publishing.

1. Choose **Try a fix**. Verify two edits, simulated reads and an example patch. Choose **Change project → Pick for me → Try three examples offline**. Check that both examples use no public reads.
2. Open **For maintainers**, enter a fictional `owner/repo` and follow **Open contributor view**. The name should appear without a lookup. Leave **Find a fix** untouched.
3. On the home page, adjust the weekly offer and follow the example link. Verify the same percentage on the Codex page.
4. Under **Advanced planning tools**, open the sample picker. Try **Tools first** and a reserve of 250. Reset it, open the setup editor, select **Try a disabled project → Edit a copy** and add a label. In the downloaded ZIP, verify that `.github/openpool.json` still has `"enabled": false`.

With Chrome, Git and Python Playwright available, `python -B gateway/check_run.py dist` checks the guided page from the export using intercepted GitHub responses.

## Suggested response headers

Start with these headers for the static pages and verify them on your host.

```http
Content-Security-Policy: default-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'; frame-ancestors 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'none'
Referrer-Policy: no-referrer
X-Content-Type-Options: nosniff
```

Use `connect-src https://api.github.com` only on `/run/`, `/check/` and `/cards/invite/`, including each explicit `index.html` URL. Include the mount prefix if using a subpath. Verify the effective policy on both URL forms. A second CSP header cannot relax an existing block. Avoid wildcard origins, injected credentials or a general-purpose proxy. The picker and editor also block connections in their HTML. No cross-origin sharing rule is needed for these static assets.

## Prepare a Vercel project

Use a new destination outside the source directories. These commands make a local project for review. They make no network requests, provision no domain and deploy nothing.

```sh
python -B tools/test_build_vercel.py
python -B tools/build_vercel.py preview
```

Inspect `preview/vercel.json` and `preview/public/`. The generated configuration points at `public/` and supplies headers for both page URL forms. This version includes `LICENSE.txt` and a reviewed social image. Keep the checkout, Docker files and studio outside the generated project.

Omit `--origin` for a temporary preview or whenever the permanent address is unknown. If you control a permanent project hostname, pass `--origin` with its exact lowercase HTTPS `.vercel.app` origin, without a path, query or fragment. The [builder](../tools/build_vercel.py) then adds canonical and social image URLs and allows that exact home for invitation links. A temporary deployment URL does not become trusted automatically. On an unrecognised host, the invitation page offers a plain GitHub link and a separate image download. Review the origin and the generated files before any separate publication step.

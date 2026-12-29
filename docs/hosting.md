# Host the public pages

Use a trusted checkout with Python 3.11 or newer. Run these commands from the repository root.

```sh
python -B tools/test_build_site.py
python -B tools/build_site.py dist
```

Choose a **new** destination under an existing directory. A second build needs another name. The builder never empties an existing directory. Publish only the contents of a successful build, including `LICENSE`. Keep the checkout, local studio, credentials, account readings and ledgers outside the web root. No server-side code, dependency install or account is needed.

The file list lives in [build_site.py](../tools/build_site.py). Unexpected files under `website/`, missing inputs, linked files or changed editor anchors stop the build. The picker uses the checked-in [example](../examples/try/README.md), including its precomputed fictional outcomes. The setup editor uses the existing studio's local-file mode even when served over HTTP. The builder adjusts navigation and forces those branches in the output only. After an engine change, run `python -B examples/try/test_try.py` to check the outcomes before building.

A visitor can also open `website/index.html` from an extracted source ZIP. That copy links to the editor and picker elsewhere in the checkout. Publish the **generated directory** so all seven pages are self-contained. The default [Find page](catalog.md) accepts direct project names without requiring a discovery service.

## Serve and verify

For a local Linux container, follow the [Docker Compose example](../hosting/README.md). Its web server reads only the built directory and its own configuration. The browser handles any requested repository check directly.

Use any static host that preserves the directories, including a subpath. Keep the explicit `index.html` links and serve JavaScript and CSS with their correct MIME types. Disable directory listing, history fallback, injected scripts and analytics. Replace the entire build together to avoid mixing page and script versions.

For a private preview, open `dist/index.html` directly or run `python -m http.server 8000 --bind 127.0.0.1 --directory dist` and visit `http://127.0.0.1:8000/index.html`. Stop the preview with Ctrl+C. Check the browser network panel after deployment. No page should automatically request a remote service. The project checker can read public data from GitHub after an explicit check. A browser or host policy may block that optional request. Keep the rest of the site usable without it.

On the homepage, choose **Try the full picker**. Try **Tools first**, then a reserve of 250. Reset the picker, open **Set up a repository**, select **Try a disabled project**, then **Edit a copy**. Add a label and download the ZIP. Verify that `.github/openpool.json` still has `"enabled": false`. Downloads are local copies. Review them before committing anything.

## Suggested response headers

Start with these headers for the static pages and verify them on your host.

```http
Content-Security-Policy: default-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'; frame-ancestors 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'none'
Referrer-Policy: no-referrer
X-Content-Type-Options: nosniff
```

Only for the checker page, replace the final directive with `connect-src https://api.github.com`. Apply the exception to its directory index URL too. A second CSP header cannot relax an existing block. Avoid wildcard origins, injected credentials or a general-purpose proxy. The picker and editor also block connections in their HTML. No cross-origin sharing rule is needed for these static assets.

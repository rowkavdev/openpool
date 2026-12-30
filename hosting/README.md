# Preview the static site with Docker

For a quick look, extract the source ZIP and open `website/index.html` directly. To test all thirteen pages over HTTP, use Python 3.11 or newer and Docker Compose with a local Linux engine. Start in the repository root with a fresh `dist` path, a free loopback port and an unused Compose project name. This optional preview needs no application server, account or access token.

The [Compose file](compose.yaml) uses a pinned nginx image. Compose never pulls or builds one. If your trusted local cache does not have this digest, an optional one-time download with Internet access is `docker pull nginx@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce`.

```sh
python -B tools/build_site.py dist
docker compose -p openpool-static -f hosting/compose.yaml up -d --no-build --pull never
```

Open [OpenPool on this computer](http://127.0.0.1:48749/). If the port is busy, set `OPENPOOL_PORT` to an unused high port before starting and use that port in the URL. Choose **Try a fix**. The example should show a README diff, simulated reads and zero model tokens without contacting GitHub. Check that `/run/`, `/join/` and `/codex/` also open directly. Paths such as `/site/` and `/gateway/` should return 404.

Stop and remove the preview with the same project name.

```sh
docker compose -p openpool-static -f hosting/compose.yaml down
```

Only use a successful public export as `dist`. Keep the checkout, personal data and local studio outside it. For an update, stop the preview and move the previous export aside before building a new one. The builder never overwrites a directory.

nginx runs without root access. Its only bind mounts are the read-only export and [server configuration](nginx.conf). The project uses a standard Docker bridge. Only the host's loopback port is published. The server has no upstream or access log. The file checker, invitation badge verifier and [guided README repair](../docs/contribute.md) can make anonymous GitHub reads directly from your browser after you ask. Join prepares links locally. Following those links opens GitHub.

For public hosting, review the [static hosting guide](../docs/hosting.md). Keep the loopback binding behind a trusted HTTPS reverse proxy on the host. Preserve the response headers, including the GitHub connection exception for `/run/`, `/check/`, `/cards/invite/` and their explicit `index.html` paths. This example serves the site at the origin root and supplies no TLS or public access controls.

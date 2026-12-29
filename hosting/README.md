# Preview the static site with Docker

Use Python 3.11 or newer and Docker Compose with a local Linux engine. Start in the repository root with a fresh `dist` path and a free loopback port. This optional preview needs no application server, account or access token.

The [Compose file](compose.yaml) uses a pinned nginx image. Compose never pulls or builds one. If your trusted local cache does not have this digest, an optional one-time download with Internet access is `docker pull nginx@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce`.

```sh
python -B tools/build_site.py dist
docker compose -p openpool-static -f hosting/compose.yaml up -d --no-build --pull never
```

Open [OpenPool on this computer](http://127.0.0.1:48749/). If the port is busy, set `OPENPOOL_PORT` to an unused high port before starting and use that port in the URL. Stop and remove the preview with the same project name.

```sh
docker compose -p openpool-static -f hosting/compose.yaml down
```

Only use a successful public export as `dist`. Keep the checkout, personal data and local studio outside it. For an update, stop the preview and move the previous export aside before building a new one. The builder never overwrites a directory.

nginx runs without root access. Its only bind mounts are the read-only export and [server configuration](nginx.conf). The project uses a standard Docker bridge. Only the host's loopback port is published. The server has no upstream or access log. The optional repository check contacts GitHub directly from your browser when you ask. The other tools operate locally.

For public hosting, review the [static hosting guide](../docs/hosting.md). Keep the loopback binding behind a trusted HTTPS reverse proxy on the host. Preserve the response headers, including the GitHub connection exception for both `/check/` and `/check/index.html`. This example serves the site at the origin root and supplies no TLS or public access controls.

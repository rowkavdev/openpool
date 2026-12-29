# Start OpenPool locally

Use a fresh, trusted, writable source checkout. You need Python 3.11 or later with SQLite and a trusted Node.js 24 executable on PATH. From the checkout root run one command.

```sh
python -I quick.py
```

Use `python3 -I quick.py` on macOS or Linux if needed, or `py -3 -I quick.py` on Windows. Open the exact `http://127.0.0.1:…/` link printed in the terminal. Try switching a sample card to PNG, then review the example project. Press Ctrl+C to stop. Sample data is temporary by default.

First launch fetches two packages over HTTPS from `registry.npmjs.org`. It installs only the existing renderer and matching native binding inside `renderer/node_modules`. No npm command, package scripts, Docker, account or background service is needed. Later launches verify and reuse the files without downloading. Keep the checkout private and unchanged while running. These packages include executable code.

## Other starts

| Command | Purpose |
| --- | --- |
| `python -I quick.py --check` | Prepare the renderer if needed, test six sample issues and both card formats, then exit without listening. |
| `python -I quick.py --offline` | Start the prepared sample with downloads disabled. |
| `python -I quick.py --offline ../openpool-packages` | Prepare a fresh sample installation from two local archives. |
| `python -I quick.py --public` | Start a separate public directory. Deliberate repository and owner checks can contact GitHub anonymously and disclose submitted public names. Rate limits apply. |
| `python -I quick.py --public --data ../studio-state` | Keep public listings in a private directory outside the checkout. Sample and public databases remain separate. |

For first use without internet, run `--check` on a connected machine with the same source, Node platform, architecture and Linux libc. Copy both original `.tgz` files from `renderer/node_modules/.openpool/` into `../openpool-packages` on the offline machine. Keep their names and store them outside the checkout to avoid committing binaries. Supply the folder once. An existing managed installation always uses its own copies. Public mode and offline mode are mutually exclusive.

## Boundaries and troubleshooting

- The existing local gateway checks the TCP peer, Host, Origin and browser headers. Use the printed address on this machine. Do not forward the port, expose it on a network or run through a proxy. Other local programs can reach loopback. Use only a trusted machine.
- The launcher offers no operator credentials, background refresh or code search. Never enter secrets. Public checks concern public projects only. The studio does not grant permission to run work.
- Quick start targets x64 and arm64 Node on Windows, macOS and Linux (glibc or musl). The runtime check renders actual SVG and PNG cards before listening. On an unsupported platform use the standard installation instructions if compatible.
- The launcher pins the exact renderer lockfile and verifies each package's SHA-512 before reading its contents. It requires direct HTTPS with valid certificates or the offline files. If a package, lock or installed file fails verification, stop and use a fresh trusted checkout. A dependency update needs a fresh review of the pin, file list and native loader.
- Already installed with npm? Continue using `python start.py`. Quick start leaves that installation alone. Do not mix both installation methods in one tree. Removing this checkout also removes its local renderer cache. Keep any chosen data folder separate.

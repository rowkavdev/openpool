# Working on OpenPool

Use Python 3.11 or later and install the card renderer as described in the [quick start](docs/reference.md#try-the-studio). The test suite uses synthetic data. Card tests run the real Node CLI, compare single and batched images, and check both the visible and accessible names. No live GitHub credentials are needed.

```sh
python -B -m unittest discover -s tests
python -B tools/test_build_site.py
python -B tools/test_build_vercel.py
node --test tests/*.test.cjs
python -B examples/try/test_try.py
python -I -B -S examples/host/test_calls.py
python -B start.py --check
cd engine
python -B -m unittest discover -s tests
cd ../gateway
python -B -m unittest discover -s .
cd ..
python -I -B -S integrations/codex_meter/test_reading.py
```

For [the offline picker](examples/try/README.md), regenerate the decision table after changing its fixtures or planner behavior. Use the [adapter environment](integrations/planner_mcp/README.md#offline-check) for the optional MCP and preflight tests.

The repository-level tests use synthetic GitHub responses and inert archives. The real renderer check runs inside the studio. For the public website, use [the static build instructions](docs/hosting.md) and test the extracted source links as well as the generated pages.

### Optional browser checks

With a recent Playwright Python release supporting WebSocket routing and Google Chrome, run `python -B gateway/check_site.py`. It builds a temporary static export, walks all thirteen pages on disk and under a nested HTTP path, simulates the GitHub responses and checks invitation and policy ZIPs. Run `python -B gateway/check_impact.py` for additional label comparison cases.

Use these focused checks from the repository root. They use simulated GitHub reads.

- `python -B gateway/check_run.py` checks the guided README review and download.
- `python -B gateway/check_rule_scope.py` compares discovery and repair rules, including explicit opt-outs.
- `python -B gateway/check_picks.py` checks issue selection.

With the Python `playwright` package and Google Chrome installed, run `python -B gateway/check_work.py` from the repository root. This starts a temporary sample server on loopback, intercepts the clipboard and blocks off-site requests. It tests local budget combinations, the separate check for a picked issue, a local chat reply, stale and malformed replies, policy download and restoring only one confirmed rating. No model or account is required.

After installing the renderer, run `python -B gateway/check_explore.py` with Chrome and a Playwright version that includes clock controls. It uses a simulated GitHub service and a temporary local directory. It checks owner lookup, separate listing approval, a clickable README ZIP, recovery after a one-hour jump and project setup after a missing file. Neither browser check uses a GitHub account.

The `engine/registry` package checks listings and stores directory snapshots. `engine/agentkit` handles local choices and counters. `gateway` serves the studio, `site` contains the browser UI and `renderer` produces images.

Use fictional examples in changes. Include a test for missing evidence, expired data or a refused input when changing a trust boundary. Never commit a local database, environment file, approval list, user record, prompt or generated dependency directory.

Run `python -B gateway/check_reserve.py` to exercise both subscription windows, stale readings, reserves and issue selection in Chrome. The [portable build](docs/portable.md) has separate unit and browser checks.

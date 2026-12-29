# Working on OpenPool

Use Python 3.11 or later and install the card renderer as described in the [quick start](README.md#try-the-studio). The test suite uses synthetic data. No live GitHub credentials are needed.

```sh
python -B start.py --check
cd engine
python -B -m unittest discover -s tests
cd ../gateway
python -B -m unittest discover -s .
cd ..
python -I -B -S integrations/codex_meter/test_reading.py
```

The `engine/registry` package checks listings and stores directory snapshots. `engine/agentkit` handles local choices and counters. `gateway` serves the studio, `site` contains the browser UI and `renderer` produces images.

Use fictional examples in changes. Include a test for missing evidence, expired data or a refused input when changing a trust boundary. Never commit a local database, environment file, approval list, user record, prompt or generated dependency directory.

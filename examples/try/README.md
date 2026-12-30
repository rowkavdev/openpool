# Try OpenPool offline

[Download the source ZIP](https://github.com/rowkavdev/openpool/archive/refs/heads/main.zip), extract the entire folder and open `examples/try/index.html` in a modern browser. Keep the folder structure intact. No install, server, account or network connection is needed.

- Pick **Tools first**. The suggestion changes from `example/core#3` to `example/tools#2`.
- Move **Reserve** to 250. The 4,000-token estimate no longer fits, so the next project gets a turn.
- Choose **Biggest impact** for `example/core#6`. Select **Apply all** to count four fictional usage receipts. With 610 tokens left, no issue fits.
- **Reset**, then **Test an agent reply**. The host can suggest `example/core#3` immediately. After a 1,200-token receipt it needs a fresh offer, even though the estimate still fits. Compare that with `example/tools#2`, which no longer fits at all.

Choose **Set up a repository** at the bottom to open the [offline config editor](../../site/index.html). Its downloads are real. Try a disabled project, add a label and check that the project is still disabled. **Try the issue picker** returns to a fresh simulation.

This simulation replays precomputed decisions. The names of the tasks are fictional captions for the five bundled reviews. No agent runs, no issue is claimed and no approval is granted. The real host controls rechecks and execution.

## For maintainers

From the root of a trusted checkout with Python 3.11+ and SQLite, run

```sh
python -B examples/try/test_try.py
```

The tests compare the packaged table with a fresh generation, then check the scenarios against the real Planner. Each delayed reply starts with a separate offer before the next receipt enters the temporary ledger.

After a fixture or engine change, regenerate with `python -B examples/try/build.py`, review the fixture changes and rerun the tests. Keep the display captions and selectors aligned with the five reviews, two orders, five strategies plus agent mode, five reserve levels and five receipt stages. The table shares identical results across settings. The browser only looks up precomputed results.

Use the [full studio](../../docs/reference.md#try-the-studio) for editing reviews, live local decisions or your own data.

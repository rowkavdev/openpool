# Run a directory

Use `python -B start.py --help` for the full list. This is a single-user loopback server. Keep it on the machine where you run it. The default data directory is `~/.openpool`. Use `--data` to choose a trusted private directory outside the checkout. The default port is chosen at startup. `--open` asks your operating system to open the local page.

## Find projects

- With no flags, work with offline samples. The self-test `--check` uses temporary data and exits.
- With `--public`, paste a public GitHub link for a direct check. Search then works against the local directory. Recheck a project to see changes. A missing config does not enrol it.
- With `--public --discover`, the operator can enable opportunistic GitHub code searches. The process must have `OPENPOOL_SEARCH_AUTHORIZATION` set to a complete authorization header value for a credential suitable for public code search. Discovery is bounded. GitHub indexing, permissions, pagination, rate limits and traffic affect what it finds. Use the direct link when a project is missing.
- With `--public --refresh-known`, a successful card or detail read can queue a check for a listing at least 30 minutes old, while it is still valid. Snapshots expire after one hour. This does not run a periodic crawler. Recheck expired listings explicitly.
- `--public --service-reads` is an optional operator setting for a public-data OAuth app with `OPENPOOL_PUBLIC_APP_ID` and `OPENPOOL_PUBLIC_APP_SECRET`. The basic URL check needs neither. Avoid personal or private-repository credentials. Keep secrets out of project files, links, browser inputs and console history.

See [GitHub search limits](https://docs.github.com/en/rest/search/search) and the [API description](../api/openpool.v1.openapi.json). Identifiers, labels and counts can become outdated. Check the issue on GitHub before deciding to contribute.

## Interpret a card

`GET /v1/repos/{owner}/{repo}/candidates` returns a snapshot of candidate numbers. On incomplete coverage a count may be unknown. In particular `claimed: null` means the directory cannot establish hold coverage. It does not mean zero claims. Neither a count nor a card can guarantee that another contributor is not already working on a task.

The studio offers static images. Saved files cannot reflect later opt-outs. A link to a local server is unsuitable for a public README. Commit a downloaded image using a relative path and replace it when it changes.

## Credit a contribution

Apply `openpool:accepted` to a merged pull request in an opted-in project. For a contributor profile, the author also creates `.github/openpool.json` on the default branch of their public `login/login` profile repository.

```json
{"openpool":1,"profile":true}
```

Recheck the contributing project. A profile on its own does not prove a contribution. A check covers one page of up to 100 closed matches and at most 16 pull requests. Profile checks have a separate request budget. Partial evidence can leave counts unknown. Remove the label to withdraw credit or delete the profile file to withdraw profile consent. Recheck affected projects. Offline copies cannot be recalled.

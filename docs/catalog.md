# Publish a small project directory

The optional Find page lets visitors filter verified names without contacting a server. They can always paste a GitHub repository URL or owner/name. Choosing a project opens the separate checker with its name in the URL fragment. A visit does not start a check.

## Stage one page

Use Python 3.11 or newer from the project root. Choose **one** command. First [build a complete offline site](hosting.md) and create a separate staging folder called `export`. Keep the generated site intact until you have reviewed the staged directory. The parent export directory must already exist and the destination folder must be new. Each command writes only index.html, find.css and find.js.

```sh
python -B tools/catalog.py --empty --out export/find
python -B tools/catalog.py --public --repo example/core --repo example/tools --out export/find
python -B tools/catalog.py --public --discover --out export/find
```

The first option works offline. The second makes anonymous repository checks for up to five names. The last requests one page of public GitHub code search and needs the existing operator-only process setting described in [directory setup](directory.md). Use only authorization restricted to public search. The repository checks use a separate anonymous transport. Keep all authorization out of static files and command arguments. The website never performs discovery.

Review the staged folder before replacing just the generated site's `find/` directory with the three staged files. Keep the site’s home, check and setup pages alongside find, each with an explicit index.html. Retain the root licence with the exported site. To stop showing listings, replace the folder with an empty export. No scheduler is included.

## Limits

- A search result is a hint. Up to 25 hints from the first page compete for a budget of 40 anonymous reads. A full verification costs eight. The tool stops early when the reported allowance is low. A nonzero exit can leave a partial or empty staged page. Review the cause and avoid automatic retries.
- The public reader verifies the repository and default branch, commit, ordinary file and policy, then checks the head and identity again. Search hits must also match the repository and blob identifiers. Redirects, forks, archived or disabled projects, mirrors, missing files, disabled policies, advanced rules and ambiguous profile-shaped names are omitted. The page does not inspect issues or contributors.
- The export contains only names and one start time. Rebuild from scratch to pick up removals. Hidden or expired entries disappear from the interface, but previously distributed bytes can still contain names. Set a short cache lifetime and replace stale copies at the host. A visitor’s clock affects expiry. Treat every listing as a prompt to check again.
- This is a small sample. A project outside the first page or the remaining read budget may never appear. If you cannot keep the export fresh, offer direct checks instead.

Run the synthetic verifier tests with `python -B tests/test_catalog.py`. They require no network or account.

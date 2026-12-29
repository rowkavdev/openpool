# Build the site with a project list

Choose one command from a complete trusted checkout with Python 3.11 or newer.
The public modes import the registry checks and need Python with SQLite. They create no database.
Use a fresh destination under an existing directory you control.
Keep the build outside the web root and use one writer per destination.

```sh
python -I -B tools/build_site.py dist
python -I -B tools/build_site.py dist --public --repo example/core --repo example/tools
python -I -B tools/build_site.py dist --public --discover
```

- The default builds offline. Visitors can paste a repository name into Find.
- For known public projects, replace the examples with up to five distinct names. Each full check uses eight anonymous repository reads.
- Discovery asks for one page of public code search with the operator setting in [directory setup](directory.md). Use authorization restricted to public search. Keep credentials out of arguments, files and hosting. Verification uses a separate anonymous reader. At most 25 hints compete for 40 repository reads.

The builder uses the same [catalog checks](catalog.md) in both public modes. Only verified simple opt-ins appear. A completed run can have fewer names than requested or none. Find always offers a direct check. Names expire an hour after verification starts, subject to the visitor’s clock. A listing gives no permission to start work.

The builder stages the [whole site](hosting.md) and renames the directory into place. It leaves the source ZIP's editor and picker links unchanged and rewrites them only in the standalone export. Only `find/index.html` varies between offline and public builds.

Reaching the page or read budget can give a complete build with partial coverage. A failed search, interrupted verification, expired result or failed staging write stops the build before publication, even if some names passed. This differs from staging [one page](catalog.md) for manual review. Check the exit status before hosting. Avoid automatic retries. To clear listings, build offline into a new folder and replace the hosted site. Use short cache lifetimes. Old copies can retain names.

Open `find/index.html`, choose a result and verify that the checker fills the project address. A visitor must still ask for a current check.

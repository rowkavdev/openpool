# OpenPool in one HTML file

Use a trusted source checkout with Python 3.11 or newer. From its root, choose two unused paths under existing directories.

```sh
python -I -B tools/build_site.py dist
python -I -B tools/build_portable.py dist "../OpenPool.html"
```

The builder prints the size and SHA-256 on success. Double-click **OpenPool.html** in a current desktop browser with JavaScript enabled. Choose **Try a fix** to review two example edits and save the fictional patch. No installation, server, account or network connection is needed for this example. The MIT notice travels inside the file.

The first command produces the [standalone static site](hosting.md). The second packs that directory. Use the ordinary offline export for a portable copy. A directory built with an optional public catalog can retain project names after listings expire. Review the export before sharing it.

## Using the file

Navigation reopens the same file with a page name and keeps the destination fragment. For example, append `?page=run#example` to the file URL for the fictional repair, or `?page=codex#sample=14` for the budget example. Changing pages can clear unsaved work. Save any downloads you need first. Keep activity and usage records private.

- The [guided reader](contribute.md), listing checker and invitation badge verifier can make anonymous GitHub repository reads only after an explicit request. Some browsers block requests from local files. A failed check establishes nothing. Use a trusted HTTPS copy of the static site if needed.
- Following an external GitHub link opens its destination. Local invitations use GitHub links. The offline setup editor has no directory, server or studio session.
- If the export includes Local or History, open `?page=local` or `?page=history`. Both deny network connections. Local uses its own JavaScript and the shared repair and diff helpers. History may also use `history-data.js`. Each optional page must be complete.

## Build checks

```sh
python -I -B -S tools/test_build_portable.py
```

The tests build disposable exports, exercise both optional page layouts and check refusals. With Python Playwright and Google Chrome already installed, run `python -B tools/test_build_portable.py --browser` for the additional file-mode checks. Browser requests are intercepted locally.

Use a fresh, unmodified export. Keep the input and output locations under your control throughout the build. Put the destination outside the export. The builder refuses existing destinations, unexpected files, linked paths, incomplete pages, unsupported policies and unreviewed resource references. On POSIX the destination filesystem must support hard links. If the export changes, review the file list, script dependencies, policies and editor boundaries before updating the builder.

The packer trusts the code in the reviewed export. It checks file layout and references but cannot establish the origin or intent of JavaScript. Run it only on a site you trust. A document policy permits the exact generated bootstrap and reviewed script and style hashes. A second policy limits each selected page to its own hashes and network permissions before inserting content. Host the original static directory for web access. The portable bootstrap runs only in a top-level local file.

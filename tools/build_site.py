"""Build a fresh, public, static directory from a trusted OpenPool checkout."""

import argparse
import html
import json
import os
from pathlib import Path
import stat
import sys
from tempfile import TemporaryDirectory
from time import time


ROOT = Path(__file__).absolute().parents[1]
FIND_TTL = 3600  # Must match website/find/find.js.
# Review every addition. Only these files may appear below website/.
WEB = (
    "index.html", "home.css", "home.js", "openpool.svg",
    "check/index.html", "check/check.css", "check/check.js",
    "cards/index.html", "cards/cards.css", "cards/cards.js", "cards/invitation.js",
    "cards/invite/index.html", "cards/invite/badge.css", "cards/invite/badge.js",
    "cards/invite/light.svg", "cards/invite/dark.svg",
    "find/index.html", "find/find.css", "find/find.js",
    "codex/index.html", "codex/reset.js", "codex/reset.css", "codex/budget.js",
    "codex/choice.js", "codex/choice.css", "codex/receipt.js", "codex/receipt.css",
    "join/index.html", "join/join.css", "join/join.js", "join/form.js", "join/kit.js", "join/share.js",
    "run/index.html", "run/run.css", "run/run.js", "run/log.js", "run/read.js",
    "run/repair.js", "run/diff.js", "run/choose.js", "run/submit.js", "run/attempts.js",
    "local/index.html", "local/local.css", "local/local.js", "history/history-data.js", "history/history.css", "history/history.js",
    "history/index.html",
    "plan/index.html", "plan/plan.css", "plan/plan.js", "plan/decision.js",
)
TRY = ("index.html", "outcomes.js", "try.js", "try.css")
SETUP = ("index.html", "styles.css", "shell.css", "app.js", "shell.js")
CSP = ("default-src 'none'; script-src 'self'; style-src 'self'; "
       "img-src 'self' data:; connect-src 'none'; base-uri 'none'; form-action 'none'")


def plain(path, *, directory=False):
    info = path.lstat()
    correct = stat.S_ISDIR(info.st_mode) if directory else (
        stat.S_ISREG(info.st_mode) and info.st_nlink == 1)
    if not correct or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        raise ValueError(f"Expected an ordinary unlinked path: {path}")


def source(root, name):
    path = root
    for component in Path(name).parts[:-1]:
        path /= component
        plain(path, directory=True)
    path = root / name
    plain(path)
    return path.read_bytes()


def adapt(files, name, *edits):
    text = files[name].decode("utf-8")
    for old, new in edits:
        if text.count(old) != 1:
            raise ValueError(f"Source changed, review the static adaptation for {name}")
        text = text.replace(old, new)
    files[name] = text.encode("utf-8")


def collect(root):
    plain(root, directory=True)
    web = root / "website"
    allowed = {web / name for name in WEB}
    folders = {path.parent for path in allowed}
    for folder in sorted(folders):
        plain(folder, directory=True)
        if set(folder.iterdir()) - allowed - folders:
            raise ValueError(f"Unexpected public files in {folder}")
    files = {name: source(web, name) for name in WEB}
    page = files["find/index.html"]
    if page.count(b'<template id="catalog">null</template>') != 1 or page.count(b'id="catalog"') != 1:
        raise ValueError("Expected the empty Find template in the checkout")
    # In a source ZIP, the two tools live next to website/. In the standalone
    # export the exact same links must stay inside the published directory.
    for name in WEB:
        if not name.endswith((".html", ".js")):
            continue
        prefix = b"../" * name.count("/") or b"./"
        source_prefix = b"../" * (name.count("/") + 1)
        files[name] = (files[name]
                       .replace(source_prefix + b"site/index.html", prefix + b"setup/index.html")
                       .replace(source_prefix + b"examples/try/index.html", prefix + b"try/index.html"))
    files["LICENSE"] = source(root, "LICENSE")
    for name in TRY:
        files["try/" + name] = source(root, "examples/try/" + name)
    for name in SETUP:
        files["setup/" + name] = source(root, "site/" + name)

    # Keep the working picker and editor. Only adapt navigation and activate
    # the existing local-file branches unconditionally, including on HTTPS.
    adapt(files, "try/index.html",
          ('<a href="../../site/index.html">',
           '<a href="../index.html">OpenPool home</a>\n      <a href="../setup/index.html">'))
    adapt(files, "setup/index.html",
          ('<title>Explore · OpenPool</title>',
           f'<meta http-equiv="Content-Security-Policy" content="{CSP}">\n'
           '<title>Set up a repository · OpenPool</title>'),
          ('class="brand" href="/"', 'class="brand" href="../index.html"'),
          ('<nav aria-label="Studio">', '<nav aria-label="Studio" hidden>'),
          ('href="/" aria-current', 'href="../index.html" aria-current'),
          *((f'href="/work.html#{tab}"', 'href="../plan/index.html"')
            for tab in ("work", "usage", "limits")),
          ('Run the studio in public mode and paste the GitHub address.',
           '<a id="check-project" href="../check/index.html">Check the public file</a> after it reaches GitHub.'),
          ('Open the README in the extracted folder for studio setup.',
           '<a href="../index.html">Return to OpenPool</a>.'))
    adapt(files, "setup/shell.js",
          ('if (cards && location.protocol === "file:")', 'if (cards)'),
          ('brand.href = "#main";', 'brand.href = "../index.html";'),
          ('"OpenPool editor"', '"OpenPool home"'))
    adapt(files, "setup/app.js",
          ('const fileMode = location.protocol==="file:";', 'const fileMode = true;'),
          ('link.href="../examples/try/index.html";', 'link.href="../try/index.html";'))
    return files


def populate(files, repos, discover):
    # The offline build does not require the registry or its SQLite imports.
    try:
        if __package__:
            from . import catalog
        else:
            import catalog
    except ImportError:
        raise ValueError("Public builds require a complete checkout and Python with SQLite.") from None

    if catalog.LIMIT != 5 or catalog.TTL != FIND_TTL:
        raise ValueError("Review the Find page before changing catalog limits")
    if not all(type(name) is str and name.isascii() for name in repos):
        raise ValueError("Use ASCII owner/name project names")
    names = [name.lower() for name in repos]
    if len(names) > catalog.LIMIT or len(set(names)) != len(names) or not all(map(catalog.project, names)):
        raise ValueError("Supply up to five distinct project names in owner/name format")
    search = None
    if discover:
        search = catalog.CodeSearchREST(lambda: os.environ.get("OPENPOOL_SEARCH_AUTHORIZATION", ""))
    try:
        snapshot, reads, stopped = catalog.collect(
            catalog.PublicREST(allow_public_read=True), search=search, repos=names, clock=time)
    except catalog.Refusal:
        raise ValueError("Find verification failed. No site written.") from None
    if stopped or snapshot is None:
        raise ValueError("Find checks interrupted. No site written. Avoid automatic retries.")
    # Enforce the same inert payload as the standalone catalog exporter.
    if not isinstance(snapshot, list) or len(snapshot) != 2:
        raise ValueError("Unexpected Find data")
    started, projects = snapshot
    if not (type(started) is int and started > 0 and type(projects) is list
            and len(projects) <= catalog.LIMIT and all(map(catalog.project, projects))
            and projects == sorted(set(projects)) and (discover or set(projects) <= set(names))):
        raise ValueError("Unexpected Find data")
    payload = html.escape(json.dumps(snapshot, separators=(",", ":")))
    adapt(files, "find/index.html", (catalog.MARKER, catalog.MARKER.replace("null", payload)))
    print(f"Find verified {len(projects)} of {len(names)} supplied projects." if names else
          f"Find verified {len(projects)} projects from the first search page.")
    print(f"Repository reads: {reads}. Coverage is partial.")
    return started


def unused(out):
    if os.path.lexists(out):
        raise FileExistsError("Choose a new destination")


def build(out, root=ROOT, *, public=False, repos=(), discover=False):
    if (type(discover) is not bool or not isinstance(repos, (tuple, list))
            or (repos and discover) or public is not bool(repos or discover)):
        raise ValueError("Use --public with either --repo or --discover, or omit all three")
    root = Path(root).absolute()
    out = Path(out).absolute()
    for parent in reversed(out.parents):
        plain(parent, directory=True)
    for base in ("website", "site", "examples/try"):
        if out.parent.resolve().is_relative_to((root / base).absolute()):
            raise ValueError("Choose a destination outside the source trees")
    unused(out)
    files = collect(root)
    started = populate(files, repos, discover) if public else None
    # Stage on the same filesystem. An interrupted export must not look deployable.
    with TemporaryDirectory(dir=out.parent) as temporary:
        stage = Path(temporary) / "site"
        stage.mkdir()
        for name, data in sorted(files.items()):
            target = stage / name
            target.parent.mkdir(exist_ok=True)
            with target.open("xb") as stream:
                stream.write(data)
        unused(out)
        if started is not None and not started <= time() < started + FIND_TTL:
            raise ValueError("Find snapshot expired or clock changed. No site written.")
        stage.rename(out)
    return len(files)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("destination", type=Path, help="new directory under an existing parent")
    parser.add_argument("--public", action="store_true", help="Allow anonymous repository checks for Find")
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--repo", action="append", default=[], metavar="OWNER/NAME", help="Repeat up to five times")
    source.add_argument("--discover", action="store_true", help="Use operator-authorized public code search")
    args = parser.parse_args(argv)
    try:
        count = build(args.destination, public=args.public, repos=args.repo, discover=args.discover)
    except (OSError, ValueError) as exc:
        parser.exit(1, f"Static build stopped: {exc}\n")
    print(f"Wrote {count} public files to {args.destination}")


if __name__ == "__main__":
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(ROOT / "tools"))  # Also support python -I tools/build_site.py.
    main()

"""Build a fresh, public, static directory from a trusted OpenPool checkout."""

import argparse
from pathlib import Path
import stat


ROOT = Path(__file__).absolute().parents[1]
# Review every addition. Only these files may appear below website/.
WEB = (
    "index.html", "home.css", "home.js",
    "check/index.html", "check/check.css", "check/check.js",
    "cards/index.html", "cards/cards.css", "cards/cards.js", "cards/invitation.js",
    "find/index.html", "find/find.css", "find/find.js",
    "plan/index.html", "plan/plan.css", "plan/plan.js",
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
    # In a source ZIP, the two tools live next to website/. In the standalone
    # export the exact same links must stay inside the published directory.
    for name in WEB:
        prefix = b"../" if "/" in name else b"./"
        source_prefix = b"../../" if "/" in name else b"../"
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


def build(out, root=ROOT):
    root = Path(root).absolute()
    out = Path(out).absolute()
    for parent in reversed(out.parents):
        plain(parent, directory=True)
    for base in ("website", "site", "examples/try"):
        if out.parent.resolve().is_relative_to((root / base).absolute()):
            raise ValueError("Choose a destination outside the source trees")
    files = collect(root)
    # Never clean, replace, or merge with an existing directory.
    out.mkdir()
    for name, data in sorted(files.items()):
        target = out / name
        target.parent.mkdir(exist_ok=True)
        with target.open("xb") as stream:
            stream.write(data)
    return len(files)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path, help="new directory under an existing parent")
    args = parser.parse_args()
    try:
        count = build(args.destination)
    except (OSError, ValueError) as exc:
        parser.exit(1, f"Static build stopped: {exc}\n")
    print(f"Wrote {count} public files to {args.destination}")

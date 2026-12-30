"""Pack a trusted tools/build_site.py export into one local HTML file (Python 3.11+)."""
import argparse
import base64
import hashlib
import html
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import posixpath
import re
import stat
import tempfile

# Each page may load just its reviewed assets, in the order given by the HTML.
PAGES = {
    "home": "home.css home.js",
    "run": "run.css read.js repair.js diff.js log.js choose.js attempts.js submit.js run.js",
    "join": "join.css form.js kit.js share.js join.js",
    "setup": "styles.css shell.css app.js",
    "codex": "reset.css choice.css receipt.css budget.js choice.js receipt.js reset.js",
    "check": "check.css check.js",
    "find": "find.css find.js",
    "cards": "cards.css invitation.js cards.js",
    "cards/invite": "../../check/check.css badge.css ../invitation.js ../../check/check.js badge.js",
    "plan": "plan.css decision.js plan.js",
    "try": "try.css outcomes.js try.js",
}
OPTIONAL = {
    "local": "local.css ../run/repair.js ../run/diff.js local.js",
    "history": "history.css history.js",
}
# The editor is extracted from setup/app.js. The studio shell and the two
# hosted badge images belong in the static tree but don't run in this file.
STATIC = {"LICENSE", "openpool.svg", "setup/shell.js",
          "cards/invite/light.svg", "cards/invite/dark.svg"}
READERS = frozenset({"run", "check", "cards/invite"})
CONNECT = "https://api.github.com/repos/"
MAX_ASSET = 512 * 1024


def check(ok, message):
    if not ok:
        raise ValueError(message)


def plain(path, folder):
    info = path.lstat()
    kind = stat.S_ISDIR(info.st_mode) if folder else stat.S_ISREG(info.st_mode) and info.st_nlink == 1
    check(kind and not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT,
          "Expected ordinary unlinked paths")


def inventory(root):
    """Reject partial pages, links, nested build output and stray files before reading."""
    for directory in reversed(root.parents):
        plain(directory, True)
    plain(root, True)
    selected = PAGES.copy()
    children = {p.name for p in root.iterdir()}
    for key, files in OPTIONAL.items():
        if key in children:
            plain(root / key, True)
            if key == "history" and "history-data.js" in {p.name for p in (root / key).iterdir()}:
                files = "history.css history-data.js history.js"
            selected[key] = files
    expected = STATIC.copy()
    for key, files in selected.items():
        directory = "" if key == "home" else key
        for name in ["index.html", *files.split()]:
            expected.add(posixpath.normpath(posixpath.join(directory, name)))
    # Use case-sensitive string comparisons even on Windows. Never descend
    # into an unknown directory or follow a junction to inspect its contents.
    folders = {""} | {posixpath.dirname(f) for f in expected}
    for name in sorted(folders):
        folder = root / name
        plain(folder, True)
        wanted = {posixpath.basename(f) for f in expected | folders if f and posixpath.dirname(f) == name}
        check({p.name for p in folder.iterdir()} == wanted,
              "Missing or unexpected export entries in " + (name or "the root") +
              ". Use a fresh build_site.py directory.")
    for name in sorted(expected):
        plain(root / name, False)
    return selected


def read(root, name):
    path = root / name
    for directory in reversed(path.parents):
        plain(directory, True)
    plain(path, False)
    with path.open("rb") as stream:
        data = stream.read(MAX_ASSET + 1)
    check(data and len(data) <= MAX_ASSET and b"\0" not in data, "Empty, invalid or oversized asset: " + name)
    try:
        text = data.decode("utf-8").replace("\r\n", "\n").replace("\r", "\n")
    except UnicodeDecodeError:
        raise ValueError("Expected UTF-8 in " + name) from None
    check(text.strip(), "Empty asset: " + name)
    return text


def between(source, start, end):
    check(source.count(start) == 1, "Review editor section " + start)
    tail = source[source.index(start):]
    check(end in tail, "Review end of editor section " + start)
    return tail[:tail.index(end)]


def editor_page(raw):
    """Keep actual editor markup and navigation. No explorer, studio or preview dialogs."""
    prefix = between(raw, "<!doctype html>", '<nav aria-label="Studio"')
    check(prefix.count('<script defer src="shell.js"></script>') == 1, "Review Setup scripts")
    prefix = prefix.replace('<script defer src="shell.js"></script>', '')
    main = between(raw, '<section class="welcome wrap"', '<section id="explore"')
    editor = between(raw, '<section id="add"', '</main>')
    return (prefix + '<span id="mode">Offline editor</span></div></header>\n' + main +
            editor + '</main><div id="toast" hidden role="status"></div></body></html>')


def editor_code(raw):
    """Reuse the config parser, roles, label-impact preview, file import and ZIP writer."""
    check(raw.count("const fileMode = true;") == 1, "Expected the public offline export")
    parts = [
        ('"use strict";', "  const fields ="),
        ('  const checked = id', "  const same ="),
        ('  const login = s', '  function metric('),
        ('  function parse(input=query)', '  function discovery('),
        ('  function glyph(', '  const fmt ='),
        ('  function hideToast()', '  // A public snapshot'),
        ('  function saveFile(', '  function download('),
        ('  async function copy(', '  function pasteLink('),
        ('  function setupHint()', '  if (!fileMode) $("new-project")'),
        ('  const dialog=$("config-dialog")', '  $("profile-help").onclick'),
        ('  setup();\n\n  function crc32', '  // The selected card,'),
    ]
    code = "\n".join(between(raw, left, right) for left, right in parts)
    check(code.count('for (const id of ["explore","studio","jump"]) show(id,false);') == 1,
          "Review offline editor initialization")
    code = code.replace('const fileMode = true;', '''const fileMode = true;
  const query = {value:""}, mode = "offline", codeVersion = 0;
  let toastTimer;
  document.body.classList.add("offline");''')
    code = code.replace('for (const id of ["explore","studio","jump"]) show(id,false);',
                        'show("jump",false);')
    check(not re.search(r'fetch\s*\(|/studio/|/v1/|XMLHttpRequest', code), "Review editor boundaries")
    return code + "\n})();\n"


def digest(text):
    raw = hashlib.sha256(text.encode()).digest()
    return "'sha256-" + base64.b64encode(raw).decode() + "'"


def policy(scripts, styles, network):
    # The outer policy and a second, narrower policy both apply. No origin,
    # file sibling or general inline/eval allowance can supply scripts or CSS.
    return ("default-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'; "
            "worker-src 'none'; frame-src 'none'; child-src 'none'; media-src 'none'; "
            "manifest-src 'none'; font-src 'none'; img-src data:; script-src-attr 'none'; "
            "style-src-attr 'none'; script-src " + " ".join(map(digest, scripts)) +
            "; style-src " + " ".join(map(digest, styles)) +
            "; connect-src " + (CONNECT if network else "'none'"))


def source_policy(content, key):
    directives = {}
    for item in content.split(";"):
        if not item.strip():
            continue
        name, *values = item.split()
        check(name not in directives and values, "Duplicate or empty policy directive in " + key)
        directives[name] = " ".join(values)
    expected = {"default-src": "'none'", "base-uri": "'none'", "form-action": "'none'",
                "script-src": "'self'", "style-src": "'self'",
                "connect-src": "https://api.github.com" if key in READERS else "'none'"}
    if key == "history" and ("trusted-types" in directives or "require-trusted-types-for" in directives):
        expected.update({"trusted-types": "'none'", "require-trusted-types-for": "'script'"})
    images = directives.pop("img-src", "'none'")
    check(images in {"'self'", "'none'", "'self' data:", "data:"}, "Review image policy in " + key)
    for optional in ("object-src", "frame-src", "worker-src", "font-src", "media-src",
                     "manifest-src", "child-src", "script-src-attr", "style-src-attr"):
        check(directives.pop(optional, "'none'") == "'none'", "Review policy in " + key)
    check(directives == expected, "Review changed source policy: " + key)


class Inspect(HTMLParser):
    """Check the structure of a trusted export. Asset authors still control the code."""
    def __init__(self, key, directory, routes, allowed):
        super().__init__()
        self.key = key
        self.directory = directory
        self.allowed = {self.resolve(name) for name in allowed.split()}
        self.routes = routes
        self.js, self.css, self.icons = [], [], []
        self.body = False
        self.saw_policy = False
        self.in_script = False

    def resolve(self, name):
        check(name and re.fullmatch(r"(?:\./)?(?:\.\./)*(?:[a-z0-9-]+/)*[a-z0-9.-]+", name),
              "Expected a relative export path in " + self.key)
        return posixpath.normpath(posixpath.join(self.directory, name))

    def handle_data(self, data):
        check(not self.in_script or not data.strip(), "Unexpected inline code in " + self.key)

    def unknown_decl(self, data):
        raise ValueError("Unexpected declaration in " + self.key)

    def handle_endtag(self, tag):
        if tag == "script":
            self.in_script = False

    def handle_startendtag(self, tag, pairs):
        check(tag != "script", "Expected a closing script tag in " + self.key)
        super().handle_startendtag(tag, pairs)

    def handle_starttag(self, tag, pairs):
        a = {k: value or "" for k, value in pairs}
        check(len(a) == len(pairs) and not any(k.startswith("on") or k in
              {"style", "srcset", "ping", "srcdoc", "formaction", "action", "xlink:href",
               "background", "poster", "attributionsrc", "download", "manifest"} for k in a),
              "Unsupported attribute in " + self.key)
        check(tag not in {"base", "iframe", "object", "embed", "style", "video", "audio", "source",
                          "frame", "portal", "track", "animate", "set", "image", "foreignobject"},
              "Unsupported tag in " + self.key)
        if tag == "body":
            check(not self.body, "Duplicate body in " + self.key)
            self.body = True
        if tag == "meta" and "http-equiv" in a:
            header = a["http-equiv"].lower()
            check(not self.body and (header == "content-security-policy" or
                  (header == "x-dns-prefetch-control" and a.get("content") == "off")),
                  "Unexpected HTTP equivalent in " + self.key)
            if header == "content-security-policy":
                check(not self.saw_policy, "Duplicate policy in " + self.key)
                source_policy(a.get("content", ""), self.key)
                self.saw_policy = True
        if tag == "script":
            check(not self.body and set(a) == {"defer", "src"}, "Expected deferred classic scripts")
            self.in_script = True
            self.asset(self.js, a["src"], ".js")
        elif tag == "link" and a.get("rel") == "stylesheet":
            check(not self.body and set(a) == {"rel", "href"}, "Unsupported stylesheet")
            self.asset(self.css, a["href"], ".css")
        elif tag == "img" or tag == "link" and a.get("rel") == "icon":
            src = a.get("src") if tag == "img" else a.get("href")
            check(src and self.resolve(src) == "openpool.svg", "Unreviewed image")
            if tag == "img":
                self.icons.append(src)
        elif tag == "link" or "src" in a:
            raise ValueError("Unexpected resource in " + self.key)
        elif tag == "a" and "href" in a:
            check(a["href"] and not re.search(r"[\s\\\x00-\x1f\x7f]", a["href"]),
                  "Invalid link in " + self.key)
            path = a["href"].split("#")[0]
            check(not path or path.startswith("https://github.com/") or
                  self.resolve(path) in self.routes and
                  path.removeprefix("./") == posixpath.relpath("/" + self.resolve(path), "/" + self.directory),
                  "Review navigation in " + self.key)
        elif "href" in a:
            check(tag == "use" and a["href"].startswith("#"), "Non-local image reference")

    def asset(self, items, src, suffix):
        key = self.resolve(src)
        check(key in self.allowed and key.endswith(suffix) and key not in items,
              "Unapproved resource in " + self.key + " (" + suffix + "). Review the page allowlist.")
        items.append(key)


# Every normal link is a real same-file navigation. Query selects only a known page.
# Its fragment remains available to the unchanged application. Never run URL text.
BOOT = r"""
"use strict";
(() => {
  if (location.protocol !== "file:" || window !== top) return;
  const {pages, assets, icon} = BUNDLE;
  const match = /^\?page=([a-z/]+)$/.exec(location.search);
  const shortcut = !location.search && ["#example","#shortlist"].includes(location.hash);
  const key = shortcut ? "run" : match && Object.hasOwn(pages,match[1]) ? match[1] : "home";
  const page = pages[key];
  // Create only the static values compiled into this page. The history
  // policy below forbids creation of any further policies before user input.
  const types = key === "history" && window.trustedTypes ? trustedTypes.createPolicy("pack", {
    createHTML(value) {
      if (value === page.body) return value;
      throw new TypeError("Unexpected page");
    },
    createScript(value) {
      if (page.js.some(file => assets[file] === value)) return value;
      throw new TypeError("Unexpected script");
    }
  }) : null;
  const meta = document.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = page.policy;
  document.head.append(meta);
  document.title = page.title;
  const mark = document.createElement("link");
  mark.rel = "icon";
  mark.href = icon;
  document.head.append(mark);
  for (const file of page.css) {
    const style = document.createElement("style");
    style.textContent = assets[file];
    document.head.append(style);
  }
  const template = document.createElement("template");
  template.innerHTML = types ? types.createHTML(page.body) : page.body;
  document.body.replaceChildren(template.content);
  for (const field of document.querySelectorAll('input[type="file"]')) field.autocomplete = "off";
  const mapLink = link => {
    const raw = link.getAttribute("href");
    if (raw === null) return;
    if (!raw || /[\s\\\x00-\x1f\x7f]/.test(raw)) {
      link.removeAttribute("href");
      return;
    }
    if (link.hasAttribute("download")) {
      if (!raw.startsWith("blob:")) link.removeAttribute("href");
      return;
    }
    const mapped = /^\?page=([a-z/]+)(?:#.*)?$/.exec(raw);
    if (raw.startsWith("#") || (mapped && Object.hasOwn(pages,mapped[1]))) return;
    if (raw.startsWith("https://github.com/") ||
        (key === "setup" && link.id === "impact-link" &&
         /^https:\/\/api\.github\.com\/repos\/[a-z0-9-]+\/[a-z0-9_.-]+\/issues\?state=open&per_page=100$/i.test(raw))) {
      link.rel = "noopener noreferrer";
      link.target = "_blank";
      return;
    }
    const [file,...parts] = raw.split("#");
    const name = file.replace(/^\.\//,"");
    if (!Object.hasOwn(page.links,name)) {
      link.removeAttribute("href");
      return;
    }
    link.setAttribute("href","?page=" + page.links[name] + (parts.length ? "#" + parts.join("#") : ""));
  };
  const scan = node => {
    if (node.nodeType !== 1) return;
    if (node.matches("a[href]")) mapLink(node);
    node.querySelectorAll("a[href]").forEach(mapLink);
  };
  scan(document.body);
  // Find rebuilds a result and clicks it in the same keydown handler.
  // Resolve that new link before activation, even before the observer runs.
  for (const event of ["click", "auxclick"]) {
    document.addEventListener(event, e => {
      const link = e.target.closest?.("a[href]");
      if (!link) return;
      mapLink(link);
      if (!link.hasAttribute("href")) e.preventDefault();
    }, true);
  }
  new MutationObserver(records => {
    for (const r of records) {
      if (r.type === "attributes" && r.target.matches("a")) mapLink(r.target);
      else r.addedNodes.forEach(scan);
    }
  }).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:["href"]});
  if (page.reader) {
    const note = document.createElement("p");
    note.className = "portable-note";
    note.textContent = "Public checks need internet. If this browser blocks local files, use a trusted HTTPS copy. A failed check confirms nothing.";
    const form = document.querySelector("form");
    if (key === "run" && document.getElementById("shortlist")) {
      document.getElementById("shortlist").after(note);
    } else form?.after(note);
    if (key === "run") document.getElementById("help")?.append(note.cloneNode(true));
  }
  for (const file of page.js) {
    const el = document.createElement("script");
    el.textContent = types ? types.createScript(assets[file]) : assets[file];
    document.body.append(el);
  }
  // The fragment also names the input section. Keep the offline pick in view
  // after native anchor positioning, even with a tall form on a phone.
  if (key === "run" && location.hash === "#shortlist") {
    window.addEventListener("pageshow", event => {
      if (event.persisted) return;
      const pick = document.getElementById("chosen");
      if (!pick || !pick.getClientRects().length) return;
      pick.focus({preventScroll:true});
      pick.scrollIntoView({block:"start"});
    }, {once:true});
  } else if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
})();
"""
NOTE = ".portable-note{font:0.9rem/1.45 Arial,sans-serif;color:#505969;max-width:56ch;margin:.75rem 0}"


def render(root):
    root = Path(os.path.abspath(root))
    selected = inventory(root)
    icon = "data:image/svg+xml;base64," + base64.b64encode(read(root, "openpool.svg").encode()).decode()
    pages, assets = {}, {}
    routes = {("" if k == "home" else k + "/") + "index.html": k for k in selected}
    for key in selected:
        directory = "" if key == "home" else key
        raw = read(root, posixpath.join(directory, "index.html"))
        if key == "setup":
            raw = editor_page(raw)
        page = Inspect(key, directory, routes, selected[key])
        try:
            page.feed(raw)
            page.close()
        except AssertionError:
            # HTMLParser reports malformed marked sections as assertions.
            raise ValueError("Malformed HTML declaration in " + key) from None
        check(page.body and not page.in_script and page.saw_policy and page.css and page.js,
              "Missing policy, body or assets: " + key)
        check(set(page.css + page.js) == page.allowed, "Review changed asset list: " + key)
        if key in OPTIONAL:
            check(page.js[-1] == key + "/" + key + ".js", "Load helper scripts first in " + key)
        titles = re.findall(r"<title>([^<]+)</title>", raw.split("<body>")[0])
        bodies = re.findall(r"<body>(.*?)</body>", raw, re.S)
        check(len(titles) == len(bodies) == 1, "Unexpected HTML: " + key)
        body = bodies[0]
        for name in set(page.icons):
            check('src="' + name + '"' in body, "Unexpected logo path")
            body = body.replace('src="' + name + '"', 'src="' + icon + '"')
        for name in page.css + page.js:
            if name not in assets:
                assets[name] = read(root, name)
                if name.endswith(".css"):
                    check(not re.search(r"@import\b|url\s*\(", assets[name], re.I),
                          "Review external CSS references: " + name)
                if name == "setup/app.js":
                    assets[name] = editor_code(assets[name])
        if key in READERS:
            assets["note.css"] = NOTE
            page.css.append("note.css")
        local = policy([assets[n] for n in page.js], [assets[n] for n in page.css], key in READERS)
        links = {posixpath.relpath("/" + n, "/" + directory): dest for n, dest in routes.items()}
        if key == "history":
            local = "require-trusted-types-for 'script'; trusted-types 'none'; " + local
        pages[key] = dict(title=html.unescape(titles[0]), body=body, js=page.js, css=page.css,
                          policy=local, links=links, reader=key in READERS)
    payload = json.dumps(dict(pages=pages, assets=assets, icon=icon), separators=(",", ":"), sort_keys=True)
    boot = BOOT.replace("BUNDLE", payload.replace("<", r"\u003c"))
    scripts = [boot] + [s for n, s in assets.items() if n.endswith(".js")]
    styles = [s for n, s in assets.items() if n.endswith(".css")]
    license_text = html.escape(read(root, "LICENSE"))
    check(license_text.startswith("MIT License") and "Permission is hereby granted" in license_text
          and license_text.rstrip().endswith("SOFTWARE."), "Expected the OpenPool MIT notice")
    return f"""<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="{policy(scripts, styles, True)}">
<meta name="referrer" content="no-referrer">
<meta http-equiv="x-dns-prefetch-control" content="off">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>OpenPool</title>
</head><body>
<p>Open the saved OpenPool HTML directly in a browser with JavaScript enabled.</p>
<template id="license">{license_text}</template>
<script>{boot}</script></body></html>
""".encode("utf-8")


def build(public, destination):
    """Publish complete bytes without replacing an existing file or link."""
    root = Path(os.path.abspath(public))
    out = Path(os.path.abspath(destination))
    check(out.suffix.lower() == ".html" and not out.is_relative_to(root),
          "Use a new .html outside the public directory")
    for parent in reversed(out.parents):
        plain(parent, True)
    check(not os.path.lexists(out), "Choose a new destination")
    data = render(root)
    with tempfile.TemporaryDirectory(dir=out.parent) as staging:
        temporary = Path(staging) / "portable.html"
        with temporary.open("xb") as stream:
            check(stream.write(data) == len(data), "Incomplete HTML write")
        # Windows rename refuses any existing destination. On POSIX publish
        # by hard link so even a concurrent writer cannot be overwritten.
        if os.name == "nt":
            temporary.rename(out)
        else:
            os.link(temporary, out)
    return len(data), hashlib.sha256(data).hexdigest()


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    p.add_argument("public", type=Path, help="fresh, reviewed build_site.py output")
    p.add_argument("destination", type=Path, help="new .html path outside that directory")
    args = p.parse_args(argv)
    try:
        size, checksum = build(args.public, args.destination)
    except ValueError as exc:
        p.exit(1, f"Portable build stopped. {exc}\n")
    except FileExistsError:
        p.exit(1, "Portable build stopped. Choose a new destination.\n")
    except FileNotFoundError:
        p.exit(1, "Portable build stopped. Check that the export and destination parent exist.\n")
    except OSError:
        p.exit(1, "Portable build stopped. Check paths, permissions, disk space and filesystem support.\n")
    print(f"Wrote {size} bytes. SHA-256 {checksum}")


if __name__ == "__main__":
    main()

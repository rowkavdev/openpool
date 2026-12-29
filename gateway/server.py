"""Loopback OpenPool server. Offline by default. Python 3.11+, no third-party Python modules."""
import io
import hashlib
import zipfile
import json
import os
import re
import socket
import socketserver
import stat
import struct
import subprocess
import sys
import threading
import time
import zlib
from collections import OrderedDict, deque
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qsl
from xml.etree import ElementTree

HOST = "127.0.0.1"
ASSETS = {"/index.html": "text/html", "/styles.css": "text/css", "/app.js": "text/javascript",
          "/shell.css": "text/css", "/shell.js": "text/javascript",
          "/work.html": "text/html", "/work.css": "text/css", "/work.js": "text/javascript",
          "/choice.js": "text/javascript",
          "/work-sample.json": "application/json"}
CODEX_ASSETS = {
    "/openpool.svg": "image/svg+xml",
    "/codex/index.html": "text/html",
    "/codex/budget.js": "text/javascript",
    "/codex/choice.js": "text/javascript",
    "/codex/receipt.js": "text/javascript",
    "/codex/reset.js": "text/javascript",
    "/codex/choice.css": "text/css",
    "/codex/receipt.css": "text/css",
    "/codex/reset.css": "text/css",
}
PREVIEW = "/studio/preview"
FIND = "/studio/find"
POST_ONLY = ("/v1/check", PREVIEW, FIND)
SIZES = {"badge": (256, 40), "compact": (420, 156), "wide": (720, 168), "poster": (640, 360)}
THEMES = {"light", "dark", "midnight", "mono"}
OWNER = r"[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?"
REPO = OWNER + r"/[a-z0-9_.-]{1,100}"
COUNTS = {"available", "claimed", "merged", "contributors", "projects"}
ERRORS = {"invalid_url", "not_found", "no_config", "invalid_config", "disabled",
          "not_eligible", "rate_limited", "unavailable"}
MODES = {"fixture", "limited", "unconfigured"}
IMAGE_LIMIT = 1024 * 1024
BODY_LIMIT = 512
SECURITY = [
    ("Cache-Control", "private, no-store"),
    ("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; "
     "img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"),
    ("X-Content-Type-Options", "nosniff"), ("Referrer-Policy", "no-referrer"),
    ("Cross-Origin-Resource-Policy", "same-origin"), ("X-Frame-Options", "DENY"),
]
JSON = "application/json; charset=utf-8"


class Reject(Exception):
    def __init__(self, status, code="invalid_url"):
        self.status, self.code = status, code


def guard(ok, status=400, code="invalid_url"):
    if not ok:
        raise Reject(status, code)


def encode(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def decode(data):
    def unique(pairs):
        obj = dict(pairs)
        if len(obj) != len(pairs):
            raise ValueError
        return obj
    return json.loads(data.decode("utf-8"), object_pairs_hook=unique)


def valid(kind, slug):
    if type(slug) is not str or not slug.isascii():
        return False
    slug = slug.lower()
    if kind == "contributor":
        return bool(re.fullmatch(OWNER, slug))
    return (kind == "repo" and bool(re.fullmatch(REPO, slug))
            and slug.split("/")[1] not in {".", ".."} and not slug.endswith(".git"))


def metric(data, expected=None):
    # Fail closed, including bool-as-int, unrenderable JS numbers and private extensions.
    if type(data) is not dict or data.keys() != COUNTS | {"schema", "kind", "slug", "asOf"}:
        raise ValueError
    kind, slug = data["kind"], data["slug"]
    if not valid(kind, slug) or type(data["schema"]) is not int or data["schema"] != 1:
        raise ValueError
    if expected and (kind, slug.lower()) != expected:
        raise ValueError
    stamp = data["asOf"]
    if datetime.strptime(stamp, "%Y-%m-%dT%H:%M:%SZ").isoformat() + "Z" != stamp:
        raise ValueError
    unused = {"projects"} if kind == "repo" else {"available", "claimed", "contributors"}
    for key in COUNTS:
        v = data[key]
        if v is not None and (key in unused or type(v) is not int or not 0 <= v < 2**53):
            raise ValueError
    n, m = data["contributors" if kind == "repo" else "projects"], data["merged"]
    if n is not None and m is not None and (n > m or (not n and m)):
        raise ValueError


def arguments(raw, allowed):
    try:
        pairs = parse_qsl(raw, keep_blank_values=True, strict_parsing=True,
                          max_num_fields=len(allowed), errors="strict")
    except ValueError:
        raise Reject(400) from None
    parsed = dict(pairs)
    guard(len(parsed) == len(pairs) and parsed.keys() <= allowed)
    return parsed


def request_body(env, origin):
    guard(env.get("HTTP_HOST") == origin[7:] and env.get("REMOTE_ADDR") == HOST, 403)
    guard(env.get("HTTP_SEC_FETCH_SITE", "none") in {"same-origin", "none"}, 403)
    guard(env.get("HTTP_ORIGIN", origin) == origin, 403)
    guard("HTTP_TRANSFER_ENCODING" not in env and "HTTP_CONTENT_ENCODING" not in env)
    length = env.get("CONTENT_LENGTH") or "0"
    guard(re.fullmatch(r"[0-9]{1,9}", length))
    length = int(length)
    guard(length <= (16384 if env.get("PATH_INFO") == PREVIEW else BODY_LIMIT), 413)
    if env["REQUEST_METHOD"] != "POST":
        guard(not length)
        return b"", None
    guard(env.get("HTTP_ORIGIN") == origin, 403)
    guard(re.fullmatch(r'application/json(?:\s*;\s*charset=(?:utf-8|"utf-8"))?',
                       env.get("CONTENT_TYPE", ""), re.I), 415)
    guard(length > 0)
    raw = env["wsgi.input"].read(length)
    env["openpool.body_read"] = True
    guard(len(raw) == length)
    if env.get("PATH_INFO") == PREVIEW:
        return raw, None
    try:
        obj = decode(raw)
    except (ValueError, RecursionError):
        raise Reject(400) from None
    if env.get("PATH_INFO") == FIND:
        guard(env.get("HTTP_SEC_FETCH_SITE") == "same-origin", 403)
        guard(type(obj) is dict and obj.keys() == {"kind", "owner"} and obj["kind"] in ("user", "org"))
        guard(valid("contributor", obj["owner"]) and "--" not in obj["owner"])
        return raw, (obj["kind"], obj["owner"].lower())
    guard(type(obj) is dict and obj.keys() == {"url"} and type(obj["url"]) is str)
    url = obj["url"]
    guard(url.isascii() and len(url) <= 170)
    match = re.fullmatch(r"https://github\.com/(" + REPO + r")/?", url.lower())
    guard(match and valid("repo", match[1]))
    return raw, ("repo", match[1])


def registry_call(app, method, path, query, body, expected):
    """Only pass the contracted WSGI request. Never forward cookies, credentials or headers."""
    status, payload = [], bytearray()

    def append(chunk):
        if type(chunk) is not bytes or len(chunk) + len(payload) > 65536:
            raise ValueError
        payload.extend(chunk)

    def start(line, headers, exc_info=None):
        if status or not re.fullmatch(r"[0-9]{3} [ -~]+", line):
            raise ValueError
        status.append(int(line[:3]))
        return append

    env = {"REQUEST_METHOD": method, "SCRIPT_NAME": "", "PATH_INFO": path,
           "QUERY_STRING": query, "CONTENT_TYPE": "application/json" if body else "",
           "CONTENT_LENGTH": str(len(body)), "SERVER_NAME": HOST, "SERVER_PORT": "0",
           "SERVER_PROTOCOL": "HTTP/1.1", "REMOTE_ADDR": HOST, "wsgi.version": (1, 0),
           "wsgi.input": io.BytesIO(body), "wsgi.errors": Quiet(), "wsgi.url_scheme": "http",
           "wsgi.multithread": True, "wsgi.multiprocess": False, "wsgi.run_once": False}
    response = app(env, start)
    try:
        for i, chunk in enumerate(response):
            if i > 1024:
                raise ValueError
            append(chunk)
    finally:
        if hasattr(response, "close"):
            response.close()
    code, data = status[0], decode(payload)
    if code in (400, 404, 409, 422, 429, 503) and data.get("error") in ERRORS:
        raise Reject(code, data["error"])
    if code != 200 and not (method == "POST" and code == 201):
        raise ValueError
    if path == "/v1/search":
        if (data.keys() != {"items", "more", "discovery"} or type(data["more"]) is not bool
                or data["discovery"] not in MODES or type(data["items"]) is not list
                or len(data["items"]) > 100):
            raise ValueError
        for item in data["items"]:
            metric(item)
    elif re.fullmatch(r"/v1/repos/[^/]+/[^/]+/candidates", path):
        numbers, held, ttl = data["issues"], data["claimed"], data["validFor"]
        if (set(data) != {"schema", "slug", "asOf", "claimed", "discovery", "validFor", "issues"}
                or type(data["schema"]) is not int or data["schema"] != 1
                or ("repo", data["slug"]) != expected or data["discovery"] not in MODES
                or data["discovery"] != app.directory.mode
                or type(ttl) is not int or not 0 < ttl <= 3600
                or held is not None and (type(held) is not int or not 0 <= held < 2**53 or ttl > 120)
                or datetime.strptime(data["asOf"], "%Y-%m-%dT%H:%M:%SZ").isoformat()+"Z" != data["asOf"]
                or numbers is not None and (type(numbers) is not list or len(numbers) > 200
                    or any(type(n) is not int or not 0 < n < 2**53 for n in numbers)
                    or numbers != sorted(set(numbers)))):
            raise ValueError
    else:
        metric(data, expected)
    return code, encode(data)


def check_image(data, layout, fmt):
    """Check framing and dimensions from the trusted local renderer."""
    w, h = SIZES[layout]
    if fmt == "svg":
        if b"<!" in data or b"<?" in data:
            raise ValueError
        root = ElementTree.fromstring(data.decode("utf8"))
        ns = "{http://www.w3.org/2000/svg}"
        if root.tag != ns + "svg" or (root.get("width"), root.get("height")) != (str(w), str(h)):
            raise ValueError
        tags = {ns + tag for tag in "svg title desc g rect text tspan path defs clipPath circle line".split()}
        for element in root.iter():
            if element.tag not in tags or any(k.lower().startswith("on") or k.endswith("href")
                                              for k in element.attrib):
                raise ValueError
    else:
        if data[:8] != b"\x89PNG\r\n\x1a\n" or data[8:24] != struct.pack(">I4sII", 13, b"IHDR", w, h):
            raise ValueError
        pos, seen = 8, False
        while pos + 12 <= len(data):
            size, tag = struct.unpack_from(">I4s", data, pos)
            end = pos + size + 8
            if end + 4 > len(data) or zlib.crc32(data[pos+4:end]) != struct.unpack_from(">I", data, end)[0]:
                raise ValueError
            pos = end + 4
            seen |= tag == b"IDAT" and size > 0
            if tag == b"IEND":
                if seen and not size and pos == len(data):
                    return
                break
        raise ValueError


def _style(layout, theme, fmt):
    # A closed argument vocabulary is enforced even for in-process callers.
    if not all(type(x) is str for x in (layout, theme, fmt)) or layout not in SIZES or theme not in THEMES or fmt not in {"svg", "png"}:
        raise ValueError("Unsupported card format")
    return f"{layout}:{theme}:{fmt}"


def _invoke(node, renderer, record, args, limit, timeout):
    if type(record) is not bytes or not 0 < len(record) <= 4096:
        raise ValueError("Invalid renderer input")
    env = {"SystemRoot": os.environ["SystemRoot"]} if os.name == "nt" else {}
    with subprocess.Popen([str(node), str(renderer), *args], cwd=renderer.parent, shell=False,
                          env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)) as child:
        timer = threading.Timer(timeout, child.kill)
        timer.start()
        try:
            child.stdin.write(record)
            child.stdin.close()
            data = child.stdout.read(limit + 1)
            if len(data) > limit or child.wait() != 0:
                raise ValueError
            return data
        finally:
            timer.cancel()
            if child.poll() is None:
                child.kill()
            timer.join()


def render(node, renderer, record, layout, theme, fmt, timeout=7):
    _style(layout, theme, fmt)
    data = _invoke(node, renderer, record, (layout, theme, fmt), IMAGE_LIMIT, timeout)
    check_image(data, layout, fmt)
    return data


FRAME = struct.Struct(">I32s")


def render_batch(node, renderer, keys, timeout=7):
    """One short-lived renderer. Bind each frame to its exact input and position."""
    if not 2 <= len(keys) <= 6:
        raise ValueError
    record, _, _, fmt = keys[0]
    styles = [_style(layout, theme, kind) for _, layout, theme, kind in keys]
    if len(set(styles)) != len(keys) or any(k[0] != record or k[3] != fmt for k in keys):
        raise ValueError
    raw = _invoke(node, renderer, record, ["--batch-v1", *styles],
                  len(keys) * (FRAME.size + IMAGE_LIMIT), timeout)
    images, pos = [], 0
    for style, (_, layout, _, _) in zip(styles, keys):
        if pos + FRAME.size > len(raw):
            raise ValueError
        size, digest = FRAME.unpack_from(raw, pos)
        pos += FRAME.size
        if not 0 < size <= IMAGE_LIMIT or pos + size > len(raw):
            raise ValueError
        image = raw[pos:pos+size]
        pos += size
        proof = hashlib.sha256(record + b"\0" + style.encode("ascii") + b"\0")
        proof.update(image)
        if proof.digest() != digest:
            raise ValueError
        check_image(image, layout, fmt)
        images.append(image)
    if pos != len(raw):
        raise ValueError
    return images


class Cards:
    """One writer. A second equal request reuses the first successful render."""
    def __init__(self, renderer, batch=None):
        self.render = renderer
        self.batch = batch
        self.lock = threading.Lock()
        self.entries = OrderedDict()
        self.size = 0

    def get(self, key):
        return self.many([key])[0]

    def many(self, keys):
        if not 1 <= len(keys) <= 6 or len(set(keys)) != len(keys):
            raise ValueError
        with self.lock:
            # Retain hits even if a large kit evicts them. Commit only after
            # the complete miss set has passed validation.
            images = {key: self.entries[key] for key in keys if key in self.entries}
            missing = [key for key in keys if key not in images]
            fresh = (self.batch(missing) if self.batch and len(missing) > 1 else
                     [self.render(*key) for key in missing])
            images.update(zip(missing, fresh, strict=True))
            for key in keys:
                if key in self.entries:
                    self.entries.move_to_end(key)
                    continue
                self.entries[key] = images[key]
                self.size += len(images[key])
                while len(self.entries) > 48 or self.size > 4 * 1024 * 1024:
                    self.size -= len(self.entries.popitem(last=False)[1])
            return [images[key] for key in keys]


def check_refresh(record, mode):
    m = decode(record)
    guard("--" not in m["slug"].split("/")[0] and any(m[k] is not None for k in COUNTS), 422, "not_eligible")
    if mode != "fixture":
        stamp = datetime.strptime(m["asOf"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
        guard(0 <= (datetime.now(timezone.utc) - stamp).total_seconds() < 3600, 409, "changed")


def readme_kit(cards, record, layout, selected, fmt, sample, *, refreshable=False, github=False):
    """Keep original images and add phone variants from the same validated record."""
    from html import escape

    m = decode(record)
    # A reusable kit belongs to this subject and appearance, not a point in time.
    seed = b"kit-v1:" + m["slug"].encode() if refreshable else record
    tag = hashlib.sha256(seed + encode([layout, selected, fmt, sample])).hexdigest()[:20]
    folder = "openpool-" + m["kind"] + "-" + tag
    themes = dict.fromkeys(("light", "dark", selected))
    repo = m["kind"] == "repo"
    small = layout
    if layout == "wide" or (layout == "poster" and not repo):
        small = "compact"
        # Compact would say unavailable if only claimed or contributor counts are known.
        if (repo and m["available"] is None and m["merged"] is None
                and (m["claimed"] is not None or m["contributors"] is not None)):
            small = "poster"
    # The phone renderer can change between compact and poster as counts change.
    paths = {(size, t): f"{folder}/{'phone' if refreshable and size != layout else size}-{t}.{fmt}"
             for size in dict.fromkeys((layout, small)) for t in themes}
    sources = []
    if small != layout:
        for t in ("dark", "light"):
            sources.append(f'  <source media="(max-width: 600px) and (prefers-color-scheme: {t})" '
                           f'srcset="./{paths[small, t]}">')
        sources.append(f'  <source media="(max-width: 600px)" srcset="./{paths[small, selected]}">')
    for t in ("dark", "light"):
        sources.append(f'  <source media="(prefers-color-scheme: {t})" srcset="./{paths[layout, t]}">')
    label = "OpenPool sample" if sample else "OpenPool"
    subject = ("@" if m["kind"] == "contributor" else "") + m["slug"]
    fields = (("Candidate issues", "available"), ("claimed issues", "claimed"),
              ("merged PRs", "merged"), ("contributors", "contributors")) if repo else (
                  ("Merged PRs", "merged"), ("projects", "projects"))
    summary = ", ".join(f"{name} {m[key] if m[key] is not None else 'unknown'}" for name, key in fields)
    # Only a current public directory may supply a destination. Never read a URL
    # from the repository, the request or a saved kit.
    destination = ""
    title = f"{label} for {subject}"
    if github and not sample:
        guard(valid(m["kind"], m["slug"]) and "--" not in m["slug"].split("/")[0], 422, "not_eligible")
        destination = "https://github.com/" + m["slug"]
        noun = "repository" if repo else "profile"
        title = f"GitHub {noun} {subject}. OpenPool stats"
    alt = escape(f"{title}. {summary}. Snapshot {m['asOf']}.")
    md_alt = alt.replace("_", r"\_")
    width = SIZES[layout][0] if layout == "badge" else "100%"
    picture = "\n".join(sources)
    start = f'<a href="{destination}">\n' if destination else ""
    end = "\n</a>" if destination else ""
    single = f"![{md_alt}](./{paths[layout, selected]})"
    if destination:
        single = f"[{single}]({destination})"
    markdown = f"""# {label} · `{subject}`

Static snapshot from {m['asOf']} · {layout} · {fmt.upper()}.
Keep `{folder}/` beside your README. Copy either example below into that file.
Unknown counts are unverified. A listing grants no permission to work.

## Light and dark

{start}<picture>
{picture}
  <img src="./{paths[small, selected]}" alt="{alt}" width="{width}" style="width:auto;max-width:100%;height:auto">
</picture>{end}

## Single image · {selected}

{single}
"""
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w") as archive:
        if refreshable:
            spec = dict(openpoolKit=1, kind=m["kind"], slug=m["slug"], layout=layout,
                        theme=selected, format=fmt, sample=sample, asOf=m["asOf"])
            archive.writestr(zipfile.ZipInfo(folder + "/openpool-kit.json"), encode(spec))
            markdown += """
## Update this kit

Select this listing in OpenPool. Under **Static file**, choose **Refresh a saved kit**.
Open `openpool-kit.json` from the image folder. Review and download the replacement.
Replace the whole folder and the README block together to update the dated alternative text.
"""
        archive.writestr(zipfile.ZipInfo(folder + ".md" if refreshable else "OpenPool.md"), markdown.encode())
        images = cards.many([(record, size, theme, fmt) for size, theme in paths])
        for path, image in zip(paths.values(), images, strict=True):
            archive.writestr(zipfile.ZipInfo(path), image)
    return output.getvalue()


def discovery_summary(directory, enabled):
    """A local snapshot, never a discovery trigger or a project count."""
    guard(directory.mode in MODES, 503, "unavailable")
    if directory.mode == "fixture":
        return {"discovery": "fixture"}
    if not enabled or directory.mode == "unconfigured":
        return {"discovery": "unconfigured"}
    status = directory.discovery_status()
    guard(status["discovery"] == "limited", 503, "unavailable")
    rows, now = status["ranges"], directory.now()
    observations = [row["observed"] for row in rows if row["observed"] is not None]
    guard(all(type(t) is int and 0 < t <= now for t in observations), 503, "unavailable")
    # Ignore the retired all-sizes probe when reporting unresolved range errors.
    active = [row for row in rows if row["band"] or not status["split"]]
    age = now - max(observations) if observations else None
    return dict(discovery="limited",
                lastPage="none" if age is None else "recent" if age < 3600 else "older",
                capped=any(row["at_cap"] is True for row in active),
                interrupted=any(row["problem"] is not None for row in active),
                backlog=status["due"] >= 50)


def listing_file(directory, slug):
    """Local comparison only. The registry stores a Git blob ID, not the file."""
    from registry.github import Refusal
    guard(directory.mode in ("limited", "unconfigured"), 404, "not_found")
    with directory.db() as db:
        row = db.execute("SELECT blob FROM projects WHERE slug=? AND visible=1", (slug,)).fetchone()
        guard(row and re.fullmatch("[0-9a-f]{40}", row[0]), 404, "not_found")
        # Use the same transaction and visibility, expiry and hold rules as the
        # candidate list. No GitHub requests and no issue metadata in this reply.
        try:
            data = directory.candidate_data(db, slug, directory.now, directory.mode)
        except Refusal as error:
            if error.code != "not_found":
                raise
            raise Reject(404, "not_found") from None
        numbers = data.pop("issues")
        return dict(data, blob=row[0], available=None if numbers is None else len(numbers))


def codex_assets(site, studio):
    """Mount exactly one complete optional reset planner. Never open a request path."""
    root = site.parent / "website"
    nav = b'<nav aria-label="Studio">'
    link = b'<a class="reset-nav" href="/codex/index.html">Codex reset</a>'
    screens = ("/index.html", "/work.html")
    if site.name != "site" or any(studio[name][1].count(nav) != 1 for name in screens):
        return {}

    def linked(info):
        return getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT

    assets = {}
    try:
        for folder in (root, root / "codex"):
            info = folder.lstat()
            if not stat.S_ISDIR(info.st_mode) or linked(info):
                return {}
        for path, mime in CODEX_ASSETS.items():
            file = root / path[1:]
            info = file.lstat()
            if (not stat.S_ISREG(info.st_mode) or linked(info) or info.st_nlink != 1
                    or not 0 < info.st_size <= 2**20):
                return {}
            with file.open("rb") as stream:
                if not os.path.samestat(info, os.fstat(stream.fileno())):
                    return {}
                data = stream.read(2**20 + 1)
            if len(data) != info.st_size:
                return {}
            if path == "/codex/index.html":
                home = b'href="../index.html"'
                if data.count(home) != 1 or data.count(b"<head>") != 1:
                    return {}
                data = data.replace(home, b'href="/index.html"')
                # Complement the common response policy even for a reset template
                # that doesn't supply its own connection restriction yet.
                if b"connect-src 'none'" not in data.partition(b"</head>")[0]:
                    data = data.replace(b"<head>", b"""<head>
  <meta http-equiv="Content-Security-Policy" content="connect-src 'none'">""")
            assets[path] = (mime + "; charset=utf-8", data)
    except OSError:
        return {}
    for name in screens:
        mime, data = studio[name]
        assets[name] = (mime, data.replace(nav, nav + b"\n    " + link))
    return assets


class Gateway:
    def __init__(self, registry, site, renderer, discover=False, *, refresh_known=False, preview=None, batch=None,
                 allow_find=False):
        self.preview = preview
        self.allow_find = allow_find
        self.lookups = deque(maxlen=2)
        self.pause_until = 0
        self.refresh_known = refresh_known
        self.discover = discover
        self.busy = threading.Lock()
        self.registry = registry
        self.cards = Cards(renderer, batch)
        self.assets = {}
        site = Path(site).resolve(strict=True)
        for path, mime in ASSETS.items():
            file = site / path[1:]
            if file.is_symlink() or not file.is_file() or file.resolve() != file:
                raise ValueError("Expected a local site file")
            with file.open("rb") as stream:
                data = stream.read(2**20 + 1)
            if not data or len(data) > 2**20:
                raise ValueError("Invalid asset length")
            self.assets[path] = (mime + "; charset=utf-8", data)
        self.assets.update(codex_assets(site, self.assets))

    def find_owner(self, kind, owner):
        # Under busy. Limit all tabs and all owners together, counting failed reads too.
        from registry.find import find
        from registry.store import state
        now = time.monotonic()
        guard(not self.lookups or now - self.lookups[-1] >= 60, 429, "cooldown")
        guard(len(self.lookups) < 2 or now - self.lookups[0] >= 3600, 429, "hourly")
        directory = self.registry.directory
        with directory.db() as db:
            guard(state(db, "pause") <= directory.now(), 429, "rate_limited")
        try:
            # Always anonymous, even if the direct checker uses an operator credential.
            report = find(kind, owner, allow_public_read=True, clock=directory.clock)
        finally:
            self.lookups.append(time.monotonic())
        if report["stop"] == "rate_limited":
            retry = report.pop("retry", None)
            wait = datetime.fromisoformat(retry).timestamp() - directory.now() if retry else 3600
            self.pause_until = time.monotonic() + max(60, wait)
        return 200, JSON, encode(dict(report, kind=kind, owner=owner)), None

    def dispatch(self, env):
        origin = f"http://{HOST}:{env['SERVER_PORT']}"
        body, expected = request_body(env, origin)
        path, query = env["PATH_INFO"], env.get("QUERY_STRING", "")
        guard(len(path) + len(query) <= 511 and re.fullmatch(r"/[A-Za-z0-9._/-]*", path))
        guard(re.fullmatch(r"[!-~]*", query) and "#" not in query)
        method = env["REQUEST_METHOD"]
        kit = env.get("HTTP_X_OPENPOOL_KIT")
        if kit is not None:
            guard(method == "GET" and path.startswith("/openpool/") and path.endswith(".zip"))
            guard(env.get("HTTP_SEC_FETCH_SITE") == "same-origin", 403)
            guard(re.fullmatch(r"[0-9a-f]{64}", env.get("HTTP_X_OPENPOOL_SNAPSHOT", "")))
            guard(re.fullmatch(r"v1\.(refresh|snapshot)\.(fixture|unconfigured|limited)", kit))
        if path in POST_ONLY:
            guard(method == "POST", 405)
            guard(not query)
            if path == PREVIEW:
                guard(self.preview is not None, 404, "not_found")
                status, result = self.preview(self.registry, body)
                return status, JSON, encode(result), None
            if path == FIND:
                guard(self.allow_find and self.registry.directory.mode in ("limited", "unconfigured"), 404, "not_found")
            if self.allow_find:
                guard(self.busy.acquire(blocking=False), 429, "busy" if path == FIND else "rate_limited")
                try:
                    guard(time.monotonic() >= self.pause_until, 429, "rate_limited")
                    if path == FIND:
                        return self.find_owner(*expected)
                    status, data = registry_call(self.registry, method, path, query, body, expected)
                    return status, JSON, data, None
                finally:
                    self.busy.release()
        else:
            guard(method in ("GET", "HEAD"), 405)
            method = "GET"
        if path == "/":
            path = "/index.html"
        if path in self.assets:
            guard(not query)
            return 200, *self.assets[path], None
        if path == "/studio/discovery":
            guard(not query)
            return 200, JSON, encode(discovery_summary(self.registry.directory, self.discover)), None
        if path.startswith("/studio/listing/"):
            slug = path.removeprefix("/studio/listing/").lower()
            guard(not query and valid("repo", slug), 404, "not_found")
            return 200, JSON, encode(listing_file(self.registry.directory, slug)), None
        viewed = None
        if path == "/v1/search":
            q = arguments(query, {"q"}).get("q", "")
            guard(re.fullmatch(r"[A-Za-z0-9_./-]{0,140}", q) or
                  (q.startswith("@") and "--" not in q and valid("contributor", q[1:])))
        elif re.fullmatch(r"/v1/repos/[^/]+/[^/]+/candidates", path):
            guard(not query)
            slug = path[len("/v1/repos/"):-len("/candidates")].lower()
            guard(valid("repo", slug), 404, "not_found")
            expected = ("repo", slug)
        elif path != "/v1/check":
            card = re.fullmatch(r"/openpool/(repo|contributor)/(.+)\.(svg|png)(\.zip)?", path)
            detail = re.fullmatch(r"/v1/(repos|contributors)/(.+)", path)
            guard(card or detail, 404, "not_found")
            kind, slug = (card[1], card[2]) if card else (detail[1][:-1], detail[2])
            guard(valid(kind, slug), 404, "not_found")
            expected = (kind, slug.lower())
            viewed = expected
            if card:
                options = arguments(query, {"layout", "theme"})
                layout, theme = options.get("layout", "compact"), options.get("theme", "light")
                guard(layout in SIZES and theme in THEMES)
                target = f"/v1/{kind}s/{slug.lower()}"

                def current():
                    return registry_call(self.registry, "GET", target, "", b"", expected)[1]

                record = current()
                if card[4]:
                    # UI pins the exact preview, even for changes within the same UTC second.
                    digest = env.get("HTTP_X_OPENPOOL_SNAPSHOT")
                    guard(digest is None or digest == hashlib.sha256(record).hexdigest(), 409, "changed")
                    mode = getattr(getattr(self.registry, "directory", None), "mode", None)
                    refreshable = kit is not None and kit.startswith("v1.refresh.")
                    if kit:
                        guard(kit.split(".")[-1] == mode, 409, "changed")
                    if refreshable:
                        check_refresh(record, mode)
                    data = readme_kit(self.cards, record, layout, theme, card[3], mode == "fixture",
                                      refreshable=refreshable, github=mode in ("limited", "unconfigured"))
                    guard(current() == record, 409, "changed")
                    if kit:
                        guard(self.registry.directory.mode == mode, 409, "changed")
                        guard(0 < len(data) <= 7 * IMAGE_LIMIT, 503, "unavailable")
                        if refreshable:
                            check_refresh(record, mode)
                    return 200, "application/zip", data, viewed
                data = self.cards.get((record, layout, theme, card[3]))
                guard(current() == record, 503, "unavailable")
                return 200, "image/png" if card[3] == "png" else "image/svg+xml", data, viewed
            guard(not query)
        status, data = registry_call(self.registry, method, path, query, body, expected)
        return status, JSON, data, viewed

    def __call__(self, env, start_response):
        try:
            status, mime, data, viewed = self.dispatch(env)
        except Reject as exc:
            status, mime, data = exc.status, JSON, encode({"error": exc.code})
        except Exception:
            status, mime, data = 503, JSON, b'{"error":"unavailable"}'
        headers = [*SECURITY, ("Content-Type", mime), ("Content-Length", str(len(data)))]
        mode = getattr(getattr(self.registry, "directory", None), "mode", None)
        if mode in MODES:
            headers.append(("X-OpenPool-Discovery", mode))
        if mime == "application/zip":
            headers.append(("Content-Disposition", 'attachment; filename="OpenPool-kit.zip"'))
            if "HTTP_X_OPENPOOL_KIT" in env:
                # Bind the response to the reviewed record, appearance and exact archive.
                kit = env["HTTP_X_OPENPOOL_KIT"]
                target = env["PATH_INFO"] + "?" + env.get("QUERY_STRING", "")
                digest = hashlib.sha256(encode([kit, env["HTTP_X_OPENPOOL_SNAPSHOT"], target]))
                digest.update(data)
                headers.append(("X-OpenPool-Kit", kit + ":" + digest.hexdigest()))
        if status == 405:
            headers.append(("Allow", "POST" if env.get("PATH_INFO") in POST_ONLY else "GET, HEAD"))
        start_response(f"{status} {HTTPStatus(status).phrase}", headers)
        yield b"" if env.get("REQUEST_METHOD") == "HEAD" else data
        # HTTP has already flushed Content-Length bytes. No task outlives this request.
        if status != 200 or env["REQUEST_METHOD"] != "GET":
            return
        search = self.discover and env["PATH_INFO"] == "/v1/search"
        refresh = self.refresh_known and viewed and mode in ("limited", "unconfigured")
        if (search or refresh) and self.busy.acquire(blocking=False):
            try:
                if time.monotonic() < self.pause_until:
                    return
                if search:
                    self.registry.directory.run_due(limit=1)
                else:
                    self.registry.directory.refresh_known(*viewed)
            except Exception:
                pass  # Never append errors to a complete response.
            finally:
                self.busy.release()


class Quiet:
    def write(self, text):
        return len(text)

    def flush(self):
        pass


class Handler(BaseHTTPRequestHandler):
    timeout = 6

    def log_message(self, *args):
        pass

    def send_error(self, code, *args):
        self.close_connection = True
        self.send_response_only(code)
        for k, v in SECURITY:
            self.send_header(k, v)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def parse_request(self):
        if not super().parse_request():
            return False
        # Reject duplicate framing and authority headers, folded values and normalized targets.
        h = self.headers
        if (self.request_version not in ("HTTP/1.0", "HTTP/1.1") or
                self.requestline != f"{self.command} {self.path} {self.request_version}" or
                not re.fullmatch(r"/[!-~]{0,511}", self.path) or "%" in self.path.split("?")[0] or
                h.defects or "Expect" in h or "Transfer-Encoding" in h or "Content-Encoding" in h or
                any(len(h.get_all(name, [])) > 1 for name in
                    ("Host", "Origin", "Content-Type", "Content-Length", "Sec-Fetch-Site",
                     "X-OpenPool-Snapshot", "X-OpenPool-Kit")) or
                any("\r" in v or "\n" in v for v in h.values())):
            self.send_error(400)
            return False
        return True

    def do_GET(self):
        path, _, query = self.path.partition("?")
        h = self.headers
        env = {"SERVER_NAME": HOST, "SERVER_PORT": str(self.server.server_port),
               "REMOTE_ADDR": self.client_address[0], "SERVER_PROTOCOL": self.request_version,
               "HTTP_HOST": h.get("Host"), "REQUEST_METHOD": self.command, "SCRIPT_NAME": "",
               "PATH_INFO": path, "QUERY_STRING": query, "CONTENT_LENGTH": h.get("Content-Length", ""),
               "CONTENT_TYPE": h.get("Content-Type", ""), "wsgi.version": (1, 0), "wsgi.url_scheme": "http",
               "wsgi.input": self.rfile, "wsgi.errors": Quiet(), "wsgi.multithread": True,
               "wsgi.multiprocess": False, "wsgi.run_once": False}
        for key in ("Origin", "Sec-Fetch-Site", "X-OpenPool-Snapshot", "X-OpenPool-Kit"):
            if key in h:
                env["HTTP_" + key.upper().replace("-", "_")] = h[key]

        def start(status, headers):
            self.send_response_only(int(status[:3]))
            for name, value in headers:
                self.send_header(name, value)
            self.send_header("Connection", "close")
            self.end_headers()

        for chunk in self.server.app(env, start):
            self.wfile.write(chunk)
            self.wfile.flush()
        if self.command == "POST" and not env.get("openpool.body_read"):
            self.finish_early_reply(env["CONTENT_LENGTH"])

    def finish_early_reply(self, length):
        # A client may still be sending a rejected POST. Closing with unread
        # bytes can reset the connection and erase the reply (RFC 9112 §9.6).
        # Finish the reply first. Discard only a bounded tail and never parse it.
        if not re.fullmatch(r"[0-9]{1,9}", length) or not int(length):
            return
        self.close_connection = True
        pending = min(int(length), 16384)
        end = time.monotonic() + 0.1
        try:
            self.connection.shutdown(socket.SHUT_WR)
            while pending:
                wait = end - time.monotonic()
                if wait <= 0:
                    break
                self.connection.settimeout(wait)
                chunk = self.rfile.read1(min(pending, 4096))
                if not chunk:
                    break
                pending -= len(chunk)
        except OSError:
            pass  # The client disconnected or the deadline passed.

    do_POST = do_HEAD = do_GET


class LocalServer(socketserver.ThreadingMixIn, HTTPServer):
    request_queue_size = 12

    def __init__(self, app, port=0):
        self.app = app
        self.slots = threading.BoundedSemaphore(12)
        super().__init__((HOST, port), Handler)

    def server_bind(self):
        # Never call getfqdn or resolve a hostname.
        socketserver.TCPServer.server_bind(self)
        self.server_name, self.server_port = self.server_address

    def process_request(self, request, address):
        if not self.slots.acquire(False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, address)
        except BaseException:
            self.slots.release()
            raise

    def process_request_thread(self, request, address):
        try:
            super().process_request_thread(request, address)
        finally:
            self.slots.release()

    def handle_error(self, *args):
        pass


def operator_authorization():
    return os.environ.get("OPENPOOL_SEARCH_AUTHORIZATION", "")


def operator_public_app():
    """Process-only server-owned public data application. Never forwarded to the renderer."""
    return os.environ.get("OPENPOOL_PUBLIC_APP_ID", ""), os.environ.get("OPENPOOL_PUBLIC_APP_SECRET", "")


def validate_operator_options(public, discover, service_reads, refresh_known=False):
    if refresh_known and not public:
        raise ValueError("Card refresh requires explicit public mode")
    if discover and (not public or not re.fullmatch(r"Bearer [!-~]{1,1024}", operator_authorization())):
        raise ValueError("Discovery requires explicit public mode and process authorization")
    if service_reads and (not public or not all(re.fullmatch(r"[A-Za-z0-9]{1,128}", v)
                                               for v in operator_public_app())):
        raise ValueError("Service reads require explicit public mode and a public-data OAuth app")


def make_app(registry, site, renderer, node, db, *, public=False, discover=False, service_reads=False,
             refresh_known=False):
    validate_operator_options(public, discover, service_reads, refresh_known)
    registry = Path(registry).resolve(strict=True)
    node, renderer = (Path(p).resolve(strict=True) for p in (node, renderer))
    if not node.is_file() or node.suffix.lower() in (".bat", ".cmd") or not renderer.is_file():
        raise ValueError("Expected a trusted Node binary and renderer")
    sys.path.insert(0, str(registry))
    try:
        from registry import api, fixture
        from agentkit import workbench
        if Path(workbench.__file__).resolve().parent != registry / "agentkit":
            raise ValueError("Unexpected planner location")
        for module in (api, fixture):
            if Path(module.__file__).resolve().parent != registry / "registry":
                raise ValueError("Unexpected registry location")
        path = str(Path(db).resolve())
        if public:
            app = api.make_public_app(path + ".public", allow_public_read=True, observe_accepted=True,
                                      search_authorization=operator_authorization if discover else None,
                                      public_oauth=operator_public_app if service_reads else None)
        else:
            app = fixture.make_app(path)
            # The fixture transport records its targets for its own tests. Disable that trace.
            transport = getattr(getattr(app, "directory", None), "public", None)
            if isinstance(getattr(transport, "calls", None), list):
                transport.calls = deque(maxlen=0)
    finally:
        sys.path.pop(0)
    return Gateway(app, site, lambda *args: render(node, renderer, *args), discover,
                   refresh_known=refresh_known, preview=workbench.preview, allow_find=public,
                   batch=lambda keys: render_batch(node, renderer, keys))

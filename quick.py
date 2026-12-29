"""Start the local OpenPool studio with Python and Node 24. See docs/quick.md."""
import argparse
import base64
import hashlib
import http.client
import io
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parent
RENDERER = ROOT / "renderer"
MODULES = RENDERER / "node_modules"
VERSION = "2.6.2"
LOCK = "d8692227709b6a68cf393c4cce35b61ef944dcf3c6ddcaabc3f600406168bc7a"
LIMIT = 8 << 20


class Stop(Exception):
    pass


def target(node):
    # Use Node's architecture, including under emulation. No shell or preload flags.
    probe = ("[process.versions.node.split('.')[0],process.platform,process.arch,"
             "process.platform==='linux'&&!process.report.getReport().header.glibcVersionRuntime"
             "?'musl':'gnu'].join(' ')")
    env = {"SystemRoot": os.environ["SystemRoot"]} if os.name == "nt" else {}
    result = subprocess.run([str(node), "-p", probe], cwd=ROOT, env=env, timeout=10,
                            stdin=subprocess.DEVNULL, capture_output=True, check=True)
    version, system, arch, libc = result.stdout.decode("ascii").split()
    if version != "24":
        raise Stop("Use Node.js 24 on PATH.")
    if system not in ("win32", "darwin", "linux") or arch not in ("arm64", "x64") or libc not in ("gnu", "musl"):
        raise Stop("Quick start supports x64 and arm64 on Windows, macOS and Linux.")
    suffix = {"win32": "-msvc", "darwin": "", "linux": "-" + libc}[system]
    return f"{system}-{arch}{suffix}"


def fetch(path):
    # Exactly one fixed HTTPS origin. No redirects, npm configuration or credentials.
    client = http.client.HTTPSConnection("registry.npmjs.org", timeout=20)
    try:
        client.request("GET", path)
        response = client.getresponse()
        if response.status != 200:
            raise Stop("Package unavailable. Retry later or supply the verified offline packages.")
        return response.read(LIMIT + 1)
    except (OSError, http.client.HTTPException):
        raise Stop("Registry unavailable. Check connectivity or supply offline packages.") from None
    finally:
        client.close()


def local(path):
    info = path.lstat()
    if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or path.resolve() != path
            or info.st_size > LIMIT):
        raise Stop("Expected an ordinary local file. Use a fresh trusted checkout.")
    return path.read_bytes()


def prepare(platform, offline):
    raw = local(RENDERER / "package-lock.json")
    if hashlib.sha256(raw).hexdigest() != LOCK:
        raise Stop("Unexpected renderer lock. Use the matching trusted source release.")
    packages = json.loads(raw)["packages"]
    existing = os.path.lexists(MODULES)
    if existing and (not MODULES.is_dir() or MODULES.resolve() != MODULES or
                     not (MODULES / ".openpool").is_dir()):
        raise Stop("Existing installation left alone. Use start.py or a fresh checkout.")
    if not existing and offline is True:
        raise Stop("No prepared renderer. Supply --offline FOLDER or run quick.py once online.")
    source = MODULES / ".openpool" if existing else offline
    if not source:
        print("Fetching two locked renderer packages from registry.npmjs.org...", flush=True)
    files = {}
    js = "@resvg/resvg-js/"
    # The pinned loader looks for a local binary before searching ancestor packages.
    binary = "resvgjs." + platform + ".node"
    for name, members in (
        ("resvg-js", {k: k for k in ("index.js", "js-binding.js", "package.json", "LICENSE")}),
        ("resvg-js-" + platform, {binary: binary}),
    ):
        entry = packages["node_modules/@resvg/" + name]
        filename = f"{name}-{VERSION}.tgz"
        data = local(source / filename) if source else fetch(f"/@resvg/{name}/-/{filename}")
        integrity = "sha512-" + base64.b64encode(hashlib.sha512(data).digest()).decode()
        if len(data) > LIMIT or integrity != entry["integrity"]:
            raise Stop("Package integrity check failed. Keep this installation stopped.")
        files[".openpool/" + filename] = data
        # No tar extraction paths, package scripts, npm or dependency traversal.
        with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
            for original, dest in members.items():
                member = archive.getmember("package/" + original)
                if not member.isfile() or member.size > LIMIT:
                    raise Stop("Unexpected renderer package contents.")
                files[js + dest] = archive.extractfile(member).read()
    if platform.startswith("darwin-"):
        # The pinned loader tries both names on error. Keep both lookups local.
        files[js + "resvgjs.darwin-universal.node"] = files[js + binary]

    if not existing:
        with tempfile.TemporaryDirectory(dir=RENDERER, prefix=".openpool-") as tmp:
            stage = Path(tmp) / "modules"
            for name, content in files.items():
                path = stage / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(content)
            if os.path.lexists(MODULES):
                raise Stop("Another installation appeared. Check it before retrying.")
            stage.rename(MODULES)
    # Check the entire tree, including names that could shadow Node resolution.
    allowed = set(files) | {".openpool", "@resvg", "@resvg/resvg-js"}
    for folder in ("", ".openpool", "@resvg", "@resvg/resvg-js"):
        directory = MODULES / folder
        if (directory.resolve() != directory or not directory.is_dir() or
                any(p.relative_to(MODULES).as_posix() not in allowed for p in directory.iterdir())):
            raise Stop("Unexpected renderer files. Use a fresh trusted checkout.")
    if any(local(MODULES / name) != content for name, content in files.items()):
        raise Stop("Installed renderer changed. Use a fresh trusted checkout.")
    print("Verified renderer | " + platform + (" | reused" if existing else " | prepared"), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--offline", nargs="?", type=Path, const=True, metavar="FOLDER",
                       help="Never fetch. Optionally seed from two pinned package archives.")
    modes.add_argument("--public", action="store_true", help="Allow anonymous public checks.")
    parser.add_argument("--check", action="store_true", help="Prepare and check sample mode, then exit.")
    parser.add_argument("--data", type=Path, help="Keep local state in this private directory outside the checkout.")
    args = parser.parse_args()
    if args.public and args.check:
        parser.error("Use --check separately from --public.")
    if sys.version_info < (3, 11) or not sys.flags.isolated:
        raise Stop("Run python -I quick.py with Python 3.11 or newer.")
    if args.data and args.data.resolve().is_relative_to(ROOT):
        raise Stop("Use a private data folder outside the checkout.")
    sys.dont_write_bytecode = True
    import sqlite3  # Require the standard SQLite extension before fetching anything.
    sys.path.insert(0, str(ROOT))
    import start
    try:
        node, _ = start.endpoint()
    except ValueError as exc:
        raise Stop(str(exc)) from None
    required = ["renderer/render.cjs", "engine/registry/api.py", "engine/registry/fixture.py",
                "engine/agentkit/workbench.py", "renderer/src/assets/fonts/NotoSans-Regular.ttf",
                "renderer/src/assets/fonts/NotoSans-Bold.ttf"]
    required.extend("site" + name for name in start.server.ASSETS)
    if not all((ROOT / name).is_file() for name in required):
        raise Stop("Missing studio files. Use the complete trusted source checkout.")
    prepare(target(node), args.offline.resolve() if isinstance(args.offline, Path) else args.offline)
    options = start.parse_args(["--public"] if args.public else ["--check"] if args.check else [])
    with tempfile.TemporaryDirectory() as tmp:
        options.data = args.data or Path(tmp)
        if not args.check and not args.data:
            print("Temporary studio data. Use --data FOLDER to keep listings.")
        start.run(options)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except Stop as exc:
        sys.exit(str(exc))
    except FileNotFoundError:
        sys.exit("Files missing. Check the offline packages or use a complete trusted checkout.")
    except Exception:
        sys.exit("Startup failed. Check Python with SQLite, Node 24, package files and local permissions.")

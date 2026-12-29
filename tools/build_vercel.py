"""Prepare a self-contained static project for review. Never contact Vercel."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).absolute().parents[1]
if __name__ == "__main__":
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(ROOT / "tools"))

import build_site as site

SCHEMA = "https://openapi.vercel.sh/vercel.json"
SOCIAL = "6b29023d8950a21379ab0b424ad600d413c7f2a6514a8b713b477f64013adfac"
CHECKS = {"check/index.html", "cards/invite/index.html", "run/index.html"}
POLICY = ("default-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'; "
          "frame-ancestors 'none'; script-src 'self'; style-src 'self'; "
          "img-src 'self' data: blob:; connect-src ")


def permanent_home(value):
    """Only an operator-specified canonical *.vercel.app project, never inferred."""
    if value is None:
        return None
    if (not isinstance(value, str) or not re.fullmatch(
            r"https://[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.vercel\.app/?", value)
            or value.startswith("https://xn--")):
        raise ValueError("Supply the permanent HTTPS project origin without a path")
    return value.rstrip("/") + "/"


def configuration(files):
    common = {
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "X-Frame-Options": "DENY",
        "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
        "Cache-Control": "public, max-age=0, must-revalidate",
    }
    headers = [{"source": "/(.*)", "headers": [
        {"key": key, "value": value} for key, value in common.items()]}]
    # No wildcard network grant. Cover each actual HTML file and directory alias.
    for name in sorted(files):
        if not name.endswith(".html"):
            continue
        connect = "https://api.github.com" if name in CHECKS else "'none'"
        policy = [{"key": "Content-Security-Policy", "value": POLICY + connect}]
        for path in ("/" + name, "/" + name.removesuffix("index.html")):
            headers.append({"source": path, "headers": policy})
    return {"$schema": SCHEMA, "framework": None, "installCommand": "", "buildCommand": "",
            "outputDirectory": "public", "cleanUrls": False, "trailingSlash": True,
            "headers": headers}


def project_files(root, home):
    files = site.collect(root)
    # The trailing-slash setting recognises files by extension.
    files["LICENSE.txt"] = files.pop("LICENSE")
    picture = site.source(root, "hosting/social.png")
    if hashlib.sha256(picture).hexdigest() != SOCIAL:
        raise ValueError("Review the social preview before replacing it")
    files["social.png"] = picture
    meta = [
        '<meta property="og:type" content="website">',
        '<meta property="og:title" content="OpenPool · Help open source before your Codex reset.">',
        '<meta property="og:description" content="Plan what to keep before a reset. Find a labelled issue and review the patch.">',
    ]
    if home is not None:
        # Do not promote a temporary deployment URL or guess the owner's domain.
        for script in ("cards/invitation.js", "join/share.js"):
            site.adapt(files, script, (
                "const published = new Set([]);",
                "const published = new Set([" + json.dumps(home) + "]);"))
        meta.extend([
            f'<link rel="canonical" href="{home}">',
            f'<meta property="og:url" content="{home}">',
            f'<meta property="og:image" content="{home}social.png">',
            '<meta property="og:image:width" content="1280">',
            '<meta property="og:image:height" content="640">',
            '<meta property="og:image:alt" content="OpenPool. Help open source before your Codex reset.">',
            '<meta name="twitter:card" content="summary_large_image">',
        ])
    site.adapt(files, "index.html", ("  <title>", "  " + "\n  ".join(meta) + "\n  <title>"))
    return files


def build(destination, *, origin=None, root=ROOT):
    home = permanent_home(origin)
    out = Path(destination).absolute()
    for parent in reversed(out.parents):
        site.plain(parent, directory=True)
    for base in ("website", "site", "examples/try", "hosting"):
        if out.parent.resolve().is_relative_to((root / base).absolute()):
            raise ValueError("Choose a destination outside the source trees")
    site.unused(out)
    files = project_files(root, home)
    config = configuration(files)
    with TemporaryDirectory(dir=out.parent) as temporary:
        stage = Path(temporary) / "project"
        public = stage / "public"
        public.mkdir(parents=True)
        for name, data in sorted(files.items()):
            target = public / name
            target.parent.mkdir(exist_ok=True)
            with target.open("xb") as stream:
                stream.write(data)
        (stage / "vercel.json").write_bytes((json.dumps(config, indent=2) + "\n").encode())
        site.unused(out)
        stage.rename(out)
    return len(files)


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("destination", type=Path, help="new, empty project path")
    parser.add_argument("--origin", help="optional permanent https://PROJECT.vercel.app address")
    args = parser.parse_args()
    try:
        number = build(args.destination, origin=args.origin)
    except (OSError, ValueError) as exc:
        parser.exit(1, f"Build stopped: {exc}\n")
    print(f"Wrote {number} static files and vercel.json. Review locally. Nothing was deployed.")


if __name__ == "__main__":
    main()

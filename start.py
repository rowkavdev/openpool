"""OpenPool on this computer. Samples first. No sign-in or scheduled process."""
import argparse
from pathlib import Path
import shutil
import sys
import tempfile

ROOT = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / "gateway"))
import server

def endpoint():
    node = shutil.which("node")
    path = Path(node).resolve() if node else None
    if not path or not path.is_file() or path.is_relative_to(ROOT) or path.suffix.lower() in {".cmd", ".bat", ".ps1"}:
        raise ValueError("A local Node installation is required. Tested with Node 24.")
    renderer = ROOT / "renderer" / "render.cjs"
    if renderer.resolve() != renderer:
        raise ValueError("Expected local renderer files")
    return path, renderer

def parse_args(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--port", type=int, default=0, help="Local port. 0 chooses a free port.")
    parser.add_argument("--public", action="store_true", help="Allow public GitHub checks for submitted links.")
    parser.add_argument("--refresh-known", action="store_true", help="Recheck due listings after successful detail or card GETs. Requires --public.")
    parser.add_argument("--discover", action="store_true", help="Also use operator-authorized, opportunistic code search. Requires --public.")
    parser.add_argument("--service-reads", action="store_true", help="Use a server OAuth app's public-data allowance. Requires --public.")
    parser.add_argument("--data", type=Path, help="Local state directory (default ~/.openpool). Public and sample stores stay separate.")
    parser.add_argument("--check", action="store_true", help="Check the bundled offline example and both image formats, then exit.")
    parser.add_argument("--open", action="store_true", help="Open your local studio in a browser.")
    a = parser.parse_args(argv)
    if sys.version_info < (3, 11):
        parser.error("Use Python 3.11 or later.")
    if not 0 <= a.port <= 65535:
        parser.error("Choose a port from 0 to 65535.")
    if (a.discover or a.service_reads or a.refresh_known) and not a.public:
        parser.error("Operator options require --public.")
    if a.check and (a.public or a.open):
        parser.error("--check uses temporary sample data only. Run it separately.")
    return a

def app_at(db, args):
    node, renderer = endpoint()
    return server.make_app(ROOT/"engine", ROOT/"site", renderer, node, db,
                           public=args.public, discover=args.discover, service_reads=args.service_reads,
                           refresh_known=args.refresh_known)

def verify_renderer():
    node, renderer = endpoint()
    if not renderer.is_file():
        raise ValueError("Extract all folders before starting the studio.")
    record = server.encode(dict(schema=1, kind="repo", slug="example/core", asOf="2026-12-29T11:00:00Z",
                                available=6, claimed=2, merged=14, contributors=5, projects=None))
    for fmt in ("svg", "png"):
        try:
            server.render(node, renderer, record, "compact", "light", fmt)
        except Exception:
            raise ValueError("Could not render local cards. Check Node, the platform and the renderer dependencies in README.md.") from None

def run(args):
    if args.public:
        server.validate_operator_options(args.public, args.discover, args.service_reads, args.refresh_known)
    verify_renderer()
    if args.check:
        with tempfile.TemporaryDirectory() as tmp:
            app = app_at(Path(tmp)/"check.sqlite", args)
            status, data = app.registry.request("GET", "/v1/repos/example/core/candidates")
            if status != 200 or data.get("issues") != [3, 4, 5, 6, 7, 8]:
                raise ValueError("The sample database could not be verified.")
            print("Ready. The sample directory, six issues, SVG and PNG worked offline.")
        return
    data = args.data
    if data is None:
        try:
            data = Path.home() / ".openpool"
        except RuntimeError:
            raise ValueError("No home directory. Choose a private directory with --data.") from None
    data = data.resolve()
    if data.is_relative_to(ROOT):
        raise ValueError("Store local data outside the source directory.")
    data.mkdir(exist_ok=True, parents=True, mode=0o700)
    app = app_at(data/"directory.sqlite", args)
    with server.LocalServer(app, args.port) as http:
        url = f"http://{server.HOST}:{http.server_port}/"
        mode = "Sample projects" if not args.public else ("Public checks and limited discovery" if args.discover else "Public checks")
        print(f"OpenPool | {mode} | {url}", flush=True)
        print("Press Ctrl+C to stop this local server.", flush=True)
        if args.open:
            import webbrowser
            try:
                webbrowser.open(url)
            except Exception:
                pass
        http.serve_forever()

if __name__ == "__main__":
    try:
        run(parse_args())
    except KeyboardInterrupt:
        pass
    except ValueError as exc:
        safe = {"Store local data outside the source directory.", "Expected local renderer files",
                "No home directory. Choose a private directory with --data.", "A local Node installation is required. Tested with Node 24.",
                "Extract all folders before starting the studio.",
                "Could not render local cards. Check Node, the platform and the renderer dependencies in README.md.",
                "The sample database could not be verified.",
                "Discovery requires explicit public mode and process authorization",
                "Service reads require explicit public mode and a public-data OAuth app"}
        sys.exit(str(exc) if str(exc) in safe else "Check the files, chosen mode and local data directory.")
    except Exception:
        sys.exit("Could not start OpenPool. Check that the folder is writable, the port is free and the package is complete.")

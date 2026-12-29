"""Offline launcher tests. Synthetic archives contain only inert marker bytes."""

from contextlib import redirect_stderr, redirect_stdout
import base64
import hashlib
import io
import json
from pathlib import Path
import sys
import tarfile
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, call, patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
try:
    import quick
finally:
    sys.path.pop(0)


TARGETS = {
    ("win32", "gnu"): "win32-{}-msvc",
    ("darwin", "gnu"): "darwin-{}",
    ("linux", "gnu"): "linux-{}-gnu",
    ("linux", "musl"): "linux-{}-musl",
}
WINDOWS = "win32-x64-msvc"
JS = ("index.js", "js-binding.js", "package.json", "LICENSE")


def archive(names):
    stream = io.BytesIO()
    with tarfile.open(fileobj=stream, mode="w:gz") as tar:
        for name in names:
            data = ("fixture " + name).encode()
            member = tarfile.TarInfo("package/" + name)
            member.size = len(data)
            tar.addfile(member, io.BytesIO(data))
    return stream.getvalue()


def snapshot(root):
    return {p.relative_to(root): (p.read_bytes(), p.stat().st_mtime_ns)
            for p in root.rglob("*") if p.is_file()}


class QuickStart(unittest.TestCase):
    def setUp(self):
        self.home = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.enterContext(patch.object(tempfile, "tempdir", str(self.home)))
        self.renderer = self.home / "source tree" / "renderer"
        self.renderer.mkdir(parents=True)
        self.modules = self.renderer / "node_modules"
        self.cache = self.home / "packages"
        self.cache.mkdir()
        self.enterContext(redirect_stdout(io.StringIO()))
        self.lock = (ROOT / "renderer/package-lock.json").read_bytes()
        self.assertEqual(hashlib.sha256(self.lock).hexdigest(), quick.LOCK)
        self.enterContext(patch.multiple(quick, RENDERER=self.renderer, MODULES=self.modules, LOCK=quick.LOCK))
        self.enterContext(patch("subprocess.Popen", side_effect=AssertionError("No processes")))
        self.enterContext(patch("socket.getaddrinfo", side_effect=AssertionError("No DNS")))
        self.enterContext(patch("socket.socket.connect", side_effect=AssertionError("No connections")))
        self.http = self.enterContext(patch("http.client.HTTPSConnection", side_effect=AssertionError("No HTTP")))

    def seed(self, target=WINDOWS):
        # Keep the shipped package names and URLs. Change integrity only in our copy.
        lock = json.loads(self.lock)
        paths = []
        for name, members in [("resvg-js", JS), ("resvg-js-" + target, ["resvgjs." + target + ".node"])]:
            pkg = lock["packages"]["node_modules/@resvg/" + name]
            self.assertEqual(pkg["version"], quick.VERSION)
            path = self.cache / f"{name}-{quick.VERSION}.tgz"
            self.assertEqual(pkg["resolved"], f"https://registry.npmjs.org/@resvg/{name}/-/{path.name}")
            data = archive(members)
            path.write_bytes(data)
            paths.append(path)
            pkg["integrity"] = "sha512-" + base64.b64encode(hashlib.sha512(data).digest()).decode()
        data = json.dumps(lock).encode()
        (self.renderer / "package-lock.json").write_bytes(data)
        quick.LOCK = hashlib.sha256(data).hexdigest()
        return paths

    def test_platform_mapping_and_offline_install(self):
        for (system, libc), pattern in TARGETS.items():
            for arch in ("x64", "arm64"):
                target = pattern.format(arch)
                with self.subTest(target=target), patch("subprocess.run") as probe:
                    probe.return_value.stdout = f"24 {system} {arch} {libc}".encode()
                    self.assertEqual(quick.target("node"), target)
                    self.assertFalse(probe.call_args.kwargs.get("shell"))
                    self.assertNotIn("NODE_OPTIONS", probe.call_args.kwargs["env"])
                    with patch.object(quick, "MODULES", self.renderer / target):
                        self.seed(target)
                        quick.prepare(target, self.cache)
                        folder = quick.MODULES / "@resvg/resvg-js"
                        binary = "resvgjs." + target + ".node"
                        self.assertEqual((folder / binary).read_bytes(), ("fixture " + binary).encode())
                        if system == "darwin":
                            self.assertEqual((folder / "resvgjs.darwin-universal.node").read_bytes(),
                                             (folder / binary).read_bytes())

    def test_bad_runtime(self):
        with patch("subprocess.run") as probe:
            for reply in (b"22 linux x64 gnu", b"24 linux s390x gnu", b"24 freebsd x64 gnu"):
                probe.return_value.stdout = reply
                with self.assertRaises(quick.Stop):
                    quick.target("node")

    def test_two_downloads_then_reuse_without_fetching_or_rewriting(self):
        paths = self.seed()
        self.http.side_effect = None
        client = self.http.return_value
        response = client.getresponse.return_value
        response.status = 200
        response.read.side_effect = [p.read_bytes() for p in paths]
        quick.prepare(WINDOWS, None)
        self.assertEqual(self.http.call_args_list, [call("registry.npmjs.org", timeout=20)] * 2)
        self.assertEqual(client.request.call_args_list, [
            call("GET", "/@resvg/resvg-js/-/" + paths[0].name),
            call("GET", "/@resvg/resvg-js-" + WINDOWS + "/-/" + paths[1].name)])
        self.assertEqual(client.close.call_count, 2)
        before = snapshot(self.modules)
        self.assertEqual(len(before), 7)
        self.http.side_effect = AssertionError("Unexpected retry")
        quick.prepare(WINDOWS, True)
        quick.prepare(WINDOWS, None)
        self.assertEqual(snapshot(self.modules), before)

    def test_offline_never_falls_back(self):
        self.seed()[1].unlink()
        with self.assertRaisesRegex(quick.Stop, "No prepared"):
            quick.prepare(WINDOWS, True)
        with self.assertRaises(FileNotFoundError):
            quick.prepare(WINDOWS, self.cache)
        self.assertFalse(self.modules.exists())

    def test_no_redirect_or_incomplete_install(self):
        first, _ = self.seed()
        self.http.side_effect = None
        client = self.http.return_value
        client.getresponse.return_value.status = 302
        with self.assertRaises(quick.Stop):
            quick.prepare(WINDOWS, None)
        client.request.assert_called_once()
        client.close.assert_called_once()
        with patch.object(quick, "fetch", side_effect=[first.read_bytes(), OSError()]):
            with self.assertRaises(OSError):
                quick.prepare(WINDOWS, None)
        with patch.object(Path, "rename", side_effect=KeyboardInterrupt):
            with self.assertRaises(KeyboardInterrupt):
                quick.prepare(WINDOWS, self.cache)
        self.assertEqual(list(self.renderer.iterdir()), [self.renderer / "package-lock.json"])

    def test_verify_before_unpack_and_before_fetch(self):
        first, _ = self.seed()
        first.write_bytes(b"changed")
        with patch("tarfile.open", side_effect=AssertionError("Unpacked unverified bytes")):
            with self.assertRaisesRegex(quick.Stop, "integrity"):
                quick.prepare(WINDOWS, self.cache)
        (self.renderer / "package-lock.json").write_bytes(b"{}")
        with self.assertRaisesRegex(quick.Stop, "lock"):
            quick.prepare(WINDOWS, None)
        self.assertFalse(self.modules.exists())

    def test_existing_install_is_untouched(self):
        self.seed()
        self.modules.mkdir()
        (self.modules / "keep").write_bytes(b"existing")
        before = snapshot(self.modules)
        with self.assertRaisesRegex(quick.Stop, "Existing installation"):
            quick.prepare(WINDOWS, None)
        self.assertEqual(snapshot(self.modules), before)

    def test_recheck_cache_binding_and_unexpected_files(self):
        self.seed()
        quick.prepare(WINDOWS, self.cache)
        for path in [next(self.modules.rglob("*.tgz")), next(self.modules.rglob("*.node"))]:
            original = path.read_bytes()
            path.write_bytes(b"changed")
            with self.assertRaises(quick.Stop):
                quick.prepare(WINDOWS, None)
            path.write_bytes(original)
        (self.modules / "@resvg/resvg-js.js").write_bytes(b"extra")
        with self.assertRaisesRegex(quick.Stop, "Unexpected"):
            quick.prepare(WINDOWS, True)

    def test_launch_checks_environment_and_cleans_up_on_stop(self):
        flags = SimpleNamespace(isolated=False)
        runtime = SimpleNamespace(flags=flags, version_info=(3, 11), path=[])
        start = Mock()
        start.endpoint.side_effect = ValueError("Node unavailable")
        self.enterContext(patch.object(quick, "sys", runtime))
        self.enterContext(patch.dict(sys.modules, {"start": start}))
        self.enterContext(patch.object(sys, "argv", ["quick.py", "--offline"]))
        with self.assertRaisesRegex(quick.Stop, "python -I"):
            quick.main()
        flags.isolated = True
        runtime.version_info = (3, 10)
        with self.assertRaisesRegex(quick.Stop, "3.11"):
            quick.main()
        runtime.version_info = (3, 11)
        with self.assertRaisesRegex(quick.Stop, "Node unavailable"):
            quick.main()
        start.endpoint.side_effect = None
        start.endpoint.return_value = ("node", None)
        start.server.ASSETS = ["/absent.html"]
        with self.assertRaisesRegex(quick.Stop, "Missing studio files"):
            quick.main()
        start.server.ASSETS = ["/index.html"]
        start.run.side_effect = KeyboardInterrupt
        with patch.object(quick, "target", return_value=WINDOWS), patch.object(quick, "prepare") as prepare:
            with self.assertRaises(KeyboardInterrupt):
                quick.main()
            prepare.assert_called_once_with(WINDOWS, True)
            self.assertFalse(start.run.call_args.args[0].data.exists())

    def test_conflicting_modes(self):
        for option in ("--offline", "--check"):
            with patch.object(sys, "argv", ["quick.py", option, "--public"]), redirect_stderr(io.StringIO()):
                with self.assertRaises(SystemExit) as stopped:
                    quick.main()
            self.assertEqual(stopped.exception.code, 2)


if __name__ == "__main__":
    unittest.main()

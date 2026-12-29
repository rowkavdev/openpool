"""Offline frame, cache and snapshot tests. No listener or Node installation required."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
import os
import struct
import sys
import tempfile
import threading
import unittest
import zlib

import server as s
from test_server import CARD, CORE, DEV, Fixture

RECORD = s.encode(CORE)
KEYS = [(RECORD, layout, theme, "svg") for layout in ("wide", "compact")
        for theme in ("light", "dark", "mono")]


def svg(record, layout, theme, fmt):
    w, h = s.SIZES[layout]
    label = s.decode(record)["slug"] + " " + theme
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}">'
            f'<title>{label}</title></svg>').encode()


def frame(key, image=None):
    record, *style = key
    if image is None:
        image = svg(*key)
    digest = sha256(b"\0".join([record, ":".join(style).encode(), image])).digest()
    return struct.pack(">I", len(image)) + digest + image


def batch(keys):
    return s.render_batch(None, None, keys)


class Batch(unittest.TestCase):
    def test_wrong_record_order_length_and_content_are_atomic(self):
        a, b = KEYS[:2]
        first, second = frame(a), frame(b)
        good = first + second
        cache = s.Cards(svg, batch)
        cache.get(KEYS[-1])
        prior = (cache.entries.copy(), cache.size)
        for bad in (b"", first, first+second[:15], good[:-1], good+b"x", second+first,
                    first+first, first+frame((s.encode(DEV), *b[1:])),
                    first+frame(b, b""), first+frame(b, b"x"*(s.IMAGE_LIMIT+1)),
                    first+frame(b, svg(*KEYS[3])), first+frame(b, svg(*b).replace(b"title", b"script")),
                    good[:-1]+b"!", first+struct.pack(">I", 2**32-1)+second[4:]):
            with patch.object(s, "_invoke", return_value=bad), self.assertRaises(ValueError):
                cache.many([KEYS[-1], a, b])
            self.assertEqual((cache.entries, cache.size), prior)
        with patch.object(s, "_invoke", return_value=good):
            self.assertEqual(cache.many([a, b]), [svg(*a), svg(*b)])

    def test_bad_png_crc_even_with_correct_frame_digest(self):
        def chunk(tag, body):
            return struct.pack(">I", len(body)) + tag + body + struct.pack(">I", zlib.crc32(tag+body))
        png = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 256, 40, 8, 0, 0, 0, 0))
               + chunk(b"IDAT", zlib.compress(bytes(257*40))) + chunk(b"IEND", b""))
        a, b = [(RECORD, "badge", theme, "png") for theme in ("dark", "light")]
        cache = s.Cards(None, batch)
        with patch.object(s, "_invoke", return_value=frame(a, png)+frame(b, png[:-1]+b"x")):
            with self.assertRaises(ValueError):
                cache.many([a, b])
        self.assertEqual((len(cache.entries), cache.size), (0, 0))
        with patch.object(s, "_invoke", return_value=frame(a, png)+frame(b, png)):
            self.assertEqual(cache.many([a, b]), [png, png])

    def test_reject_before_spawn(self):
        a = KEYS[0]
        with patch.object(s.subprocess, "Popen", side_effect=AssertionError):
            for keys in ([], [a], KEYS+[a], [a, a], [a, (s.encode(DEV), *a[1:])],
                         [a, (RECORD, "wide", "dark", "png")], [a, (RECORD, "wide", "../", "svg")],
                         [(b"x"*4097, *k[1:]) for k in KEYS]):
                with self.assertRaises(ValueError):
                    batch(keys)

    def test_real_child_bounds_and_environment(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        stub = Path(tmp)/"renderer.py"
        env = {"NODE_OPTIONS":"synthetic", "OPENPOOL_SEARCH_AUTHORIZATION":"synthetic"}
        if os.name == "nt":
            env["SystemRoot"] = os.environ["SystemRoot"]
        stub.write_text("""import os, sys
if 'NODE_OPTIONS' in os.environ or 'OPENPOOL_SEARCH_AUTHORIZATION' in os.environ:
    raise SystemExit(1)
if sys.argv[1:] != ['--batch-v1', 'wide:light:svg', 'wide:dark:svg']:
    raise SystemExit(2)
if sys.stdin.buffer.read() != %r:
    raise SystemExit(3)
sys.stdout.buffer.write(%r)
""" % (RECORD, frame(KEYS[0])+frame(KEYS[1])))
        with patch.object(s.os, "environ", env):
            self.assertEqual(s.render_batch(sys.executable, stub, KEYS[:2]), [svg(*k) for k in KEYS[:2]])
        for source in ("import time; time.sleep(10)", "import sys;sys.stdout.buffer.write(b'x'*2200000)",
                       "import sys;sys.stdout.buffer.write(%r);sys.exit(1)" % (frame(KEYS[0])+frame(KEYS[1]))):
            stub.write_text(source)
            with self.assertRaises((ValueError, OSError)):
                s.render_batch(sys.executable, stub, KEYS[:2], timeout=1)

    def test_only_misses_and_lru_byte_bound(self):
        batches = []

        def fill(keys):
            batches.append(keys)
            return [svg(*key) for key in keys]

        cache = s.Cards(svg, fill)
        cache.get(KEYS[1])
        images = cache.many(KEYS)
        self.assertEqual(batches, [[k for k in KEYS if k != KEYS[1]]])
        self.assertEqual(cache.many(KEYS), images)
        cache.size -= len(cache.entries.pop(KEYS[-1]))
        self.assertEqual(cache.many(KEYS), images)
        self.assertEqual(len(batches), 1)
        big = s.Cards(None, lambda keys: [bytes(s.IMAGE_LIMIT) for key in keys])
        for _ in range(2):
            self.assertEqual(len(big.many(KEYS)), 6)
            self.assertEqual(list(big.entries), KEYS[-4:])
            self.assertEqual(big.size, 4*1024*1024)

    def test_concurrent_kits_share_only_identical_misses(self):
        barrier = threading.Barrier(6)
        batches = []

        def fill(keys):
            batches.append(keys)
            return [svg(*k) for k in keys]

        cache = s.Cards(svg, fill)
        records = [RECORD, s.encode(DEV)] * 3

        def get(record):
            barrier.wait(timeout=5)
            return s.readme_kit(cache, record, "wide", "mono", "svg", True, refreshable=True)

        with ThreadPoolExecutor(max_workers=6) as pool:
            results = list(pool.map(get, records))
        self.assertCountEqual([keys[0][0] for keys in batches], records[:2])
        for record, data in zip(records, results):
            expected = s.readme_kit(s.Cards(svg), record, "wide", "mono", "svg", True, refreshable=True)
            self.assertEqual(data, expected)

    def test_pinned_export_during_change_or_withdrawal(self):
        for replacement in (dict(CORE, available=7), None):
            started, release = threading.Event(), threading.Event()
            db = Fixture()
            db.directory = SimpleNamespace(mode="fixture")

            def fill(keys):
                started.set()
                self.assertTrue(release.wait(5))
                return [svg(*k) for k in keys]

            app = s.Gateway(db, Path(__file__).resolve().parents[1]/"site", svg, batch=fill)
            env = dict(REQUEST_METHOD="GET", PATH_INFO=CARD+".zip", QUERY_STRING="layout=wide&theme=mono",
                       HTTP_HOST="127.0.0.1:1", SERVER_PORT="1", REMOTE_ADDR="127.0.0.1",
                       HTTP_SEC_FETCH_SITE="same-origin", HTTP_X_OPENPOOL_KIT="v1.refresh.fixture",
                       HTTP_X_OPENPOOL_SNAPSHOT=sha256(RECORD).hexdigest())

            def get():
                result = []
                body = b"".join(app(env, lambda status, headers: result.append((int(status[:3]), dict(headers)))))
                return (*result[0], body)

            with ThreadPoolExecutor(max_workers=2) as pool:
                old = pool.submit(get)
                self.assertTrue(started.wait(5))
                db.row = replacement
                later = pool.submit(get)
                release.set()
                for future in (old, later):
                    status, headers, body = future.result(timeout=5)
                    self.assertEqual(status, 409 if replacement else 404)
                    self.assertNotIn("X-OpenPool-Kit", headers)
                    self.assertFalse(body.startswith(b"PK"))

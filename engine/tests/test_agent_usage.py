"""Local synthetic fixtures only. Run from engine with unittest discovery."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, redirect_stderr, redirect_stdout
import io
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from agentkit import usage as u

EXAMPLES = Path(__file__).resolve().parents[2] / "examples" / "usage"


def sample(source="codex-cli"):
    return u.decode((EXAMPLES / (source + ".json")).read_bytes())


class UsageTests(unittest.TestCase):
    def setUp(self):
        self.db = Path(self.enterContext(tempfile.TemporaryDirectory())) / "counts #1.sqlite"

    def test_fixtures_and_subsets(self):
        for source, expected in [
            ("codex-cli", (1000, 200, 1200, 750, 10, 100)),
            ("codex-app", (300, 90, 390, 100, None, 0)),
            ("openai-responses", (800, 100, 900, 300, 0, 60)),
            ("anthropic-messages", (600, 50, 650, 300, 100, None)),
        ]:
            row = u.normalize(sample(source))
            self.assertEqual(tuple(row[k] for k in u.COUNTS), expected)
            self.assertEqual(row["source"], source)
            self.assertNotIn("usage", row)

    def test_all_cache_and_reasoning_share_the_same_total(self):
        for i in range(16):
            for j in range(16 - i):
                row = u.normalize(dict(sample(), usage=dict(input_tokens=15, output_tokens=15,
                    cached_input_tokens=i, cache_write_input_tokens=j, reasoning_output_tokens=i+j)))
                self.assertEqual(row["total"], 30)

    def test_missing_detail_and_zero(self):
        env = sample("openai-responses")
        env["usage"].pop("output_tokens_details")
        env["usage"]["input_tokens_details"] = None
        env["effort"] = None
        row = u.normalize(env)
        for key in ("cached", "reasoning", "cache_write", "effort"):
            self.assertIsNone(row[key])
        self.assertEqual(u.normalize(sample("codex-app"))["reasoning"], 0)

    def test_responses_cache_lifetime_breakdown(self):
        env = sample("openai-responses")
        detail = env["usage"]["input_tokens_details"]
        detail.update(cache_write_tokens=20, cache_write_tokens_details=dict(ttl_12h_tokens=8, ttl_30m_tokens=12))
        self.assertEqual(u.normalize(env)["total"], 900)
        detail["cache_write_tokens"] = 21
        self.assertRaises(u.UsageError, u.normalize, env)

    def test_wrong_shape_or_inconsistent_counters(self):
        for source, key, value in [
            ("codex-cli", "output_tokens", True), ("codex-cli", "input_tokens", 2.5),
            ("codex-cli", "cached_input_tokens", -1), ("codex-cli", "cache_write_input_tokens", 251),
            ("codex-cli", "reasoning_output_tokens", 201), ("codex-cli", "input_tokens", u.LIMIT),
            ("codex-app", "totalTokens", 0), ("codex-app", "total", {}),
            ("codex-app", "cachedInputTokens", None), ("openai-responses", "total_tokens", "900"),
            ("openai-responses", "input_tokens_details", {"text": "extra"}),
            ("openai-responses", "output_tokens_details", []),
            ("anthropic-messages", "cache_creation_input_tokens", None),
            ("anthropic-messages", "thinking", 300),
        ]:
            env = sample(source)
            env["usage"][key] = value
            self.assertRaises(u.UsageError, u.record, self.db, env)
        env = sample("anthropic-messages")
        del env["usage"]["cache_read_input_tokens"]
        self.assertRaises(u.UsageError, u.record, self.db, env)
        self.assertFalse(self.db.exists())

    def test_metadata(self):
        for key, value in [
            ("source", "other"), ("source", []), ("model", "a model"), ("model", "a"*97),
            ("run_id", "x"*65), ("run_id", "../x"), ("effort", "urgent"), ("effort", 2),
            ("ended_at", "2025-02-29T00:00:00Z"), ("ended_at", "2026-01-01"),
            ("issue", "example/core#0"), ("issue", "https://example.invalid/#1"),
            ("issue", "example/..#3"), ("issue", "example/core#1\n"), ("issue", ["x"]),
            ("prompt", "extra"), ("provider", "other"), ("output", []),
        ]:
            self.assertRaises(u.UsageError, u.normalize, dict(sample(), **{key:value}))
        self.assertIsNone(u.normalize(dict(sample(), issue=None))["issue"])

    def test_strict_decoder(self):
        for data in (b'{"k":1,"k":2}', b'{"a":{"q":0,"q":0}}', b'{"k":1e0}', b'{"k":NaN}',
                     b'{}\n{}', b"\xff", b"[]", b" "*u.MAX_BYTES+b"{}", b"["*2000+b"]"*2000):
            self.assertRaises(u.UsageError, u.decode, data)

    def test_idempotent_and_immutable(self):
        self.assertEqual(u.record(self.db, sample()), "recorded")
        self.assertEqual(u.record(self.db, dict(sample(), issue="EXAMPLE/CORE#7")), "duplicate")
        for change in (dict(issue=None), dict(effort="low"), dict(model="other"),
                       dict(usage=dict(sample()["usage"], input_tokens=1100))):
            with self.assertRaisesRegex(u.UsageError, "run_conflict"):
                u.record(self.db, dict(sample(), **change))
        self.assertEqual(u.summary(self.db)["counts"]["total"], 1200)

    def test_concurrent_first_insert(self):
        with ThreadPoolExecutor(max_workers=6) as pool:
            results = list(pool.map(lambda _: u.record(self.db, sample()), range(12)))
        self.assertEqual(results.count("recorded"), 1)
        self.assertEqual(results.count("duplicate"), 11)
        self.assertEqual(u.summary(self.db)["runs"], 1)
        if os.name == "posix":
            self.assertEqual(self.db.stat().st_mode & 0o077, 0)

    def test_partial_coverage_and_privacy(self):
        for name in u.PROVIDERS:
            u.record(self.db, sample(name))
        report = u.summary(self.db, budget=4000, reserved=250)
        self.assertEqual(report["counts"]["total"], 3140)
        self.assertEqual(report["remaining"], 610)
        self.assertEqual(report["counts"]["cached"], 1450)
        self.assertIsNone(report["counts"]["reasoning"])
        self.assertEqual(report["known"]["reasoning"], 160)
        self.assertEqual(report["coverage"]["reasoning"], 3)
        self.assertNotIn("example", str(report))
        grouped = u.summary(self.db, by_model=True)["by_model"]
        self.assertEqual(len(grouped), 4)
        self.assertEqual({g["provider"] for g in grouped}, {"codex", "openai", "anthropic"})
        self.assertEqual({g["effort"] for g in grouped}, {"low", "medium", "high", None})

    def test_issue_and_half_open_dates(self):
        for name in u.PROVIDERS:
            u.record(self.db, sample(name))
        r = u.summary(self.db, issue="EXAMPLE/core#7", since="2026-01-02T10:00:00Z",
                      until="2026-01-04T10:00:00Z", budget=950, reserved=100)
        self.assertEqual((r["runs"], r["counts"]["total"], r["remaining"], r["over_by"]), (1, 900, 0, 50))
        self.assertEqual(r["first"], r["last"])
        empty = u.summary(self.db, issue="example/core#88")
        self.assertEqual(empty["runs"], 0)
        self.assertIsNone(empty["remaining"])
        self.assertIsNone(empty["first"])

    def test_boundaries(self):
        self.assertRaises(u.UsageError, u.summary, self.db)
        self.assertFalse(self.db.exists())
        u.record(self.db, sample())
        for args in (dict(budget=False), dict(reserved=1), dict(budget=100, reserved=-1),
                     dict(since="2026-01-01T00:00:00Z", until="2026-01-01T00:00:00Z")):
            self.assertRaises(u.UsageError, u.summary, self.db, **args)
        self.assertEqual(u.summary(self.db, budget=0)["over_by"], 1200)

    def test_wrong_database(self):
        with closing(sqlite3.connect(self.db)) as db:
            db.execute("CREATE TABLE other(id INTEGER)")
        self.db.chmod(0o600)
        original = self.db.read_bytes()
        self.assertRaises(u.UsageError, u.record, self.db, sample())
        self.assertEqual(original, self.db.read_bytes())
        for bad in ("file:memory.sqlite", "//invalid/share.sqlite", ":memory:", "x.txt"):
            self.assertRaises(u.UsageError, u.record, bad, sample())

    def test_damaged_row(self):
        u.record(self.db, sample())
        with closing(sqlite3.connect(self.db)) as db:
            db.execute("UPDATE runs SET data='{}'")
            db.commit()
        self.assertRaises(u.UsageError, u.summary, self.db)

    def cli(self, args, data=b"", expected=0):
        with patch("sys.stdin", io.TextIOWrapper(io.BytesIO(data))), redirect_stdout(io.StringIO()) as out, \
                redirect_stderr(io.StringIO()) as err:
            self.assertEqual(u.main(args), expected)
        self.assertEqual(err.getvalue(), "")
        return json.loads(out.getvalue())

    def test_cli(self):
        data = json.dumps(sample()).encode()
        self.assertEqual(self.cli(["normalize"], data)["total"], 1200)
        self.assertFalse(self.db.exists())
        for status in ("recorded", "duplicate"):
            self.assertEqual(self.cli(["record", "--ledger", str(self.db)], data), {"status": status})
        r = self.cli(["summary", "--ledger", str(self.db), "--budget", "2000", "--reserved", "100"])
        self.assertEqual(r["remaining"], 700)

    def test_cli_initialize_preserves_prior_receipts(self):
        args = ["init", "--ledger", str(self.db)]
        self.assertEqual(self.cli(args), {"status": "ready"})
        self.assertEqual(u.summary(self.db)["runs"], 0)
        u.record(self.db, sample())
        self.assertEqual(self.cli(args), {"status": "ready"})
        self.assertEqual(u.summary(self.db)["counts"]["total"], 1200)

    def test_filtered_reports_cannot_represent_the_whole_ledger(self):
        u.record(self.db, sample())
        self.assertTrue(u.summary(self.db, by_model=True)["whole_ledger"])
        for values in ({"issue": "example/core#7"}, {"since": "2026-01-01T00:00:00Z"},
                       {"until": "2027-01-01T00:00:00Z"}):
            self.assertFalse(u.summary(self.db, **values)["whole_ledger"])

    def test_cli_does_not_echo_or_store_rejected_input(self):
        for args, data in [(["record", "--ledger", str(self.db)], json.dumps(dict(sample(), text="marker")).encode()),
                           (["normalize"], b"marker"), (["marker"], b""),
                           (["summary", "--ledger", "marker.sqlite", "--budget", "marker"], b"")]:
            result = self.cli(args, data, 2)
            self.assertNotIn("marker", str(result))
        self.assertFalse(self.db.exists())

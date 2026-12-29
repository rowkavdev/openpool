"""Opt-in project reports use only the shipped fictional receipts."""
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
import json
from pathlib import Path
import tempfile
import unittest

from agentkit import usage

EXAMPLES = Path(__file__).resolve().parents[2] / "examples" / "usage"


def example(name="codex-cli"):
    return usage.decode((EXAMPLES / (name + ".json")).read_bytes())


class ProjectReportTests(unittest.TestCase):
    def setUp(self):
        self.file = Path(self.enterContext(tempfile.TemporaryDirectory())) / "period.sqlite"
        usage.initialize(self.file)

    def export(self, *args):
        with redirect_stdout(StringIO()) as out, redirect_stderr(StringIO()) as warning:
            rc = usage.main(["summary", "--ledger", str(self.file), *args])
        return rc, json.loads(out.getvalue()), warning.getvalue()

    def test_opt_in_only(self):
        for name in usage.PROVIDERS:
            usage.record(self.file, example(name))
        for options in ([], ["--by-model"], ["--issue", "example/core#7"]):
            rc, raw, warning = self.export(*options)
            self.assertEqual((rc, warning), (0, ""))
            self.assertNotIn("example/core", json.dumps(raw))
            self.assertNotIn("by_issue", raw)
        rc, data, warning = self.export("--by-issue", "--budget", "4000", "--reserved", "250")
        self.assertEqual(rc, 0)
        self.assertIn("repository names", warning)
        self.assertNotIn("example/core", warning)
        parts = data.pop("by_issue")
        self.assertEqual(data, usage.summary(self.file, by_model=True, budget=4000, reserved=250))
        self.assertEqual(data["remaining"], 610)
        self.assertEqual(sum(p["known"]["total"] for p in parts if p["issue"] == "example/core#7"), 2750)
        for p in parts:
            self.assertEqual(set(p), {"issue", "group", "runs", "known", "coverage"})
            self.assertEqual(p["known"], data["by_model"][p["group"]]["known"])

    def test_no_filtered_or_implicit_opt_in(self):
        for key, value in (("--issue", "example/core#7"), ("--since", "2026-01-01T00:00:00Z"),
                           ("--until", "2027-01-01T00:00:00Z")):
            rc, raw, warning = self.export("--by-issue", key, value)
            self.assertEqual((rc, raw, warning), (2, {"error": "whole_ledger_required"}, ""))
        self.assertRaises(usage.UsageError, usage.summary, self.file, by_issue=1)
        self.assertEqual(self.export("--by-iss")[0], 2)

    def test_empty_duplicate_and_conflict(self):
        self.assertEqual(usage.summary(self.file, by_issue=True)["by_issue"], [])
        original = example()
        usage.record(self.file, original)
        self.assertEqual(usage.record(self.file, dict(original, issue="EXAMPLE/Core#7")), "duplicate")
        with self.assertRaisesRegex(usage.UsageError, "run_conflict"):
            usage.record(self.file, dict(original, issue=None))
        self.assertEqual(usage.summary(self.file, by_issue=True)["runs"], 1)

    def test_merged_null_issue_and_partial(self):
        for i, issue in enumerate((None, None, "example/other#1", "Example/OTHER#1")):
            row = dict(example(), run_id=f"r{i}", issue=issue)
            if i % 2:
                row["usage"].pop("reasoning_output_tokens")
            usage.record(self.file, row)
        data = usage.summary(self.file, by_issue=True)
        self.assertEqual(len(data["by_model"]), 1)
        self.assertEqual([p["issue"] for p in data["by_issue"]], [None, "example/other#1"])
        for part in data["by_issue"]:
            self.assertEqual((part["runs"], part["coverage"]["reasoning"], part["known"]["reasoning"]),
                             (2, 1, 100))

    def test_partition_limit_never_truncates(self):
        for i in range(251):
            usage.record(self.file, dict(example(), run_id=f"r{i}", issue=f"example/core#{i+1}"))
            if i == 249:
                self.assertEqual(len(usage.summary(self.file, by_issue=True)["by_issue"]), 250)
        self.assertEqual(self.export("--by-issue"), (2, {"error": "attribution_too_large"}, ""))
        self.assertEqual(usage.summary(self.file)["runs"], 251)

    def test_byte_limit_independent_of_partition_count(self):
        for i in range(190):
            usage.record(self.file, dict(example(), run_id=f"r{i}", model=f"example-{i}"+"m"*80,
                                         issue="example/"+"r"*98+f"#{i+1}"))
        self.assertEqual(self.export("--by-issue"), (2, {"error": "attribution_too_large"}, ""))
        self.assertEqual(usage.summary(self.file)["runs"], 190)

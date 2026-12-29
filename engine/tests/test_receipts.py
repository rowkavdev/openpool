"""Fictional counter shapes from the linked public types in docs/receipts.md."""
from functools import partial
from pathlib import Path
import tempfile
from types import MappingProxyType, SimpleNamespace
import unittest

from agentkit import usage
from agentkit.receipts import record_response


class Fields(SimpleNamespace):
    """Small attribute fixture. An adapter must never serialize an SDK object."""

    def model_dump(self):
        raise AssertionError

    def __repr__(self):
        raise AssertionError


def responses():
    return Fields(
        input_tokens=130, output_tokens=40, total_tokens=170,
        input_tokens_details=Fields(
            cached_tokens=70, cache_write_tokens=10,
            cache_write_tokens_details=Fields(ttl_12h_tokens=6, ttl_30m_tokens=4)),
        output_tokens_details=Fields(reasoning_tokens=22),
    )


def messages():
    return Fields(input_tokens=20, cache_read_input_tokens=90, cache_creation_input_tokens=10,
                  output_tokens=30, output_tokens_details=Fields(thinking_tokens=15),
                  cache_creation=Fields(ephemeral_1h_input_tokens=10, ephemeral_5m_input_tokens=0),
                  server_tool_use=Fields(web_search_requests=1), inference_geo="ignored-marker",
                  service_tier="standard", speed=None)


TURN = MappingProxyType(dict(input_tokens=110, cached_input_tokens=0,
                             output_tokens=40, reasoning_output_tokens=9))


class Receipts(unittest.TestCase):
    def setUp(self):
        self.path = Path(self.enterContext(tempfile.TemporaryDirectory())) / "receipts.sqlite"
        usage.initialize(self.path)
        self.meta = dict(ended_at="2026-01-04T13:20:11Z", issue="example/core#12",
                         model="example-a", effort="high")
        self.record = partial(record_response, self.path, run_id="call-1", source="openai-responses",
                              **self.meta)

    def test_completion_never_replaces_a_lost_or_empty_period(self):
        self.path.unlink()
        with self.assertRaises(usage.UsageError):
            self.record(usage=responses())
        self.assertFalse(self.path.exists())
        self.path.touch(mode=0o600)
        with self.assertRaises(usage.UsageError):
            self.record(usage=responses())
        self.assertEqual(self.path.stat().st_size, 0)

    def test_nested_response_matches_manual_import(self):
        self.assertEqual(self.record(usage=responses()), "recorded")
        manual = dict(input_tokens=130, output_tokens=40, total_tokens=170,
                      input_tokens_details=dict(cached_tokens=70, cache_write_tokens=10),
                      output_tokens_details=dict(reasoning_tokens=22))
        env = dict(self.meta, run_id="call-1", source="openai-responses", usage=manual)
        self.assertEqual(usage.record(self.path, env), "duplicate")
        report = usage.summary(self.path, issue="example/core#12", by_model=True)
        self.assertEqual(report["counts"], dict(input=130, output=40, total=170,
                                               cached=70, cache_write=10, reasoning=22))
        self.assertEqual(report["by_model"][0]["effort"], "high")

    def test_codex_mapping_retry_and_conflicts(self):
        deliver = partial(self.record, source="codex-cli", usage=TURN)
        self.assertEqual(deliver(), "recorded")
        self.assertEqual(deliver(), "duplicate")
        for change in (dict(issue=None), dict(effort="low"), dict(model="example-b"),
                       dict(ended_at="2026-01-05T00:00:00Z"), dict(usage=dict(TURN, output_tokens=41))):
            with self.assertRaisesRegex(usage.UsageError, "run_conflict"):
                deliver(**change)
        counts = usage.summary(self.path)["counts"]
        self.assertEqual(counts["total"], 150)
        self.assertEqual(counts["cached"], 0)
        self.assertIsNone(counts["cache_write"])

    def test_final_messages_input_and_output_are_inclusive_once(self):
        self.record(source="anthropic-messages", usage=messages(), effort=None)
        summary = usage.summary(self.path, by_model=True)
        self.assertEqual(summary["counts"], dict(input=120, output=30, cached=90,
                                                 cache_write=10, total=150, reasoning=None))
        self.assertIsNone(summary["by_model"][0]["effort"])
        self.assertNotIn(b"ignored-marker", self.path.read_bytes())

    def test_one_ledger_across_sources(self):
        self.record(usage=responses())
        self.record(usage=TURN, run_id="call-2", source="codex-cli")
        self.record(usage=messages(), run_id="call-3", source="anthropic-messages", issue=None)
        r = usage.summary(self.path, budget=600, reserved=50)
        self.assertEqual((r["runs"], r["counts"]["total"], r["remaining"]), (3, 470, 80))
        self.assertIsNone(r["counts"]["reasoning"])
        self.assertEqual((r["known"]["reasoning"], r["coverage"]["reasoning"]), (31, 2))
        self.assertEqual(usage.summary(self.path, issue=self.meta["issue"])["runs"], 2)

    def test_explicit_fields_distinguish_sdk_defaults_from_zero(self):
        obj = responses()
        obj.input_tokens_details = Fields(cached_tokens=0, cache_write_tokens=0,
                                          model_fields_set={"cached_tokens"})
        obj.output_tokens_details = Fields(reasoning_tokens=0, __fields_set__=set())
        self.record(usage=obj)
        counts = usage.summary(self.path)["counts"]
        self.assertEqual(counts["cached"], 0)
        self.assertIsNone(counts["cache_write"])
        self.assertIsNone(counts["reasoning"])

    def test_missing_cache_is_never_assumed_zero(self):
        self.path.unlink()
        for value in (None, False, -1, 1.5, "0"):
            obj = messages()
            obj.cache_read_input_tokens = value
            with self.assertRaises(usage.UsageError):
                self.record(source="anthropic-messages", usage=obj)
        obj = messages()
        obj.cache_creation_input_tokens = 0
        obj.model_fields_set = {"input_tokens", "output_tokens", "cache_read_input_tokens"}
        with self.assertRaises(usage.UsageError):
            self.record(source="anthropic-messages", usage=obj)
        self.assertFalse(self.path.exists())

    def test_invalid_or_ambiguous_inputs_never_open_a_ledger(self):
        self.path.unlink()
        bad_ttl, bad_reason, typo = responses(), responses(), responses()
        bad_ttl.input_tokens_details.cache_write_tokens_details.ttl_12h_tokens = 8
        bad_reason.output_tokens_details.reasoning_tokens = 41
        typo.output_tokens_details = Fields(reasoning_token=1)
        for value in (bad_ttl, bad_reason, typo, None, messages(), TURN,
                      Fields(usage=responses(), output="ignored-marker"),
                      dict(input_tokens=2, output_tokens=1, total_tokens=4),
                      dict(input_tokens=2, output_tokens=1, total_tokens=3, prompt="ignored-marker")):
            with self.assertRaisesRegex(usage.UsageError, "^invalid_usage$"):
                self.record(usage=value)
        for source, value in [
            ("codex-cli", {"type":"turn.completed", "usage":TURN}),
            ("codex-cli", dict(input_tokens=20, output_tokens=12)),
            ("codex-cli", dict(TURN, cached_input_tokens=111)),
            ("codex-app", {"last":TURN, "total":TURN}),
            ("anthropic-messages", responses()),
        ]:
            with self.assertRaises(usage.UsageError):
                self.record(source=source, usage=value)
        self.assertFalse(self.path.exists())

    def test_unselected_fields_never_read_and_accessor_errors_are_redacted(self):
        class Guard:
            model_fields_set = {"input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens",
                                "output_tokens", "inference_geo"}
            input_tokens = 10
            output_tokens = 0
            cache_creation_input_tokens = cache_read_input_tokens = 0

            @property
            def inference_geo(self):
                raise AssertionError("must not read")

        class Broken(Guard):
            @property
            def input_tokens(self):
                raise RuntimeError("ignored-marker")

        deliver = partial(self.record, source="anthropic-messages")
        with self.assertRaisesRegex(usage.UsageError, "^invalid_usage$") as error:
            deliver(usage=Broken())
        self.assertIsNone(error.exception.__context__)
        self.assertEqual(deliver(usage=Guard()), "recorded")

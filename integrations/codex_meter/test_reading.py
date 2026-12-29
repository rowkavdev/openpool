"""Synthetic provider data only. Runs with the Python standard library."""
from copy import deepcopy
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
from reading import to_reading


NOW = 1800000000
ACCOUNT = "fixture-account"


def raw(value):
    return json.dumps(value).encode()


def example(at=NOW):
    session = dict(windowDurationMins=300, usedPercent=0, resetsAt=at+600)
    weekly = dict(windowDurationMins=10080, usedPercent=61, resetsAt=at+800)
    bucket = dict(limitId="codex", limitName=None, normalModelSlug=None,
                  primary=session, secondary=weekly, credits=None, individualLimit=None,
                  spendControlReached=False, planType="plus", rateLimitReachedType=None)
    # Mirror changes by default. Split the two copies for disagreement checks.
    data = dict(ordinaryUsageAllowed=True, rateLimits=bucket, rateLimitsByLimitId={"codex": bucket},
                accountId=ACCOUNT, rateLimitResetCredits=None, rateLimitUpsell=None)
    limits = dict(limit=4000, reserved=250, allowed=True, expiresAt=at+600, windows={
        "weekly": dict(ceiling=65, resetsAt=at+800), "session": dict(ceiling=80, resetsAt=at+600)})
    return data, limits


class Mapping(unittest.TestCase):
    def setUp(self):
        self.data, self.limits = example()
        self.bucket = self.data["rateLimits"]
        self.session, self.weekly = self.bucket["primary"], self.bucket["secondary"]

    def read(self, **changes):
        options = dict(response=raw(self.data), observed_at=NOW, now=NOW+10, account_id=ACCOUNT,
                       plan_type="plus", allowance=raw(self.limits))
        return to_reading(**{**options, **changes})

    def rejects(self, target, key, *values):
        for value in values:
            with self.subTest(key=key, value=value), patch.dict(target, {key: value}):
                self.assertIsNone(self.read())

    def test_true_time_zero_and_no_private_fields_or_io(self):
        with patch("builtins.open", side_effect=AssertionError), patch("socket.socket", side_effect=AssertionError):
            self.assertEqual(self.read(now=NOW+120), dict(
                observedAt=NOW, allowed=True, complete=True, windows={
                    "weekly": dict(used=61, resetsAt=NOW+800),
                    "session": dict(used=0, resetsAt=NOW+600)}))

    def test_order_by_duration_and_exact_weekly_only(self):
        expected = self.read()
        self.bucket.update(primary=self.weekly, secondary=self.session)
        self.assertEqual(self.read(), expected)
        self.bucket["secondary"] = None
        self.assertIsNone(self.read())
        del self.limits["windows"]["session"]
        self.assertEqual(self.read()["windows"], {"weekly": {"used": 61, "resetsAt": NOW+800}})
        self.bucket["secondary"] = self.session
        self.assertIsNone(self.read())  # Extra real constraint must never disappear.
        self.bucket.update(primary=self.session, secondary=None)
        self.limits["windows"] = {"session": dict(ceiling=80, resetsAt=NOW+600)}
        self.assertIsNone(self.read())

    def test_every_field_required_and_additions_rejected(self):
        for target in (self.data, self.bucket, self.weekly, self.session, self.limits,
                       self.limits["windows"], self.limits["windows"]["session"]):
            self.rejects(target, "serviceTier", "priority")
            for key in list(target):
                with self.subTest(missing=key), patch.dict(target):
                    del target[key]
                    self.assertIsNone(self.read())

    def test_extra_pools_and_mismatched_mirrors(self):
        self.rejects(self.data, "rateLimitsByLimitId", None, {}, {"other": self.bucket},
                     {"codex": self.bucket, "another": self.bucket})
        other = deepcopy(self.bucket)
        self.data["rateLimits"] = other
        self.rejects(other, "spendControlReached", 0, True)
        self.rejects(other["primary"], "usedPercent", False, 1)
        self.rejects(other["secondary"], "resetsAt", NOW+801)
        other.update(primary=self.weekly, secondary=self.session)
        self.assertIsNone(self.read())

    def test_no_model_alias_credit_fallback_or_ambiguous_status(self):
        self.rejects(self.data, "ordinaryUsageAllowed", None, 1)
        self.rejects(self.data, "rateLimitUpsell", {}, {"details": "unused"})
        self.rejects(self.data, "rateLimitResetCredits", {}, dict(availableCount=0, credits=None),
                     dict(availableCount=False, credits=[]), dict(availableCount=1, credits=[]),
                     dict(availableCount=0, credits=[{}]))
        self.data["rateLimitResetCredits"] = dict(availableCount=0, credits=[])
        self.assertTrue(self.read()["allowed"])
        self.rejects(self.bucket, "limitId", None, "other")
        self.rejects(self.bucket, "limitName", "other")
        self.rejects(self.bucket, "spendControlReached", None, True, 0)
        self.rejects(self.bucket, "rateLimitReachedType", "rate_limit_reached")
        self.rejects(self.bucket, "credits", dict(unlimited=False, hasCredits=True, balance="1"))
        self.rejects(self.bucket, "individualLimit", {"limit": "unlimited"})
        self.rejects(self.bucket, "normalModelSlug", "alternate")

    def test_inactive_credits_do_not_change_the_reading_or_its_age(self):
        expected = self.read(now=NOW+120)
        for balance in (None, "0", "0.0", "0.00", "0.00000000"):
            with self.subTest(balance=balance):
                self.bucket["credits"] = dict(hasCredits=False, unlimited=False, balance=balance)
                self.assertEqual(self.read(now=NOW+120), expected)
                self.assertIsNone(self.read(now=NOW+121))
                self.assertIsNone(self.read(observed_at=NOW+11))
                with patch.dict(self.data, ordinaryUsageAllowed=False):
                    self.assertFalse(self.read()["allowed"])
                with patch.dict(self.weekly, usedPercent=65):
                    self.assertFalse(self.read()["allowed"])

    def test_reject_inexact_or_ambiguous_credit_balances(self):
        credits = self.bucket["credits"] = dict(hasCredits=False, unlimited=False, balance="0")
        self.rejects(credits, "balance", 0, 0.0, False, True, 1, [], {}, "", " ", "00", "00.00",
                     " 0", "0 ", "0.00\n", "\t0", "+0", "-0", "-0.0", "1", "-1", "0.01",
                     "0." + "0"*500 + "1", "1e-9999", "0e0", "NaN", "Infinity", "-Infinity",
                     ".0", "0.", "0,00", "0_0", "0x0", "０", "0.٠", "0\x00")

    def test_inactive_credits_require_exact_shape_flags_and_mirror(self):
        credits = self.bucket["credits"] = dict(hasCredits=False, unlimited=False, balance="0")
        self.rejects(self.bucket, "credits", False, 0, "0", [], {})
        for key in credits:
            with patch.dict(credits):
                del credits[key]
                self.assertIsNone(self.read())
        self.rejects(credits, "other", None)
        for flag in ("hasCredits", "unlimited"):
            self.rejects(credits, flag, True, None, 0, 1, "false", [], {})
        duplicate = raw(self.data).replace(b'"balance": "0"', b'"balance":"1","balance":"0"')
        self.assertIsNone(self.read(response=duplicate))
        self.data["rateLimits"] = deepcopy(self.bucket)
        self.rejects(self.data["rateLimits"]["credits"], "balance", None, "0.00", "1")
        self.rejects(self.data["rateLimits"]["credits"], "hasCredits", 0)

    def test_host_pins_account_and_plan(self):
        self.rejects(self.data, "accountId", None, "", "other")
        self.assertIsNone(self.read(account_id="other"))
        self.assertIsNone(self.read(plan_type="pro"))
        for account in (None, "", " ", "contains space", "x"*257):
            with patch.dict(self.data, accountId=account):
                self.assertIsNone(self.read(account_id=account))
        for tier in ("unknown", "enterprise", "team", None):
            self.bucket["planType"] = tier
            self.assertIsNone(self.read(plan_type=tier))
        self.bucket["planType"] = "pro"
        self.assertTrue(self.read(plan_type="pro")["allowed"])

    def test_time_units_and_resets(self):
        for stamp in (None, True, 0, NOW+11, NOW-111, NOW*1000):
            self.assertIsNone(self.read(observed_at=stamp))
        self.assertIsNone(self.read(now=NOW+121))
        self.assertIsNone(self.read(now=False))
        self.rejects(self.limits, "expiresAt", NOW+10, NOW+601)
        self.rejects(self.bucket, "primary", None, self.weekly)
        self.rejects(self.session, "windowDurationMins", None, False, 0, 299, 300.0, 10080)
        self.rejects(self.session, "resetsAt", None, True, NOW, NOW+601)
        self.rejects(self.session, "usedPercent", None, True, 0.0, -1, 101)
        for window, name in ((self.session, "session"), (self.weekly, "weekly")):
            rule = self.limits["windows"][name]
            rule["resetsAt"] = window["resetsAt"] = NOW + 60*window["windowDurationMins"]
            self.assertTrue(self.read()["allowed"])
            rule["resetsAt"] = window["resetsAt"] = rule["resetsAt"] + 1
            self.assertIsNone(self.read())
            rule["resetsAt"] = window["resetsAt"] = rule["resetsAt"] - 1

    def test_allowance_shape_and_limits(self):
        self.rejects(self.limits, "windows", None, {})
        self.rejects(self.limits, "limit", True, 0, 250, 10_000_001)
        self.rejects(self.limits, "reserved", False, -1, 4000)
        self.rejects(self.limits, "allowed", False, 1)
        self.rejects(self.limits["windows"]["weekly"], "ceiling", True, None, 0, 101)
        self.rejects(self.limits["windows"]["weekly"], "resetsAt", NOW+801)
        self.rejects(self.limits["windows"], "daily", {"ceiling": 50, "resetsAt": NOW+700})

    def test_keep_real_counters_on_denial_or_ceiling(self):
        self.data["ordinaryUsageAllowed"] = False
        self.assertFalse(self.read()["allowed"])
        self.data["ordinaryUsageAllowed"] = True
        for row, key, cap in ((self.session, "session", 80), (self.weekly, "weekly", 65)):
            for used in (cap-1, cap, 100):
                with patch.dict(row, usedPercent=used):
                    actual = self.read()
                    self.assertEqual(actual["allowed"], used < cap)
                    self.assertEqual(actual["windows"][key]["used"], used)

    def test_every_integer_ceiling_in_both_windows(self):
        for window, key in ((self.session, "session"), (self.weekly, "weekly")):
            rule = self.limits["windows"][key]
            for ceiling in range(1, 101):
                rule["ceiling"] = ceiling
                for used in range(101):
                    window["usedPercent"] = used
                    actual = self.read()
                    self.assertEqual(actual["allowed"], used < ceiling, (key, ceiling, used))
                    self.assertEqual(actual["windows"][key]["used"], used)
            window["usedPercent"] = 0

    def test_only_bounded_utf8_result_bytes(self):
        source = raw(self.data)
        for bad in (self.data, source.decode(), b"", b"\xff", b"["*2000+b"]"*2000,
                    raw({"result": self.data}), raw({"rateLimits": self.bucket}),
                    b'{"ordinaryUsageAllowed":false,' + source[1:],
                    source.replace(b'"usedPercent": 0', b'"usedPercent": NaN'),
                    source + b"{}", source.ljust(65537)):
            self.assertIsNone(self.read(response=bad))
        self.assertIsNone(self.read(allowance=b'{"allowed":false,' + raw(self.limits)[1:]))
        self.assertTrue(self.read(response=source.ljust(65536))["allowed"])


if __name__ == "__main__":
    unittest.main()

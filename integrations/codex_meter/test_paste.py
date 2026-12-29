"""Fictional readings and in-memory streams only."""
import io
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import paste
from test_reading import ACCOUNT, NOW, example, raw


class PasteTests(unittest.TestCase):
    def setUp(self):
        self.data, self.rules = example()
        self.pool = self.data["rateLimits"]
        self.week, self.session = self.pool["secondary"], self.pool["primary"]
        self.week["usedPercent"], self.session["usedPercent"] = 81, 32
        self.clock = self.enterContext(patch.object(paste.time, "time_ns", return_value=NOW * 10**9))
        self.pins = dict(observed_at=NOW, account_id=ACCOUNT, plan_type="plus")

    def encode(self, **changes):
        return paste.to_paste(raw(self.data), **{**self.pins, **changes})

    def test_exact_output_in_both_orders_and_explicit_absence(self):
        expected = ('{"openpool":1,"kind":"codex-windows","observedAt":%d,"windows":['
                    '{"minutes":10080,"used":81,"resetAt":%d},'
                    '{"minutes":300,"used":32,"resetAt":%d}]}' % (NOW, NOW+800, NOW+600)).encode()
        self.assertEqual(self.encode(), expected)
        self.pool.update(primary=self.week, secondary=self.session)
        self.assertEqual(self.encode(), expected)
        self.pool["secondary"] = None
        self.assertEqual(self.encode(), expected.split(b"},{")[0]+b"}]}")
        del self.pool["secondary"]
        self.assertRaises(paste.Unavailable, self.encode)

    def test_known_zero_full_and_inactive_credits(self):
        self.pool.update(planType="pro", credits=dict(hasCredits=False, unlimited=False, balance="0.00"))
        self.week["usedPercent"], self.session["usedPercent"] = 100, 0
        result = json.loads(self.encode(plan_type="pro"))
        self.assertEqual([w["used"] for w in result["windows"]], [100, 0])

    def test_no_unknown_or_denied_state_is_silently_redacted(self):
        for target, key, values in [
            (self.data, "ordinaryUsageAllowed", [None, False, 1]),
            (self.data, "accountId", [None, "different"]),
            (self.pool, "planType", [None, "pro", "unknown"]),
            (self.pool, "spendControlReached", [None, True, 0]),
            (self.pool, "normalModelSlug", ["other"]),
            (self.pool, "credits", [dict(hasCredits=True, unlimited=False, balance="1")]),
            (self.pool, "primary", [None, self.week]),
            (self.pool, "secondary", [None, self.session]),
            (self.session, "windowDurationMins", [None, 301]),
            (self.session, "usedPercent", [None, False, 32.0, -1, 101]),
            (self.week, "resetsAt", [None, NOW, NOW+604801, NOW*1000]),
            (self.session, "resetsAt", [None, NOW+18001]),
        ]:
            for value in values:
                with self.subTest(key=key, value=value), patch.dict(target, {key:value}):
                    self.assertRaises(paste.Unavailable, self.encode)

    def test_reject_extra_pool_and_mirror_disagreement(self):
        with patch.dict(self.data["rateLimitsByLimitId"], other=self.pool):
            self.assertRaises(paste.Unavailable, self.encode)
        self.data["rateLimits"] = json.loads(raw(self.pool))
        self.week["resetsAt"] += 1
        self.assertRaises(paste.Unavailable, self.encode)

    def test_age_and_reset_boundaries_during_conversion(self):
        for t in (None, True, str(NOW), float(NOW), NOW*1000, NOW+1):
            self.assertRaises(paste.Unavailable, self.encode, observed_at=t)
        self.clock.return_value = (NOW+120)*10**9 - 1
        self.assertEqual(json.loads(self.encode())["observedAt"], NOW)
        for end, error in [(120, "Stale"), (-1, "backwards"), (600, "reset")]:
            self.clock.side_effect = [NOW*10**9, (NOW+end)*10**9]
            self.assertRaisesRegex(paste.Unavailable, error, self.encode)
        self.session["resetsAt"] = NOW+1
        self.clock.side_effect = [NOW*10**9, (NOW+1)*10**9]
        self.assertRaisesRegex(paste.Unavailable, "reset", self.encode)

    def test_human_display_cannot_replace_guard(self):
        def guard(response):
            return paste.reading.to_reading(response, now=NOW, allowance=raw(self.rules), **self.pins)
        self.assertFalse(guard(raw(self.data))["allowed"])
        self.assertIsNone(guard(self.encode()))
        self.assertRaises(paste.Unavailable, paste.to_paste, self.encode(), **self.pins)

    def test_stream_success_and_no_private_echo_on_failure(self):
        job = raw(dict(response=self.data, observedAt=NOW, expectedAccountId=ACCOUNT, expectedPlan="plus"))
        for request in (job, b"", b"\xff", b"["*2000+b"]"*2000, job.ljust(65537),
                        b'{"observedAt":1,'+job[1:], job+job, job.replace(b'"plus"', b'"other"'),
                        raw(self.data), raw(dict(rateLimits=self.pool))):
            stdout, stderr = io.TextIOWrapper(io.BytesIO()), io.StringIO()
            stdin = io.TextIOWrapper(io.BytesIO(request))
            with patch.multiple(sys, stdin=stdin, stdout=stdout, stderr=stderr, argv=["paste.py"]):
                status = paste.main()
            self.assertEqual(status, 0 if request == job else 2)
            self.assertEqual(stdout.buffer.getvalue(), self.encode() if status == 0 else b"")
            self.assertEqual(bool(stderr.getvalue()), status != 0)
            self.assertNotIn(ACCOUNT, stderr.getvalue())


if __name__ == "__main__":
    unittest.main()

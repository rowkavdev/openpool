"""Run with python -I -B -S integrations/codex_local/test_meter.py -v."""
import asyncio
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from integrations.codex_local import meter

NOW = 1800000000
PIN = "fictional-private-account"


def fixture(session=True, used=61):
    week = dict(usedPercent=used, windowDurationMins=10080, resetsAt=NOW+800)
    short = dict(usedPercent=100-used, windowDurationMins=300, resetsAt=NOW+600)
    bucket = dict(limitId="codex", limitName=None, normalModelSlug=None, credits=None,
                  primary=short if session else week, secondary=week if session else None,
                  planType="plus", individualLimit=None, spendControlReached=False,
                  rateLimitReachedType=None)
    return dict(rateLimits=bucket, rateLimitsByLimitId=dict(codex=bucket), accountId=PIN,
                ordinaryUsageAllowed=True, rateLimitResetCredits=None, rateLimitUpsell=None)


def frame(i, value):
    return json.dumps(dict(id=i, result=value)).encode()


class Script:
    def __init__(self, data=None, fresh=True):
        self.replies = [
            frame(1, dict(userAgent="private-build", codexHome="/invented/private-home",
                          platformFamily="family", platformOs="example")),
            frame(2, fixture() if data is None else data)]
        self.sent, self.bounds, self.deadlines = [], [], []
        self.revoked = 0
        self.attested = fresh

    async def send(self, msg, *, deadline):
        self.sent.append(json.loads(msg))
        self.deadlines.append(deadline)

    async def receive(self, limit, *, deadline):
        self.bounds.append(limit)
        self.deadlines.append(deadline)
        return self.replies.pop(0)

    def fresh(self):
        return self.attested

    def revoke(self):
        self.revoked += 1


def client(**overrides):
    return meter.Meter(**(dict(account_id=PIN, plan_type="plus", session=True,
                               active=lambda: True) | overrides))


class Tests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.clock = self.enterContext(patch.object(meter.time, "time_ns", return_value=NOW*10**9))
        self.m = client()

    async def run_once(self, port=None, *, m=None, confirmed=True):
        p = port or Script()
        target = m or self.m
        result = await target.read_once(p, confirmed=confirmed)
        self.assertEqual(p.revoked, 1)
        self.assertEqual(result, target.current())
        return result

    async def test_fixed_messages_deadline_and_exact_redaction(self):
        p = Script()
        before = asyncio.get_running_loop().time()
        result = await self.run_once(p)
        self.assertEqual(p.sent, [
            {"method": "initialize", "id": 1, "params": {"capabilities": None, "clientInfo":
             {"name": "openpool_meter", "title": None, "version": "1"}}},
            {"method": "initialized"}, {"method": "account/rateLimits/read", "id": 2,
                                         "params": {"supportsLunaReserve": False,
                                                    "excludeResetCreditDetails": False}}])
        self.assertEqual(p.bounds, [4096, 65536])
        self.assertEqual(len(set(p.deadlines)), 1)
        self.assertTrue(before+3 <= p.deadlines[0] <= asyncio.get_running_loop().time()+3)
        self.assertEqual(result, ("ok", b'{"openpool":1,"kind":"codex-windows","observedAt":1800000000,'
                                  b'"windows":[{"minutes":10080,"used":61,"resetAt":1800000800},'
                                  b'{"minutes":300,"used":39,"resetAt":1800000600}]}'))

    async def test_no_click_or_missing_context_no_io(self):
        for confirm, opts in [(None, {}), (1, {}), (True, dict(active=lambda: 1)),
                              (True, dict(session=None)), (True, dict(account_id="")),
                              (True, dict(plan_type="unknown"))]:
            p = Script()
            self.assertIsNone((await self.run_once(p, m=client(**opts), confirmed=confirm)).payload)
            self.assertFalse(p.sent)
        p = Script()
        self.assertIsNone((await self.m.read_once(p)).payload)
        self.assertFalse(p.sent)

    async def test_unsupported_clears_success(self):
        for change in (dict(accountId=None), dict(accountId="other"), dict(ordinaryUsageAllowed=False),
                       dict(ordinaryUsageAllowed=None), dict(rateLimitsByLimitId=None),
                       dict(rateLimitUpsell=PIN), dict(extra=PIN)):
            self.assertEqual((await self.run_once()).status, "ok")
            self.assertEqual(await self.run_once(Script(fixture() | change)), ("unavailable", None))
        for p in [Script(fresh=None), Script(fresh=1), Script(fresh=False), Script(fixture(False))]:
            self.assertIsNone((await self.run_once(p)).payload)
        self.assertIsNone((await self.run_once(m=client(plan_type="pro"))).payload)

    async def test_week_only_requires_explicit_pin(self):
        for n in (0, 100):
            r = await self.run_once(Script(fixture(False, n)), m=client(session=False))
            self.assertEqual(json.loads(r.payload)["windows"],
                             [dict(minutes=10080, used=n, resetAt=NOW+800)])

    async def test_reject_ambiguous_or_unexpected_frames(self):
        for i in (0, 1):
            for bad in [b'\xff', b'[]', b'{"method":"account/rateLimits/updated"}',
                        b'{"id":2,"error":{"message":"secret"}}', b'{"id":2,"result":NaN}',
                        b'{"id":1,"result":' + b'['*2000 + b']'*2000 + b'}', None,
                        lambda f: f.replace(b'{"id"', b'{"id":0,"id"'),
                        lambda f: f.replace(b'{"id"', b'{"error":"secret","id"'),
                        lambda f: f.replace(b'{"id"', b'{"id":true,"other"'),
                        lambda f: f.replace(b'"id": '+str(i+1).encode(), b'"id": true'),
                        lambda f: f.replace(b'"id": '+str(i+1).encode(), b'"id": 3'),
                        lambda f: f+b'{}']:
                p = Script()
                p.replies[i] = bad(p.replies[i]) if callable(bad) else bad
                self.assertEqual(await self.run_once(p), ("unavailable", None))
                self.assertEqual(len(p.sent), 1 if i == 0 else 3)

    async def test_exact_byte_limits_and_one_over(self):
        for i, limit in enumerate((4096, 65536)):
            for extra in (0, 1):
                p = Script()
                p.replies[i] = p.replies[i].ljust(limit+extra)
                self.assertEqual((await self.run_once(p)).status, "unavailable" if extra else "ok")

    async def test_expiry_and_reset(self):
        await self.run_once()
        for elapsed, status in [(119, "ok"), (120, "stale"), (600, "reset")]:
            self.clock.return_value = (NOW+elapsed)*10**9
            self.assertEqual(self.m.current().status, status)
        self.assertIsNone((await self.run_once()).payload)

    async def test_reset_during_read_and_clock_rollback(self):
        for adjusted in (NOW+600, NOW-1):
            p = Script()
            def attest():
                self.clock.return_value = adjusted*10**9
                return True
            self.clock.return_value = NOW*10**9
            p.fresh = attest
            self.assertIsNone((await self.run_once(p, m=client())).payload)

    async def test_changed_reset_or_falling_counter_cannot_be_retried_away(self):
        for change in (dict(resetsAt=NOW+801), dict(usedPercent=60)):
            m = client()
            await self.run_once(m=m)
            data = fixture()
            data["rateLimits"]["secondary"].update(change)
            self.assertEqual(await self.run_once(Script(data), m=m), ("changed", None))
            self.assertIsNone((await self.run_once(m=m)).payload)

    async def test_held_wall_clock_does_not_extend_preview(self):
        with patch.object(meter, "time") as clock:
            clock.time_ns.return_value = NOW*10**9
            clock.monotonic.return_value = 5
            self.assertEqual((await self.run_once()).status, "ok")
            clock.monotonic.return_value = 125
            self.assertEqual(self.m.current(), ("stale", None))
            clock.monotonic.return_value = 605
            self.assertEqual(self.m.current(), ("reset", None))

    async def test_missing_limits_or_sparse_notification(self):
        data = fixture()
        for missing in data:
            sample = data.copy()
            del sample[missing]
            self.assertEqual(await self.run_once(Script(sample)), ("unavailable", None))
        self.assertIsNone((await self.run_once(Script(dict(rateLimits=data["rateLimits"])))).payload)

    async def test_logout_and_switch_back(self):
        active = True
        m = client(active=lambda: active)
        await self.run_once(m=m)
        active = False
        self.assertEqual(m.current(), ("changed", None))
        active = True
        self.assertIsNone((await self.run_once(m=m)).payload)

    async def test_error_and_revoke_failure_do_not_leak(self):
        for name in ("send", "receive", "fresh", "revoke"):
            p = Script()
            def fail(*args, **kwargs):
                raise RuntimeError(PIN)
            setattr(p, name, fail)
            self.assertIsNone((await client().read_once(p, confirmed=True)).payload)

    async def test_deadline_even_if_cancellation_resisted(self):
        await self.run_once()
        p = Script()
        release = asyncio.Event()
        late = asyncio.Event()
        async def stuck(*args, **kwargs):
            try:
                await asyncio.Event().wait()
            except asyncio.CancelledError:
                await release.wait()
                late.set()
                return p.replies[0]
        p.receive = stuck
        try:
            with patch.object(meter, "_SECONDS", 0.035):
                result = await asyncio.wait_for(self.run_once(p), timeout=0.5)
            self.assertEqual(result, ("timeout", None))
        finally:
            release.set()
        await asyncio.wait_for(late.wait(), 0.5)
        await asyncio.sleep(0)
        self.assertEqual(len(p.sent), 1)
        self.assertEqual(self.m.current(), ("timeout", None))

    async def test_pending_cancel_switch_and_overlap(self):
        for mode in ("cancel", "switch", "overlap"):
            m, p = client(), Script()
            await self.run_once(m=m)
            ready, release = asyncio.Event(), asyncio.Event()
            async def wait(*args, **kwargs):
                if len(p.replies) == 1:
                    ready.set()
                    await release.wait()
                return p.replies.pop(0)
            p.receive = wait
            task = asyncio.create_task(m.read_once(p, confirmed=True))
            await asyncio.wait_for(ready.wait(), 0.5)
            self.assertIsNone(m.current().payload)
            if mode == "cancel":
                task.cancel()
                with self.assertRaises(asyncio.CancelledError):
                    await task
            else:
                if mode == "switch":
                    m.invalidate()
                else:
                    self.assertEqual(await self.run_once(m=m), ("changed", None))
                release.set()
                self.assertIsNone((await task).payload)
            self.assertEqual(p.revoked, 1)
            self.assertIsNone(m.current().payload)


if __name__ == "__main__":
    unittest.main()

"""Optional end-to-end test with synthetic data and the existing adapter 2 SDK environment."""
import asyncio
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import time
import unittest

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path[:0] = [str(HERE), str(ROOT/"engine")]
from reading import to_reading
from test_reading import ACCOUNT, example, raw
from agentkit import usage
from registry.fixture import Origin
from registry.store import Directory


class Guard(unittest.TestCase):
    def test_real_stdio(self):
        with TemporaryDirectory() as tmp:
            folder = Path(tmp).resolve()
            self.now = int(time.time())
            store = folder/"directory.sqlite.public"
            origin = Origin()
            origin.now = self.now
            Directory(store, origin, clock=origin.clock)._verify("example/core")
            policy = json.loads((ROOT/"examples/selection/public-review.json").read_bytes())["approvals"]
            policy.update(reviewedAt=self.now-10, expiresAt=self.now+600)
            usage.initialize(folder/"period.sqlite")
            (folder/"approvals.json").write_bytes(raw(policy))
            self.data, limits = example(self.now)
            self.allowance = raw(limits)
            (folder/"allowance.json").write_bytes(self.allowance)
            self.path = folder/"reading.json"
            server = ROOT/"integrations/planner_mcp/server.py"
            params = StdioServerParameters(command=sys.executable, cwd=folder,
                args=["-I", "-B", str(server), str(folder), str(store)])
            asyncio.run(self.exercise(params))

    def supply(self, used, age=5):
        self.data["rateLimits"]["secondary"]["usedPercent"] = used
        value = to_reading(raw(self.data), account_id=ACCOUNT, plan_type="plus",
                           observed_at=self.now-age, now=self.now, allowance=self.allowance)
        # Trusted test host always replaces, including JSON null on mapping failure.
        temp = self.path.with_suffix(".new")
        temp.write_bytes(raw(value))
        temp.replace(self.path)
        return value

    async def exercise(self, params):
        async with asyncio.timeout(40), stdio_client(params) as streams, ClientSession(*streams) as client:
            init = await client.initialize()
            self.assertEqual(init.serverInfo.version, "2.0.0")

            async def call(status, ref=None):
                if ref is None:
                    reply = await client.call_tool("openpool_offer", {})
                else:
                    reply = await client.call_tool("openpool_review", {"id": "example/core#4", "offerId": ref})
                self.assertFalse(reply.isError)
                result = reply.structuredContent
                self.assertEqual(json.loads(reply.content[0].text), result)
                self.assertEqual(result["status"], status)
                self.assertFalse(result["authorized"])
                if status == "held":
                    self.assertEqual(result, {"status": "held", "authorized": False})
                for marker in (ACCOUNT, "observedAt", "windows", "resetsAt", "weekly", "ceiling",
                               "hasCredits", "balance", "unlimited"):
                    self.assertNotIn(marker, reply.model_dump_json())
                return result.get("offerId")

            credits = self.data["rateLimits"]["credits"] = dict(
                hasCredits=False, unlimited=False, balance="0.00")
            # The host saw a valid reading, but the guard receives it too late.
            self.assertTrue(self.supply(61, age=120)["allowed"])
            await asyncio.sleep(1.05)
            await call("held")
            for balance in (None, "0", "0.00"):
                credits["balance"] = balance
                self.assertTrue(self.supply(61)["allowed"])
                await call("suggested", await call("offered"))

            # Never leave the prior success usable after a failed conversion.
            for balance, age in (("0.01", 5), ("0.00", 121)):
                credits["balance"] = "0"
                self.assertTrue(self.supply(61)["allowed"])
                ref = await call("offered")
                credits["balance"] = balance
                self.assertIsNone(self.supply(61, age=age))
                self.assertEqual(self.path.read_bytes(), b"null")
                await call("held", ref)
                await call("held")

            self.assertTrue(self.supply(61)["allowed"])
            ref = await call("offered")
            self.data["ordinaryUsageAllowed"] = False
            self.assertFalse(self.supply(62)["allowed"])
            await call("held", ref)
            self.data["ordinaryUsageAllowed"] = True
            self.assertTrue(self.supply(61)["allowed"])
            await call("held")  # Even a denied reading advanced the guard's high-water mark.

            self.supply(62)
            ref = await call("offered")
            self.data["rateLimitsByLimitId"]["extra"] = self.data["rateLimits"]
            self.assertIsNone(self.supply(62))
            await call("held", ref)
            del self.data["rateLimitsByLimitId"]["extra"]
            self.supply(64)
            ref = await call("offered")
            self.assertFalse(self.supply(65)["allowed"])
            await call("held", ref)
            self.assertTrue(self.supply(64)["allowed"])
            await call("held")


if __name__ == "__main__":
    unittest.main()

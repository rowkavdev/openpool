"""Pure selection checks using fictional JSON. Run from engine with unittest discovery."""

from copy import deepcopy
from io import BytesIO, StringIO
from itertools import product
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

from agentkit import selection as s


EXAMPLES = Path(__file__).resolve().parents[2] / "examples" / "selection"


def example(name):
    return s.loads((EXAMPLES / (name + ".json")).read_bytes())


def invoke(raw, *args):
    class Input:
        buffer = BytesIO(raw)

    with patch.object(sys, "stdin", Input()), patch.object(sys, "stdout", StringIO()) as out, \
            patch.object(sys, "argv", ["selection", *args]):
        code = s.main()
        return code, json.loads(out.getvalue())


class SelectionTests(unittest.TestCase):
    def setUp(self):
        self.request = example("agent")
        self.policy = self.request["approvals"]
        self.rows = self.policy["issues"]
        self.first = self.request["observations"][0]["candidates"]
        self.budget = self.request["budget"]
        self.now = self.request["now"]

    def held(self, request, reason=None):
        result = s.evaluate(request)
        self.assertEqual(result["status"], "held")
        self.assertIs(result["authorized"], False)
        self.assertIsNone(result["selected"])
        self.assertIsNone(result["snapshot"])
        self.assertEqual(result["shortlist"], [])
        if reason:
            self.assertEqual(result["reason"], reason)
        return result

    def offer(self):
        result = s.evaluate(self.request)
        self.assertEqual(result["status"], "shortlist")
        self.assertIsNone(result["selected"])
        self.assertFalse(result["authorized"])
        return result

    def final(self, choice="example/core#3"):
        return dict(self.request, snapshot=self.offer()["snapshot"], choice=choice)

    def test_runnable_examples_and_separate_sources(self):
        for key in ("budget", "approvals", "observations"):
            self.assertEqual(example(key), self.request[key])
        for name, selected in (("agent", None), ("agent-choice", "example/core#6"),
                               ("auto", "example/core#4"), ("manual", "example/core#4"),
                               ("public-review", "example/core#4")):
            request = example(name)
            original = deepcopy(request)
            result = s.select(**request)
            self.assertEqual(request, original)
            self.assertEqual(result, s.evaluate(request))
            self.assertEqual(invoke(json.dumps(request).encode()), (0, result))
            self.assertEqual(result["selected"], selected)
            self.assertIs(result["authorized"], False)

    def test_five_strategies_and_stable_order(self):
        winners = ["example/core#3", "example/core#4", "example/core#5",
                   "example/core#6", "example/tools#2"]
        for strategy, expected in zip(s.STRATEGIES, winners, strict=True):
            result = s.evaluate(dict(self.request, mode="auto", strategy=strategy))
            self.assertEqual(result["selected"], expected)
            self.assertEqual(result["reason"], strategy)
            self.assertFalse(result["authorized"])
            self.rows.reverse()
        self.policy["trusted"].reverse()
        request = dict(self.request, mode="auto", strategy="trusted-first")
        self.assertEqual(s.evaluate(request)["selected"], "example/tools#2")

    def test_sort_numbers_numerically_and_skip_unknown_ratings(self):
        self.first["issues"].append(10)
        self.rows.insert(0, dict(self.rows[0], id="example/core#10", need=None))
        self.assertEqual(self.offer()["shortlist"][0]["id"], "example/core#3")
        result = s.evaluate(dict(self.request, mode="auto", strategy="greatest-need"))
        self.assertEqual(result["excluded"], {"missing_rating": 1})
        self.policy["efforts"] = ["medium"]
        self.held(dict(self.request, mode="auto", strategy="large-only"))

    def test_manual_pick_has_no_fallback(self):
        manual = example("manual")
        for choice in ("example/core#7", "example/else#5", "example/core#1"):
            self.held(dict(manual, choice=choice), "not_offered")
        manual["approvals"]["issues"][1]["optIn"] = False
        self.held(manual, "not_offered")

    def test_filters_apply_to_manual_auto_and_agent(self):
        for key, value in (("trusted", []), ("efforts", []), ("scopes", [])):
            for base in ("manual", "auto", "agent", "agent-choice"):
                request = example(base)
                request["approvals"][key] = value
                self.held(request)
        for base in ("manual", "auto", "agent", "agent-choice"):
            request = example(base)
            for row in request["approvals"]["issues"]:
                row["optIn"] = False
            self.held(request)
            request = example(base)
            request["budget"]["remaining"] = 999
            self.held(request)

    def test_public_issue_and_suggestion_cannot_extend_trust(self):
        self.policy["trusted"].remove("example/tools")
        offer = self.offer()
        self.assertEqual(offer["excluded"], {"untrusted": 1})
        for identity in ("example/tools#2", "example/core#8"):
            self.held(dict(self.request, choice=identity, snapshot=offer["snapshot"]))
        for name in ("trusted", "optIn", "scope", "budget", "label", "suggested"):
            self.first[name] = True
            self.held(self.request, "invalid_input")
            del self.first[name]

    def test_all_seven_paths_require_every_gate(self):
        # One large issue is eligible under every strategy. Vary each gate independently.
        self.rows[:] = self.rows[-1:]
        identity = self.rows[0]["id"]
        paths = [("manual", None), ("agent", None)] + [("auto", k) for k in s.STRATEGIES]
        for flags in product((False, True), repeat=8):
            trust, scope, effort, opt_in, budget, member, known, override = flags
            request = deepcopy(self.request)
            policy = request["approvals"]
            if not trust:
                policy["trusted"] = []
            if not scope:
                policy["scopes"] = []
            if not effort:
                policy["efforts"] = []
            policy["issues"][0]["optIn"] = opt_in
            policy["allowUnknownHolds"] = override
            request["budget"]["remaining"] = 4000 if budget else 3999
            public = request["observations"][1]["candidates"]
            public["claimed"] = 0 if known else None
            public["issues"] = [2] if member else []
            eligible = trust and scope and effort and opt_in and budget and member and (known or override)
            for mode, strategy in paths:
                inputs = dict(request, mode=mode, strategy=strategy)
                result = s.evaluate(inputs)
                if mode != "auto" and result["status"] == "shortlist":
                    result = s.evaluate(dict(inputs, choice=identity, snapshot=result["snapshot"]))
                self.assertEqual(result["selected"], identity if eligible else None, (flags, mode, strategy))
                self.assertIs(result["authorized"], False)
                if eligible:
                    self.assertEqual(result["holdCoverage"], "known" if known else "unknown")

    def test_unknown_coverage_requires_local_opt_in(self):
        request = example("public-review")
        self.assertEqual(s.evaluate(request)["holdCoverage"], "unknown")
        request["approvals"].pop("allowUnknownHolds")
        self.assertEqual(self.held(request)["excluded"], {"unknown_holds": 1})
        request["approvals"]["allowUnknownHolds"] = 1
        self.held(request)
        request["approvals"]["allowUnknownHolds"] = True
        request["observations"][0]["candidates"]["issues"] = None
        self.assertEqual(self.held(request)["excluded"], {"incomplete": 1})

    def test_mixed_coverage_marks_each_option_and_final_pick(self):
        self.first["claimed"] = None
        self.policy["allowUnknownHolds"] = True
        offer = self.offer()
        self.assertEqual(offer["holdCoverage"], "mixed")
        self.assertEqual(offer["shortlist"][0]["holdCoverage"], "unknown")
        self.assertEqual(offer["shortlist"][-1]["holdCoverage"], "known")
        self.assertEqual(s.evaluate(self.final())["holdCoverage"], "unknown")
        self.assertEqual(s.evaluate(self.final("example/tools#2"))["holdCoverage"], "known")

    def test_incomplete_empty_absent_distinct(self):
        self.rows[:] = self.rows[:1]
        self.first["issues"] = None
        self.assertEqual(self.held(self.request)["excluded"], {"incomplete": 1})
        self.first["issues"] = []
        self.assertEqual(self.held(self.request)["excluded"], {"not_candidate": 1})
        self.request["observations"].clear()
        self.assertEqual(self.held(self.request)["excluded"], {"no_observation": 1})

    def test_only_id_and_bounded_facts_cross_agent_boundary(self):
        for item in self.offer()["shortlist"]:
            self.assertEqual(set(item), {"id", "scope", "effort", "need", "impact", "holdCoverage"})
        final = self.final()
        for invalid in (None, False, 1, ["example/core#3"], {"id": "example/core#3"},
                        "example/core#3\nhint", "example/core#03", "example/core#3 extra"):
            self.held(dict(final, choice=invalid))
        final.pop("snapshot")
        self.held(final, "missing_snapshot")

    def test_hidden_option_cannot_be_chosen(self):
        for number in range(9, 24):
            self.first["issues"].append(number)
            self.rows.append(dict(self.rows[0], id=f"example/core#{number}"))
        offer = self.offer()
        self.assertTrue(offer["more"])
        self.assertEqual(len(offer["shortlist"]), 10)
        self.held(self.final("example/core#23"), "not_offered")
        manual = dict(self.request, mode="manual", choice="example/core#23")
        picked = s.evaluate(manual)
        self.assertEqual(picked["shortlist"][0]["id"], manual["choice"])
        self.assertEqual(s.evaluate(dict(manual, snapshot=picked["snapshot"])), picked)

    def test_changed_inputs_must_not_silently_switch_work(self):
        final = self.final()
        for mutation in (
            lambda r: r["budget"].update(remaining=3000),
            lambda r: r["approvals"]["trusted"].reverse(),
            lambda r: r["approvals"]["issues"][0].update(effort="small"),
            lambda r: r["approvals"]["issues"][0].update(scope="tests"),
            lambda r: r["observations"][0]["candidates"].update(claimed=3),
            lambda r: r["observations"][0]["candidates"]["issues"].pop(),
            lambda r: r["snapshot"].update(digest="0"*64),
            lambda r: r.update(mode="manual"),
        ):
            changed = deepcopy(final)
            mutation(changed)
            self.held(changed, "changed_selection")

    def test_chosen_issue_still_needs_approval_and_candidate_status(self):
        final = self.final()
        self.rows[0]["optIn"] = False
        self.held(final)
        self.rows[0]["optIn"] = True
        self.first["issues"].remove(3)
        self.held(final)

    def test_no_retargeting_an_existing_selection(self):
        for base in ("agent-choice", "manual", "auto"):
            request = example(base)
            result = s.evaluate(request)
            request.update(choice=result["selected"], snapshot=result["snapshot"])
            self.assertEqual(s.evaluate(request)["selected"], result["selected"])
            request["choice"] = "example/core#5"
            self.held(request, "changed_selection")

    def test_snapshot_deadline_never_slides(self):
        final = self.final()
        final["now"] += 15
        final["budget"]["expiresAt"] += 100
        for obs in final["observations"]:
            obs["requestedAt"] += 15
        self.assertEqual(s.evaluate(final)["snapshot"]["until"], self.now + 120)
        final["now"] = self.now + 120
        self.held(final, "expired_snapshot")

    def test_expiration_at_boundary_future_dates_and_ttl(self):
        self.first["validFor"] = 1
        self.assertEqual(self.offer()["snapshot"]["until"], self.now+1)
        self.held(dict(self.request, now=self.now+1), "stale_observation")
        self.first["validFor"] = 121
        self.held(self.request)
        self.first["validFor"] = 60
        for stamp in ("2026-12-29T10:00:00Z", "2026-12-29T11:00:01Z", "2026-02-29T11:00:00Z"):
            self.first["asOf"] = stamp
            self.held(self.request)
        self.first["asOf"] = "2026-12-29T11:00:00Z"
        self.request["observations"][0]["requestedAt"] += 1
        self.held(self.request, "stale_observation")

    def test_budget_and_policy_expire_independently(self):
        for fields in (dict(expiresAt=self.now), dict(checkedAt=self.now+1),
                       dict(expiresAt=self.now+301),dict(remaining=0),dict(allowed=False),
                       dict(allowed=1),dict(remaining=True),dict(remaining=s.MAX_ESTIMATE+1)):
            self.held(dict(self.request, budget={**self.budget, **fields}))
        for fields in (dict(expiresAt=self.now), dict(reviewedAt=self.now+1),
                       dict(expiresAt=self.now+7*86400)):
            self.held(dict(self.request,approvals={**self.policy,**fields}))
        self.budget["remaining"] = 1000
        self.assertEqual([r["id"] for r in self.offer()["shortlist"]], ["example/core#5"])

    def test_duplicates_invalid_fields_and_identity_grammar(self):
        for seq in (self.rows,self.policy["trusted"],self.request["observations"],self.first["issues"]):
            seq.append(seq[-1])
            self.held(self.request)
            seq.pop()
        for value in ("A/b#1", "../repo#3", "a/b.git#2", "a/..#1", "a/b#0",
                      "a--b/repo#1", "a/b#12345678901", "a/b#9007199254740992"):
            self.rows[0]["id"] = value
            self.held(self.request)

    def test_untrusted_fields_are_not_echoed(self):
        for target in (self.request,self.policy,self.rows[0],self.budget,self.first):
            target["body"]="UNTRUSTED_TEXT"
            self.assertNotIn("UNTRUSTED_TEXT", json.dumps(self.held(self.request)))
            del target["body"]
        self.first["discovery"]="limited"
        self.held(self.request, "origin_mismatch")

    def test_strict_shapes_and_ratings(self):
        for key, value in (("cost",0),("cost",s.MAX_ESTIMATE+1),("optIn",1),("scope","any"),
                           ("effort","urgent"),("need",False),("impact",6),("need",0)):
            old=self.rows[0][key]
            self.rows[0][key]=value
            self.held(self.request)
            self.rows[0][key]=old
        for key, value in (("claimed",False), ("schema",True), ("issues",[3,2]),
                           ("issues",[True]), ("issues",list(range(1,202))), ("validFor",0)):
            old=self.first[key]
            self.first[key]=value
            self.held(self.request)
            self.first[key]=old

    def test_invalid_modes_and_partial_replies(self):
        for fields in (dict(mode="unknown"),dict(mode="auto"),dict(strategy="smallest-first"),
                       dict(mode="auto",strategy="other"),dict(snapshot=self.offer()["snapshot"])):
            self.held({**self.request,**fields})

    def test_budget_refresh_cannot_extend_deadline_or_disclose_tokens(self):
        self.budget["expiresAt"] = self.now + 40
        final = self.final()
        self.assertEqual(final["snapshot"]["until"], self.now + 40)
        final["budget"] = dict(self.budget, expiresAt=self.now+10)
        result = s.evaluate(final)
        self.assertEqual(result["snapshot"]["until"], self.now + 10)
        for key in ("remaining", "cost", "checkedAt", "trusted", "optIn"):
            self.assertNotIn(key, json.dumps(result))

    def test_unconfirmed_mode_cannot_be_enabled_by_an_agent(self):
        request = example("public-review")
        request["mode"] = "agent"
        request.pop("choice")
        offer = s.evaluate(request)
        self.assertEqual(offer["holdCoverage"], "unknown")
        request.update(snapshot=offer["snapshot"], choice=offer["shortlist"][0]["id"])
        request["approvals"].pop("allowUnknownHolds")
        self.held(request)
        self.held(dict(request, allowUnknownHolds=True))

    def test_malformed_inputs_are_held_without_echo(self):
        for source in ("budget","approvals","observations","mode","now"):
            for value in ([],None,True,0,{},"secret-canary"):
                self.assertNotIn("secret-canary", json.dumps(self.held({**self.request,source:value})))

    def test_json_boundary_and_stdin_only(self):
        for raw in (b'{"x":{"a":1,"a":2}}',b'\xff',b'NaN',b'1.0',b'{}{}',b'[]',b'['*1200,
                    b'0'*(s.MAX_INPUT+1)):
            code, result=invoke(raw)
            self.assertEqual(code,2)
            self.assertEqual(result["status"],"held")
        self.assertEqual(invoke(b"{}", "extra")[1]["reason"],"stdin_only")

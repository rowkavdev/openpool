"""Integration checks against the real Host, SQLite guard and final-event decoder."""
from asyncio import CancelledError
from dataclasses import replace
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT), str(ROOT / "engine")]
from agentkit import guard, usage
from integrations.subscription.boundary import Evidence, Outcome, press
from integrations.subscription.demo import CONSENT, FACTS, Fixture
from integrations.subscription.host import Host


def fixed_peer(frame: bytes) -> bytes:
    """Data-only stand-in. Prefer a case correction. No action dispatcher."""
    obj = json.loads(frame)
    return json.dumps(dict(v=1, grant=obj["grant"], index=obj["labels"].index("case"))).encode()


EVENT = (b'{"type":"turn.completed","usage":{"input_tokens":90,'
         b'"cached_input_tokens":21,"output_tokens":11}}')


class Scripted:
    def __init__(self, fixture):
        self.fixture = fixture
        self.live = True
        self.frames = []
        self.peer = fixed_peer
        self.proof = None
        self.transform = lambda proof: proof

    def exchange(self, lease, frame):
        self.frames.append(frame)
        # A trusted host fixture produces evidence separately from the JSON reply.
        f = self.fixture
        f.now += 2
        self.proof = self.transform(Evidence(lease, f.now - 1, EVENT, True))
        return self.peer(frame)

    def take_final(self):
        proof, self.proof = self.proof, None
        return proof


class BoundaryTests(unittest.TestCase):
    def setUp(self):
        path = Path(self.enterContext(TemporaryDirectory())) / "period.sqlite"
        self.fixture = Fixture(path)
        self.port = Scripted(self.fixture)
        self.host = Host(path, lambda: self.fixture.now, self.fixture.read, weekly=4, session=6)

    def click(self, consent=CONSENT, inspect=lambda: FACTS):
        result = press(self.host, consent, inspect=inspect, supervisor=self.port,
                       active=lambda: self.port.live)
        self.assertFalse(result.authorized)
        return result

    def test_only_fixed_labels_and_current_grant_cross_boundary(self):
        self.assertEqual(self.click(), Outcome("review", "review_only", 101, 1))
        self.assertIsNone(self.port.take_final())
        self.assertEqual(usage.summary(self.fixture.ledger, issue=CONSENT.task.issue)["runs"], 1)
        frame, = self.port.frames
        obj = json.loads(frame)
        self.assertRegex(obj["grant"], "^[0-9a-f]{32}$")
        self.assertEqual(obj, dict(v=1, grant=obj["grant"], labels=["moved", "case"]))
        self.assertLessEqual(len(frame), 128)
        self.assertEqual(self.click().reason, "already_used")
        self.assertEqual(len(self.port.frames), 1)

    def test_old_answer_discarded_fresh_receipt_preserved(self):
        self.click()
        old = fixed_peer(self.port.frames[0])
        self.port.peer = lambda frame: old
        result = self.click(replace(CONSENT, run_id="example-second"))
        self.assertEqual(result, Outcome("stopped", "discarded", 101))
        self.assertNotEqual(*self.port.frames)
        self.assertEqual(usage.summary(self.fixture.ledger)["counts"]["total"], 202)

    def test_reply_cannot_supply_commands_evidence_or_extra_text(self):
        for i, tail in enumerate([b',"command":"do something"', b',"prompt":"private"',
                                  b',"usage":{}', b',"verified_single_turn":true', b',"index":0']):
            self.port.peer = lambda frame: fixed_peer(frame)[:-1] + tail + b"}"
            self.assertEqual(self.click(replace(CONSENT, run_id=f"invented-{i}")),
                             Outcome("stopped", "discarded", 101))
        self.assertEqual(usage.summary(self.fixture.ledger)["runs"], 5)

    def test_invalid_frames_cannot_select(self):
        bad = [b"", b"\xff", b"[]", b" " * 129, b'{"method":"item/tool/call"}']
        for value in (True, False, -1, 1.0, 2, None, "1"):
            bad.append(lambda frame, n=value: json.dumps(dict(json.loads(fixed_peer(frame)), index=n)).encode())
        bad.append(lambda frame: fixed_peer(frame).replace(b'"v": 1', b'"v": true'))
        for i, reply in enumerate(bad):
            self.port.peer = reply if callable(reply) else lambda frame: reply
            self.assertEqual(self.click(replace(CONSENT, run_id=f"reject-{i}")),
                             Outcome("stopped", "discarded", 101))

    def test_no_grant_for_injected_labels_denial_or_exhaustion(self):
        bad = replace(CONSENT.task, choices=((1, "case\nprivate"),))
        self.click(replace(CONSENT, task=bad), lambda: replace(FACTS, task=bad))
        self.click(replace(CONSENT, approved=False))
        self.click(inspect=lambda: replace(FACTS, locked=True))
        self.fixture.now += 1
        self.fixture.session = 38
        self.assertEqual(self.click().reason, "session_cap")
        self.assertEqual(self.port.frames, [])
        self.assertFalse(guard.outstanding(self.fixture.ledger))

    def test_cancel_before_or_during_inspection(self):
        self.port.live = False
        self.assertEqual(self.click(), Outcome("cancelled", "revoked"))
        self.port.live = True
        def withdraw():
            self.port.live = False
            return FACTS
        self.assertEqual(self.click(inspect=withdraw), Outcome("cancelled", "revoked"))
        self.assertEqual(self.port.frames, [])
        self.assertFalse(guard.outstanding(self.fixture.ledger))

    def test_cancel_after_charge_discards_only_choice(self):
        def cancel(frame):
            self.port.live = False
            return fixed_peer(frame)
        self.port.peer = cancel
        self.assertEqual(self.click(), Outcome("cancelled", "revoked", 101))
        self.assertEqual(usage.summary(self.fixture.ledger)["runs"], 1)

    def test_reply_timeout_cannot_hide_a_valid_charge(self):
        def timeout(frame):
            raise TimeoutError("private")
        self.port.peer = timeout
        self.assertEqual(self.click(), Outcome("stopped", "discarded", 101))

    def test_cancelled_exchange_still_drains_a_final_once(self):
        def interrupt(frame):
            raise CancelledError
        self.port.peer = interrupt
        self.assertEqual(self.click(), Outcome("cancelled", "revoked", 101))
        self.assertIsNone(self.port.take_final())
        self.assertEqual(usage.summary(self.fixture.ledger)["runs"], 1)

    def assert_held(self):
        self.assertEqual(self.click(), Outcome("reconcile", "reconcile"))
        self.assertEqual(guard.outstanding(self.fixture.ledger), {CONSENT.run_id: "waiting"})
        self.port.live = True
        self.assertEqual(self.click(replace(CONSENT, run_id="other")).status, "reconcile")
        self.assertEqual(len(self.port.frames), 1)

    def test_cancel_without_verified_end_keeps_hold(self):
        def interrupt(proof):
            self.port.live = False
            return None
        self.port.transform = interrupt
        self.assert_held()

    def test_equal_lease_fields_and_current_second_cannot_replay_evidence(self):
        self.port.transform = lambda p: replace(p, lease=replace(p.lease))
        self.assert_held()

    def test_old_time_on_current_lease_is_rejected(self):
        self.port.transform = lambda p: replace(p, ended_at=CONSENT.issued_at - 1)
        self.assert_held()

    def test_actual_old_proof_cannot_cross_clicks(self):
        proofs = []
        def replay(proof):
            proofs.append(proof)
            return proofs[0]
        self.port.transform = replay
        self.assertEqual(self.click().status, "review")
        self.assertEqual(self.click(replace(CONSENT, run_id="other")).status, "reconcile")
        self.assertEqual(guard.outstanding(self.fixture.ledger), {"other": "waiting"})

    def test_interrupt_ack_cannot_certify_zero_spend(self):
        self.port.transform = lambda p: replace(p, original_event=b'{}')
        self.assert_held()

    def test_per_response_event_does_not_settle_a_turn(self):
        event = b'{"method":"rawResponse/completed","params":{"usage":null}}'
        self.port.transform = lambda p: replace(p, original_event=event)
        self.assert_held()

    def test_unverified_turn_cannot_be_certified_by_peer(self):
        self.port.transform = lambda p: replace(p, verified_single_turn=1)
        self.port.peer = lambda frame: EVENT
        self.assert_held()

    def test_app_turn_is_not_a_cli_final(self):
        self.port.transform = lambda p: replace(p, original_event=b'{"method":"turn/completed","params":{}}')
        self.assert_held()

    def test_usage_snapshot_does_not_prove_a_turn(self):
        event = b'{"method":"thread/tokenUsage/updated","params":{"tokenUsage":{"last":{},"total":{}}}}'
        self.port.transform = lambda p: replace(p, original_event=event)
        self.assert_held()


if __name__ == "__main__":
    unittest.main(verbosity=2)

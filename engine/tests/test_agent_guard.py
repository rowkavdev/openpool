"""Synthetic files only. Child processes intentionally die inside real SQLite transactions."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import multiprocessing
import os
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from agentkit import guard, receipts, selection, usage
from agentkit.planner import Allowance, Planner
from registry import fixture

EXAMPLES = Path(__file__).resolve().parents[2] / "examples"
BIND = dict(run_id="test-1", model="model-a", source="openai-responses", issue="example/core#4")
FINAL = dict(run_id="test-1", counters=dict(input_tokens=800, output_tokens=100, total_tokens=900),
             ended_at="2026-12-29T11:00:00Z")


def sample(source="codex-cli"):
    return usage.decode((EXAMPLES / "usage" / (source + ".json")).read_bytes())


def worker(path, step, barrier):
    class Cut(sqlite3.Connection):
        def execute(self, sql, *args):
            result = super().execute(sql, *args)
            if sql.startswith(step):
                os._exit(71)
            return result

        def commit(self):
            super().commit()
            if step == "committed":
                os._exit(72)

    barrier.wait(15)
    connect = sqlite3.connect
    with patch.object(sqlite3, "connect", lambda *a, **kw: connect(*a, factory=Cut, **kw)):
        if step == "race" or step.startswith("INSERT INTO holds"):
            try:
                guard.register(path, **BIND)
            except usage.UsageError as exc:
                if step == "race" and str(exc) == "attempt_reused":
                    raise SystemExit(70)
                raise
            if step != "race":
                raise AssertionError("missed registration cut")
        elif step == "registered":
            guard.register(path, **BIND)
            os._exit(73)
        elif step.startswith("CREATE"):
            guard.protect(path)
        else:
            guard.deliver(path, **FINAL)


class GuardTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.path = self.root / "period.sqlite"
        usage.initialize(self.path)

    def cut(self, step, count=1):
        ctx = multiprocessing.get_context("spawn")
        barrier = ctx.Barrier(count)
        children = [ctx.Process(target=worker, args=(self.path, step, barrier)) for _ in range(count)]
        try:
            for child in children:
                child.start()
            for child in children:
                child.join(25)
                self.assertIsNotNone(child.exitcode)
            return sorted(c.exitcode for c in children)
        finally:
            for child in children:
                if child.is_alive():
                    child.terminate()
                    child.join()

    def held(self, state="waiting"):
        self.assertEqual(guard.outstanding(self.path), {"test-1": state})
        for options in ({}, dict(budget=4000), dict(issue="example/other#1", budget=1000),
                        dict(since="2024-01-01T00:00:00Z"), dict(by_issue=True)):
            with self.assertRaisesRegex(usage.UsageError, "receipt_hold"):
                usage.summary(self.path, **options)

    def test_explicit_upgrade_keeps_receipts_and_rejects_ordinary_writers(self):
        record = sample()
        usage.record(self.path, record)
        before = usage.summary(self.path, by_issue=True)
        with self.assertRaisesRegex(usage.UsageError, "unprotected"):
            guard.register(self.path, **BIND)
        guard.protect(self.path)
        self.assertEqual(usage.summary(self.path, by_issue=True), before)
        with self.assertRaisesRegex(usage.UsageError, "attempt_reused"):
            guard.register(self.path, **dict(BIND, run_id=record["run_id"]))
        for create in (True, False):
            with self.assertRaisesRegex(usage.UsageError, "protected_ledger"):
                usage.record(self.path, sample("codex-app"), create=create)
        for action in (guard.protect, usage.initialize):
            self.assertRaises(usage.UsageError, action, self.path)
        self.assertRaises(usage.UsageError, receipts.check_attempt, self.path, **BIND)
        guard.register(self.path, **BIND)
        self.assertRaises(usage.UsageError, usage.record, self.path, record)
        self.assertRaises(usage.UsageError, receipts.record_response, self.path, **BIND,
                          usage=FINAL["counters"], ended_at=FINAL["ended_at"])
        self.held()

    def test_registration_requires_protected_ledger_even_after_replacement(self):
        guard.protect(self.path)
        guard.register(self.path, **BIND)
        original = self.path.rename(self.root / "original.sqlite")
        usage.initialize(self.path)
        self.assertRaises(usage.UsageError, guard.register, self.path, **BIND)
        self.assertRaises(usage.UsageError, guard.deliver, self.path, **FINAL)
        self.assertEqual(guard.outstanding(original), {"test-1": "waiting"})
        self.assertEqual(usage.summary(self.path)["runs"], 0)

    def test_mismatched_id_in_a_binding_rejects_delivery(self):
        guard.protect(self.path)
        guard.register(self.path, **BIND)
        with closing(sqlite3.connect(self.path)) as db:
            db.execute("UPDATE holds SET binding=replace(binding,'test-1','test-2')")
            db.commit()
        self.assertRaises(usage.UsageError, guard.deliver, self.path, **FINAL)
        self.held()

    def test_missing_and_wrong_ledger(self):
        self.path.unlink()
        for action in (guard.protect, guard.outstanding):
            self.assertRaises(usage.UsageError, action, self.path)
        self.assertRaises(usage.UsageError, guard.register, self.path, **BIND)
        self.assertRaises(usage.UsageError, guard.deliver, self.path, **FINAL)
        self.assertFalse(self.path.exists())
        usage.initialize(self.path)
        self.assertRaises(usage.UsageError, guard.deliver, self.path, **FINAL)
        with closing(sqlite3.connect(self.path)) as db:
            db.execute("INSERT INTO runs VALUES('bad','{}')")
            db.commit()
        self.assertRaises(usage.UsageError, guard.protect, self.path)

    def test_schema_drift_cannot_downgrade(self):
        for i, sql in enumerate(("CREATE TABLE extra(n)", "DROP TABLE holds",
                                 "ALTER TABLE holds ADD COLUMN extra", f"PRAGMA application_id={usage.APP_ID}")):
            path = self.root / f"change-{i}.sqlite"
            usage.initialize(path)
            guard.protect(path)
            guard.register(path, **BIND)
            with closing(sqlite3.connect(path)) as db:
                db.execute(sql)
                db.commit()
            self.assertRaises(usage.UsageError, usage.summary, path)
            self.assertRaises(usage.UsageError, usage.record, path, sample())
            self.assertRaises(usage.UsageError, guard.deliver, path, **FINAL)

    def test_plain_planner_rechecks_the_same_ledger(self):
        planner = Planner(ledger=self.path, directory=fixture.make_app(self.root / "directory.sqlite"),
                          allowance=lambda: Allowance(3500, reserved=250, allowed=True),
                          approvals=lambda: selection.loads((EXAMPLES / "selection/approvals.json").read_bytes()),
                          clock=lambda: fixture.NOW)
        self.assertEqual(len(planner.offer()), 4)
        guard.protect(self.path)
        guard.register(self.path, **BIND)
        self.assertEqual(planner.review(BIND["issue"])["status"], "held")
        self.assertEqual(planner.offer(), [])
        self.assertEqual(planner.manual(BIND["issue"])["status"], "held")
        guard.deliver(self.path, **FINAL)
        self.assertEqual(len(planner.offer()), 3)
        with self.assertRaisesRegex(usage.UsageError, "run_conflict"):
            guard.deliver(self.path, **dict(FINAL, ended_at="2026-12-29T11:00:01Z"))
        self.assertEqual(planner.offer(), [])

    def test_all_sources_out_of_order_and_unattributed(self):
        guard.protect(self.path)
        rows = [sample(source) for source in usage.PROVIDERS]
        rows[0]["issue"] = None
        control = self.root / "ordinary.sqlite"
        for row in rows:
            guard.register(self.path, **{k: v for k, v in row.items() if k not in ("usage", "ended_at")})
            usage.record(control, row)
        for row in reversed(rows):
            self.assertRaises(usage.UsageError, usage.summary, self.path)
            final = dict(run_id=row["run_id"], ended_at=row["ended_at"], counters=row["usage"])
            self.assertEqual(guard.deliver(self.path, **final), "recorded")
            self.assertEqual(guard.deliver(self.path, **final), "duplicate")
        options = dict(by_issue=True, budget=4000, reserved=250)
        self.assertEqual(usage.summary(self.path, **options), usage.summary(control, **options))

    def test_malformed_finals_and_unknown_ids(self):
        guard.protect(self.path)
        self.assertRaises(usage.UsageError, guard.deliver, self.path, **FINAL)
        for bad in (dict(run_id="bad id"), dict(model=""), dict(effort=True), dict(issue="wrong")):
            self.assertRaises(usage.UsageError, guard.register, self.path, **dict(BIND, **bad))
        self.assertEqual(guard.outstanding(self.path), {})
        guard.register(self.path, **BIND)
        for expected in ("recorded", "duplicate"):
            for counters in (None, {}, dict(FINAL["counters"], total_tokens=0), dict(FINAL["counters"], extra=1)):
                self.assertRaises(usage.UsageError, guard.deliver, self.path, **dict(FINAL, counters=counters))
                self.held()
            self.assertEqual(guard.deliver(self.path, **FINAL), expected)

    def test_competing_registrations_and_redelivery(self):
        guard.protect(self.path)
        self.assertEqual(self.cut("race", 2), [0, 70])
        self.held()
        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(lambda _: guard.deliver(self.path, **FINAL), range(8)))
        self.assertCountEqual(results, ["recorded"] + ["duplicate"] * 7)
        self.assertEqual(usage.summary(self.path)["counts"]["total"], 900)

    def test_two_different_finals_leave_a_sticky_hold(self):
        guard.protect(self.path)
        guard.register(self.path, **BIND)
        guard.register(self.path, **dict(BIND, run_id="other"))

        def send(data):
            try:
                return guard.deliver(self.path, **data)
            except usage.UsageError as exc:
                return str(exc)

        changed = dict(FINAL, counters=dict(input_tokens=1, output_tokens=1, total_tokens=2))
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertCountEqual(pool.map(send, [FINAL, changed]), ["recorded", "run_conflict"])
        self.assertEqual(send(FINAL), "run_conflict")
        self.assertEqual(send(changed), "run_conflict")
        self.assertRaises(usage.UsageError, guard.register, self.path, **dict(BIND, run_id="new"))
        self.assertEqual(send(dict(FINAL, run_id="other")), "recorded")
        self.held("conflict")
        with closing(sqlite3.connect(self.path)) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM runs").fetchone(), (2,))

    def test_interrupted_upgrade_and_registration(self):
        usage.record(self.path, sample())
        self.assertEqual(self.cut("CREATE TABLE holds"), [71])
        guard.protect(self.path)
        self.assertEqual(self.cut("INSERT INTO holds"), [71])
        self.assertEqual(guard.outstanding(self.path), {})
        self.assertEqual(self.cut("registered"), [73])
        self.held()
        self.assertEqual(guard.deliver(self.path, **FINAL), "recorded")
        self.assertEqual(usage.summary(self.path)["counts"]["total"], 2100)

    def test_atomic_acknowledgement(self):
        guard.protect(self.path)
        guard.register(self.path, **BIND)
        for step in ("INSERT INTO runs", "DELETE FROM holds"):
            self.assertEqual(self.cut(step), [71])
            self.held()
            with closing(sqlite3.connect(self.path)) as db:
                self.assertEqual(db.execute("SELECT count(*) FROM runs").fetchone(), (0,))
        self.assertEqual(self.cut("committed"), [72])
        self.assertEqual(guard.outstanding(self.path), {})
        self.assertEqual(guard.deliver(self.path, **FINAL), "duplicate")
        self.assertEqual(usage.summary(self.path)["counts"]["total"], 900)

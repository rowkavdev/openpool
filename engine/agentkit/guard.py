"""Opt-in receipt holds for a trusted local host. No grants, dispatch or automatic replay."""
from . import receipts, usage


def protect(path):
    """Upgrade a verified, quiescent period once. Never create or clear a ledger."""
    with usage._ledger(path, True) as db:
        usage._check(db.execute("PRAGMA user_version").fetchone() == (0,), "invalid_ledger")
        totals = usage._Totals()
        for rid, raw in db.execute("SELECT run_id,data FROM runs"):
            totals.add(usage._stored(rid, raw))
        db.execute(usage.HOLDS)
        db.execute(f"PRAGMA application_id={usage.GUARDED_ID}")


def register(path, *, run_id, source, model, issue, effort=None):
    """Bind one independently approved attempt. Wait for commit before any possible charge."""
    meta = usage._attempt_meta(dict(run_id=run_id, source=source, model=model, issue=issue, effort=effort))
    with usage._ledger(path, True, access="guard") as db:
        usage._check(not db.execute("SELECT 1 FROM holds WHERE state='conflict' LIMIT 1").fetchone(),
                     "run_conflict")
        used = db.execute("SELECT 1 FROM runs WHERE run_id=? UNION ALL SELECT 1 FROM holds WHERE run_id=?",
                          (run_id, run_id)).fetchone()
        usage._check(not used, "attempt_reused")
        db.execute("INSERT INTO holds VALUES(?,?,'waiting')", (run_id, usage._encode(meta)))


def outstanding(path):
    """Private host recovery only. Never report attempt IDs to a chooser."""
    # A writable open allows SQLite to recover an interrupted transaction.
    with usage._ledger(path, True, access="guard") as db:
        return dict(db.execute("SELECT run_id,state FROM holds"))


def deliver(path, *, run_id, counters, ended_at):
    """Accept a final observation or exact redelivery, even after the original grant expires."""
    usage._check(type(run_id) is str and 1 <= len(run_id) <= 64, "unknown_attempt")
    with usage._ledger(path, True, access="guard") as db:
        hold = db.execute("SELECT binding,state FROM holds WHERE run_id=?", (run_id,)).fetchone()
        prior = db.execute("SELECT data FROM runs WHERE run_id=?", (run_id,)).fetchone()
        usage._check(hold or prior, "unknown_attempt")
        if prior:
            meta = usage._attempt_meta(usage._stored(run_id, prior[0]))
        else:
            usage._check(type(hold[0]) is str, "invalid_ledger")
            binding = usage.decode(hold[0].encode())
            usage._keys(binding, {"schema", "provider", "source", "issue", "model", "run_id", "effort"})
            meta = usage._attempt_meta(binding)
        if hold:
            usage._check(hold[1] == "waiting", "run_conflict")
            usage._check(meta["run_id"] == run_id and usage._encode(meta) == hold[0], "invalid_ledger")

        # The host supplies no replacement metadata. Commit any hold before surfacing the error.
        try:
            source = meta["source"]
            values = counters if source == "codex-app" else receipts._counters(source, counters)
            envelope = dict(run_id=run_id, source=source, model=meta["model"], issue=meta["issue"],
                            effort=meta["effort"], ended_at=ended_at, usage=values)
            data = usage._encode(usage.normalize(envelope))
        except usage.UsageError:
            if not hold:
                db.execute("INSERT INTO holds VALUES(?,?,'waiting')", (run_id, usage._encode(meta)))
                db.commit()
            raise
        if prior and prior[0] != data:
            db.execute("INSERT OR REPLACE INTO holds VALUES(?,?,'conflict')", (run_id, usage._encode(meta)))
            db.commit()
            raise usage.UsageError("run_conflict")
        if not prior:
            db.execute("INSERT INTO runs VALUES(?,?)", (run_id, data))
        if hold:
            db.execute("DELETE FROM holds WHERE run_id=?", (run_id,))
        return "duplicate" if prior else "recorded"

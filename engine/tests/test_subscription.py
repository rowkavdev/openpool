"""Offline checks with an injected Unix clock and invented observations."""
from dataclasses import FrozenInstanceError, replace
import unittest

from agentkit.subscription import Finished, Sample, begin, update

T = 2_000_000_000


def sample(dt=0, weekly=81, session=32, **flags):
    rows = [dict(minutes=10080, used=weekly, resetAt=T + 20000)]
    if session is not None:
        rows.append(dict(minutes=300, used=session, resetAt=T + 900))
    data = dict(openpool=1, kind="codex-windows", observedAt=T + dt, windows=rows)
    return replace(Sample(data, allowed=True, complete=True, accounted=True), **flags)


def start():
    return begin(sample(), now=T, weekly=4, session=6)


class SubscriptionTests(unittest.TestCase):
    def test_all_valid_integer_grants_and_both_pressure_directions(self):
        for i in (0, 1):
            for used in range(100):
                for points in range(1, 101 - used):
                    counters, grants = [0, 0], [100, 100]
                    counters[i], grants[i] = used, points
                    initial = begin(sample(0, *counters), now=T, weekly=grants[0], session=grants[1])
                    self.assertEqual(initial.windows[i].left, points)
                    limit = used + points
                    counters[i] = limit - 1
                    state = update(initial, sample(1, *counters), now=T+1)
                    self.assertEqual(state.windows[i].left, 1)
                    offer = update(state, sample(1, *counters), now=T+1, action="offer")
                    self.assertEqual(offer.status, "offer_one")
                    self.assertFalse(offer.authorized)
                    counters[i] = limit
                    stop = update(offer, sample(2, *counters), now=T+2, action=Finished(T+1, T+1))
                    self.assertEqual(stop.status, "closed")
                    self.assertEqual(stop.reason, ("weekly_cap", "session_cap")[i])
                    self.assertEqual(stop.windows[i].left, 0)
                    self.assertEqual(stop.windows[1-i].left, 100)

    def test_fixed_points_and_external_use(self):
        state = start()
        for dt in range(1, 4):
            state = update(state, sample(dt, 81+dt), now=T+dt)
            self.assertEqual([w.ceiling for w in state.windows], [85, 38])
            self.assertEqual([w.left for w in state.windows], [4-dt, 6])
        stop = update(state, sample(4, 84, 40), now=T+4, action="offer")
        self.assertEqual(stop.reason, "session_cap")
        self.assertIs(update(stop, sample(5), now=T+5, action="offer"), stop)

    def test_review_changed_reading_before_offer(self):
        state = start()
        for dt in (1, 2):
            state = update(state, sample(dt, 82), now=T+dt, action="offer")
            self.assertEqual(state.reason, "review_change")
        state = update(state, sample(2, 82), now=T+2)
        self.assertEqual(state.status, "ready")
        self.assertEqual(update(state, sample(2, 82), now=T+2, action="offer").status, "offer_one")

    def test_refresh_never_releases_a_slot(self):
        state = update(start(), sample(), now=T+1, action="offer")
        for dt, action in enumerate(["refresh", "offer", "refresh"], 2):
            state = update(state, sample(dt, 82), now=T+dt, action=action)
            self.assertEqual(state.reason, "pending")
            self.assertEqual(state.pending_since, T+1)
        for dt, end in [(4, 3), (5, 0), (6, 7), (7, 7)]:
            state = update(state, sample(dt, 82), now=T+dt, action=Finished(T+1, T+end))
            self.assertEqual(state.reason, "need_later_reading")
        state = update(state, sample(8, 82, 35), now=T+8, action=Finished(T+1, T+7))
        self.assertEqual(state.status, "ready")
        self.assertEqual([w.left for w in state.windows], [3, 3])
        state = update(state, sample(9, 82, 35), now=T+9, action="offer")
        self.assertEqual(state.pending_since, T+9)
        state = update(state, sample(10, 82, 35), now=T+10, action=Finished(T+1, T+7))
        self.assertEqual(state.reason, "wrong_offer")

    def test_no_settlement_by_counter_inference(self):
        state = update(start(), sample(), now=T, action="offer")
        done = Finished(T, T+1)
        for dt, clear in [(2, False), (2, True), (3, None), (3, 1)]:
            state = update(state, sample(dt, 82, accounted=clear), now=T+dt, action=done)
            self.assertEqual(state.reason, "unaccounted")
        state = update(state, sample(4, 82), now=T+4, action=done)
        self.assertEqual(state.status, "ready")
        self.assertIsNone(state.pending_since)

    def test_freshness_and_reset_boundaries(self):
        state = update(start(), sample(), now=T+119)
        self.assertEqual(state.status, "ready")
        state = update(state, sample(), now=T+120, action="offer")
        self.assertEqual(state.reason, "stale")
        state = update(state, sample(121, 83), now=T+121)
        self.assertEqual(state.windows[0].left, 2)
        self.assertEqual(update(state, sample(899, 83), now=T+899).status, "ready")
        self.assertEqual(update(state, sample(899, 83), now=T+900).reason, "reset")
        self.assertEqual(begin(sample(), now=T+120, weekly=1, session=1).reason, "stale")

    def test_no_replay_or_replacement(self):
        changed = sample(2)
        changed.reading["windows"][0]["resetAt"] += 1
        state = update(start(), sample(1, 82), now=T+1)
        for data, dt, reason in [
            (sample(2), 2, "counter_change"), (sample(1, 83), 2, "counter_change"),
            (sample(0, 82), 2, "older_reading"), (sample(3), 2, "observation_time"),
            (sample(0), 0, "clock"), (changed, 2, "reset_changed"),
            (sample(2, 83, allowed=False), 2, "blocked"),
            (sample(2, complete=False), 2, "incomplete"),
            (sample(2, session=None), 2, "window_set"),
        ]:
            stop = update(state, data, now=T+dt, action="offer")
            self.assertEqual((stop.status, stop.reason), ("closed", reason))
            self.assertIs(update(stop, sample(3, 82), now=T+3, action="offer"), stop)

    def test_explicit_weekly_only(self):
        data = sample(session=None)
        state = begin(data, now=T, weekly=19, session=None)
        self.assertEqual(state.windows[0].ceiling, 100)
        self.assertEqual(update(state, sample(1), now=T+1).reason, "window_set")
        self.assertEqual(begin(sample(), now=T, weekly=4, session=None).reason, "window_set")
        self.assertEqual(begin(data, now=T, weekly=4, session=2).reason, "window_set")
        self.assertEqual(update(state, sample(1, 100, None), now=T+1).reason, "weekly_cap")

    def test_reject_unknowns_and_invalid_grants(self):
        for bad in [None, False, 0, 1.0, -1, 20]:
            self.assertEqual(begin(sample(), now=T, weekly=bad, session=1).status, "closed")
        for bad in [True, 0, 1.0, -1, 69]:
            self.assertEqual(begin(sample(), now=T, weekly=1, session=bad).status, "closed")
        for data in (None, replace(sample(), reading=None), sample(allowed=1),
                     sample(complete=1), sample(accounted=1), sample(1)):
            self.assertEqual(begin(data, now=T, weekly=1, session=1).status, "closed")

    def test_strict_input(self):
        for field, value in [("openpool", True), ("kind", "other"), ("observedAt", float(T)),
                             ("windows", None), ("extra", 0)]:
            data = sample()
            data.reading[field] = value
            self.assertEqual(update(start(), data, now=T, action="offer").status, "closed")
        for field, value in [("used", False), ("used", -1), ("used", 101), ("minutes", 10080),
                             ("resetAt", T), ("resetAt", T+18001), ("extra", 1)]:
            data = sample()
            data.reading["windows"][1][field] = value
            self.assertEqual(begin(data, now=T, weekly=1, session=1).status, "closed")
        data = sample()
        data.reading["windows"].reverse()
        self.assertEqual(begin(data, now=T, weekly=1, session=1).status, "closed")

    def test_detach_and_freeze(self):
        data = sample()
        state = begin(data, now=T, weekly=1, session=1)
        data.reading["windows"].clear()
        self.assertEqual(state.windows[1].ceiling, 33)
        with self.assertRaises(FrozenInstanceError):
            state.windows[0].ceiling = 100

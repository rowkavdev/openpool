"""In-process gateway replay. Only fake upstream data, a temporary database and a stub renderer."""
from contextlib import redirect_stderr
from io import StringIO
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / p) for p in ("gateway", "engine", "engine/tests", ".")]
import server
import start
from registry.api import App
from registry.observed import ObservedDirectory
from registry.scale import ServiceObservedDirectory, LANES
from registry.store import TTL, set_state, iso
from scale_lab import Metered
from test_observed import A, B, Fake, NOW

DETAIL = "/v1/repos/" + A
CARD = "/openpool/repo/" + A + ".svg"
PROFILE = "/v1/contributors/sampledev"
BADGE = "/openpool/contributor/sampledev.png"


class Refresh(unittest.TestCase):
    def setUp(self):
        for target in ("socket.socket", "socket.getaddrinfo", "server.operator_authorization",
                       "server.operator_public_app", "registry.github.PublicREST._get"):
            self.enterContext(patch(target, side_effect=AssertionError(target)))
        self.tmp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.seed()

    def seed(self, *, profile=False, service=False, fixture=False):
        self.origin = Metered(5000) if service else Fake()
        cls = ServiceObservedDirectory if service else ObservedDirectory
        path = self.tmp / ("test%d.sqlite" % len(list(self.tmp.iterdir())))
        self.d = cls(path, self.origin, clock=self.origin.clock, fixture=fixture)
        for slug in ((A, B) if profile else (A,)):
            if profile:
                self.origin.add_pr(slug, 5)
            self.d.submit("https://github.com/" + slug)
        self.origin.calls.clear()
        self.origin.now += TTL//2
        self.app = self.gateway(True)

    def gateway(self, enabled=False):
        return server.Gateway(App(self.d), ROOT/"site", lambda data, *_: data,
                              refresh_known=enabled)

    def begin(self, path, status=200, method="GET", app=None, **fields):
        path, _, query = path.partition("?")
        env = dict(PATH_INFO=path, QUERY_STRING=query, SERVER_PORT="1",
                   REMOTE_ADDR=server.HOST, HTTP_HOST=server.HOST+":1",
                   REQUEST_METHOD=method, **fields)
        results = []
        iterator = (app or self.app)(env, lambda s,h: results.append((int(s[:3]),dict(h))))
        data = next(iterator)
        self.assertEqual(results[0][0], status)
        if method != "HEAD":
            self.assertEqual(len(data), int(results[0][1]["Content-Length"]))
        return data, iterator

    def read(self, *args, **kwargs):
        data, iterator = self.begin(*args, **kwargs)
        self.assertEqual(list(iterator), [])
        return data

    def test_explicit_public_only(self):
        with redirect_stderr(StringIO()), self.assertRaises(SystemExit):
            start.parse_args(["--refresh-known"])
        with self.assertRaises(ValueError):
            server.validate_operator_options(False, False, False, True)
        self.assertFalse(start.parse_args(["--public"]).refresh_known)
        args = start.parse_args(["--public", "--refresh-known"])
        with patch.object(start, "endpoint", return_value=(Path(__file__), Path(__file__))), \
             patch("registry.api.PublicREST", return_value=self.origin):
            app = start.app_at(self.tmp/"factory", args)
            self.assertTrue(app.refresh_known)
            self.assertFalse(app.discover)
            self.assertIsInstance(app.registry.directory, ObservedDirectory)
        self.read(DETAIL, app=self.gateway())
        self.assertFalse(self.origin.calls)
        self.seed(fixture=True)
        self.read(CARD)
        self.assertFalse(self.origin.calls)

    def test_half_hour_midnight_and_hot_card(self):
        # Shift the verification to 23:30 UTC, then sample both sides of UTC midnight.
        self.origin.now = NOW + 45000
        self.d.submit("https://github.com/" + A)
        base = self.origin.now
        self.origin.calls.clear()
        for age, calls in ((1799,0), (1800,12), (3599,0), (3600,12), (5400,12), (7200,12)):
            self.origin.now = base + age
            for _ in range(20):
                self.read(CARD)
            self.assertEqual(len(self.origin.calls), calls)
            self.origin.calls.clear()
        self.assertEqual(json.loads(self.read(DETAIL))["asOf"], iso(base + 7200))

    def test_response_before_refresh_and_updated_value_on_next_get(self):
        self.origin.repos[A]["issues"] = []
        body, iterator = self.begin(DETAIL)
        self.assertEqual(json.loads(body)["available"], 8)
        self.assertFalse(self.origin.calls)
        self.assertEqual(list(iterator), [])
        self.assertEqual(json.loads(self.read(DETAIL))["available"], 0)
        self.assertEqual(len(self.origin.calls), 12)
        self.assertTrue(all(p.startswith("/repos/" + A) for p in self.origin.calls))

    def test_all_direct_formats_and_exact_detail(self):
        for path in ["/v1/repos/"+A.upper(), CARD,
                     CARD[:-3]+"png", CARD+".zip", CARD[:-3]+"png.zip?theme=dark"]:
            with self.subTest(path=path):
                self.read(path)
                self.assertEqual(len(self.origin.calls), 12)
                self.origin.calls.clear()
                self.origin.now += TTL//2

    def test_search_gate_independent_and_shared(self):
        self.app.discover = True
        with patch.object(self.d, "run_due") as search:
            self.read(DETAIL)
            self.read("/v1/search", method="HEAD")
            with self.app.busy:
                self.read("/v1/search")
            search.assert_not_called()
            self.read("/v1/search")
            search.assert_called_once_with(limit=1)
        self.assertEqual(len(self.origin.calls),12)

    def test_slow_check_crossing_expiry_never_serves_stale_during_io(self):
        self.origin.now = NOW + TTL - 1
        nested = []
        def advance(*_):
            self.origin.intercept = None
            self.origin.now += 10
            nested.append(self.read(CARD,404))
        self.origin.intercept = advance
        body, iterator = self.begin(DETAIL)
        self.assertEqual(json.loads(body)["asOf"], iso(NOW))
        self.assertFalse(self.origin.calls)
        list(iterator)
        self.assertEqual(len(nested),1)
        self.assertEqual(json.loads(self.read(DETAIL))["asOf"], iso(NOW+TTL-1))

    def test_render_that_crosses_expiry_never_refreshes(self):
        def slow(*_):
            self.origin.now = NOW + TTL
            return b"late"
        self.app.cards.render = slow
        self.read(CARD,404)
        self.assertFalse(self.origin.calls)

    def test_no_reads_for_errors_strangers_candidates_or_disconnect(self):
        with self.d.db(True) as db:
            db.execute("INSERT INTO work(slug,due) VALUES (?,?)", (B, NOW))
        for path, status in [(CARD+"?theme=bad",400), (DETAIL+"?x",400),
                             ("/v1/repos/"+B,404), (PROFILE,404), (BADGE,404),
                             ("/openpool/repo/example/unknown.svg",404),
                             (DETAIL+"/candidates",200), ("/",200), ("/v1/search",200)]:
            self.read(path, status)
        self.read(CARD+".zip",409, HTTP_X_OPENPOOL_SNAPSHOT="0"*64)
        self.read(DETAIL,403, HTTP_ORIGIN="https://invalid.example")
        self.assertEqual(self.read(CARD, method="HEAD"), b"")
        self.read(DETAIL, method="HEAD")
        _, iterator = self.begin(CARD)
        iterator.close()
        with patch.object(self.app.cards, "get", side_effect=ValueError):
            self.read(CARD,503)
        self.assertFalse(self.origin.calls)

    def test_old_or_future_evidence_is_never_permission(self):
        self.seed(profile=True)
        for delta in (-1,TTL,TTL+86400):
            self.origin.now = NOW + delta
            for path in (DETAIL,CARD,CARD+".zip",PROFILE,BADGE):
                self.assertEqual(json.loads(self.read(path,404)), {"error":"not_found"})
        self.assertFalse(self.origin.calls)

    def test_recheck_after_yield_on_expiry_removal_and_missing_work(self):
        for event in ("expire", "hide", "remove"):
            self.seed()
            _, iterator = self.begin(DETAIL)
            with self.d.db(True) as db:
                if event == "expire":
                    self.origin.now = NOW + TTL
                elif event == "hide":
                    db.execute("UPDATE projects SET visible=0")
                else:
                    db.execute("DELETE FROM work")
            list(iterator)
            self.assertFalse(self.origin.calls)

    def test_withdrawal_and_failure_never_replay_cached_image(self):
        for change in ("gone","disabled","identity","private","failed"):
            self.seed()
            item = self.origin.repos[A]
            if change == "gone":
                item["raw"] = None
            elif change == "disabled":
                item["raw"] = b'{"openpool":1,"enabled":false}'
            elif change == "identity":
                item["meta"]["id"] += 1
            elif change == "private":
                item["meta"].update(private=True, visibility="private")
            else:
                self.origin.limit = "/repos/"
            self.read(CARD)
            self.assertTrue(self.origin.calls)
            self.origin.calls.clear()
            self.origin.now += 500
            self.read(CARD,404)
            self.read(DETAIL,404)
            self.assertFalse(self.origin.calls)

    def test_one_authorized_project_per_contributor_get(self):
        self.seed(profile=True)
        self.read(PROFILE)
        self.assertEqual(self.origin.calls[0], "/repos/"+A)
        self.assertFalse(any("/repos/"+B in p for p in self.origin.calls))
        self.assertLessEqual(len(self.origin.calls), 45)
        self.origin.calls.clear()
        self.read(BADGE+".zip")
        self.assertEqual(self.origin.calls[0], "/repos/"+B)
        self.origin.calls.clear()
        self.read(BADGE)
        self.assertFalse(self.origin.calls)

    def test_withdrawn_profile_clears_all_grants(self):
        self.seed(profile=True)
        self.origin.profile("sampledev",772,None)
        self.read(BADGE)
        self.assertTrue(any("/sampledev/sampledev" in p for p in self.origin.calls))
        self.origin.calls.clear()
        self.read(PROFILE,404)
        self.read(BADGE,404)
        self.assertFalse(self.origin.calls)

    def test_sparse_profile_counts_only_still_current_links(self):
        self.seed(profile=True)
        self.assertEqual(json.loads(self.read(PROFILE))["projects"],2)
        self.origin.now = NOW + TTL
        self.assertEqual(json.loads(self.read(PROFILE))["projects"],1)
        self.assertFalse(any("/repos/"+B in p for p in self.origin.calls))

    def test_withdrawn_grant_while_waiting_for_writer(self):
        self.seed(profile=True)
        verify = self.d._verify
        def withdraw(*args, **kwargs):
            with self.d.db(True) as db:
                db.execute("DELETE FROM named")
            return verify(*args, **kwargs)
        with patch.object(self.d, "_verify", side_effect=withdraw):
            self.read(PROFILE)
        self.assertFalse(self.origin.calls)
        self.read(PROFILE,404)

    def test_busy_or_concurrent_reader_coalesces(self):
        # Interleave a second request during the first upstream call, without a worker.
        nested = []
        def overlap(*_):
            self.origin.intercept = None
            nested.append(self.read(DETAIL))
        self.origin.intercept = overlap
        with self.app.busy:
            self.read(CARD)
        self.assertFalse(self.origin.calls)
        self.read(CARD)
        self.assertEqual(len(nested),1)
        self.assertEqual(len(self.origin.calls),12)

    def test_other_instance_wins_before_write_lock(self):
        other = ObservedDirectory(self.d.path, self.origin, clock=self.origin.clock)
        verify = self.d._verify
        def contend(*args, **kwargs):
            other.refresh_known("repo", A)
            return verify(*args, **kwargs)
        with patch.object(self.d, "_verify", side_effect=contend):
            self.read(DETAIL)
        self.assertEqual(len(self.origin.calls),12)

    def test_cooldowns_discovery_hints_and_backoff(self):
        with self.d.db(True) as db:
            set_state(db, "pause", self.origin.now+1)
        self.read(CARD)
        self.origin.now += 1
        with self.d.db(True) as db:
            db.execute("UPDATE work SET due=due+100")
        self.read(DETAIL)
        with self.d.db(True) as db:
            db.execute("UPDATE work SET due=0")
        self.origin.now = NOW + 10
        self.read(DETAIL)
        self.assertFalse(self.origin.calls)

    def test_service_headroom_and_rolling_lane_are_preserved(self):
        self.seed(service=True)
        with self.d.db(True) as db:
            db.execute("INSERT INTO verification_load VALUES('due',?,?)",
                       (self.origin.now, LANES["due"][0]-44))
        self.read(CARD)
        self.assertFalse(self.origin.calls)
        self.origin.now += 61
        self.read(CARD)
        self.assertTrue(self.origin.calls)
        with self.d.db() as db:
            count = db.execute("SELECT n FROM verification_load WHERE lane='due' AND stamp=?",
                               (self.origin.now,)).fetchone()[0]
        self.assertEqual(count, len(self.origin.calls))
        self.assertLessEqual(count,45)


if __name__ == "__main__":
    unittest.main()

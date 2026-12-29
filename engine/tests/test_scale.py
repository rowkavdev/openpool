"""Frozen transport, no HTTP sockets or credentials. Run with unittest discover -s tests."""

from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import threading
import unittest
from unittest.mock import patch

from registry.api import App, make_public_app
from registry.fixture import NOW, issue
from registry.github import Refusal
from registry.scale import ServiceDirectory, ServiceObservedDirectory
from registry.store import Directory, state
from scale_lab import Metered, trial
from test_observed import A, B, DEV, SECRET_TEXT


def post(app, slug=A):
    return app.request("POST","/v1/check",json.dumps(dict(url="https://github.com/"+slug)).encode(),
                       "application/json")


class Scale(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name)/"test.sqlite"
        self.origin = Metered(5000)
        self.app = self.open()

    def open(self, cls=ServiceDirectory):
        return App(cls(self.path,self.origin,clock=self.origin.clock))

    def enqueue(self, *slugs):
        with self.app.directory.db(True) as db:
            db.executemany("INSERT OR REPLACE INTO work(slug,due) VALUES (?,?)",
                           [(slug,self.origin.now) for slug in slugs])

    def test_factory_is_explicit_and_separate_from_search(self):
        def forbidden():
            self.fail("No credential callback should be invoked")
        with self.assertRaises(Refusal):
            make_public_app(self.path,public_oauth=forbidden)
        with self.assertRaises(Refusal):
            make_public_app(self.path,allow_public_read=True,public_oauth=forbidden,
                            search_authorization=forbidden)
        with patch("registry.api.PublicREST",return_value=self.origin):
            app=make_public_app(self.path,allow_public_read=True)
            self.assertIs(type(app.directory),Directory)
        with patch("registry.scale.PublicAppREST",return_value=self.origin):
            app=make_public_app(self.path,allow_public_read=True,public_oauth=forbidden,
                                observe_accepted=True,discovery_get=lambda p,t:self.origin(p,t))
            app.directory.clock=self.origin.clock
            self.assertIs(type(app.directory),ServiceObservedDirectory)
            self.assertEqual(app.directory.run_due(limit=0)["discovery"],"page")
            self.assertEqual(post(app)[0],200)

    def test_private_and_missing_indistinguishable_without_content(self):
        self.origin.repos[A]["meta"].update(private=True,visibility="private")
        hidden=post(self.app)
        self.assertEqual(hidden,post(self.app,"example/nothing"))
        self.assertEqual(hidden,(404,{"error":"not_found"}))
        self.assertEqual(self.origin.calls,["/repos/"+A,"/repos/example/nothing"])
        self.assertEqual(self.app.directory.listing()["items"],[])
        self.assertFalse(self.app.directory.cache)

    def test_private_during_credit_clears_everything(self):
        app=self.open(ServiceObservedDirectory)
        self.origin.add_pr(A,7)
        self.assertEqual(post(app)[1]["merged"],1)
        self.origin.now+=60
        def private(path, result):
            if path.endswith("/pulls/7"):
                self.origin.repos[A]["meta"]["private"]=True
            return result
        self.origin.adjust=private
        self.assertEqual(post(app)[0],404)
        self.assertEqual(app.directory.listing()["items"],[])
        self.assertEqual(app.request("GET","/v1/contributors/"+DEV)[0],404)

    def test_changed_head_revalidates_file_and_withdrawal(self):
        self.assertEqual(post(self.app)[1]["available"],8)
        self.origin.now+=60
        self.origin.repos[A]["issues"].append(issue(99))
        self.assertEqual(post(self.app)[1]["available"],9)
        self.assertEqual(len(self.origin.calls),14)
        self.origin.now+=60
        self.origin.repos[A]["raw"]=b'{"openpool":1,"enabled":false}'
        self.assertEqual(post(self.app)[0],409)
        self.assertEqual(self.app.directory.listing()["items"],[])
        self.assertEqual(sum("/git/blobs/" in p for p in self.origin.calls),2)

    def test_profile_consent_and_credit_never_reused(self):
        app=self.open(ServiceObservedDirectory)
        self.origin.add_pr(A,5)
        self.assertEqual(post(app)[1]["merged"],1)
        self.assertEqual(app.request("GET","/v1/contributors/"+DEV)[0],200)
        self.origin.now+=60
        self.origin.repos[f"{DEV}/{DEV}"]["raw"]=b'{"openpool":1}'
        self.assertEqual(post(app)[1]["merged"],1)
        self.assertEqual(app.request("GET","/v1/contributors/"+DEV)[0],404)
        self.origin.now+=60
        self.origin.pages[A].clear()
        self.assertEqual(post(app)[1]["merged"],0)
        self.assertNotIn(SECRET_TEXT.encode(),self.path.read_bytes())

    def test_changed_branch_head_during_read_cannot_use_validator(self):
        def change(path,result):
            if "/issues?" in path:
                self.origin.repos[A]["raw"]+=b"\n"
            return result
        self.origin.adjust=change
        self.assertEqual(post(self.app)[0],409)
        self.assertEqual(self.origin.traffic[-1][1:],(200,True))
        self.assertEqual(self.app.directory.listing()["items"],[])

    def test_only_branch_rechecks_use_validators(self):
        self.assertEqual(post(self.app)[0],200)
        tags=[p for p,(_,_,conditional) in zip(self.origin.calls,self.origin.traffic) if conditional]
        self.assertEqual(tags,["/repos/"+A+"/git/ref/heads/main"])
        self.assertEqual(self.origin.spent[0],8)
        self.origin.now+=60
        self.assertEqual(post(self.open())[0],200)
        self.assertEqual(len(self.origin.calls),18)  # restart forces a full policy read
        self.assertEqual(self.origin.calls.count("/repos/"+A),4)

    def test_mismatched_or_unrequested_304_is_never_permission(self):
        def mismatch(path,result):
            status,h,d=result
            if status==304:
                h["etag"]='"changed"'
            return status,h,d
        self.origin.adjust=mismatch
        self.assertEqual(post(self.app)[0],503)
        self.origin.adjust=lambda path,r:(304,r[1],None)
        self.assertEqual(post(self.app)[0],503)
        self.assertEqual(self.app.directory.listing()["items"],[])

    def test_refuse_scoped_response_before_tree_read(self):
        def wrong_scope(path,result):
            result[1]["x-oauth-scopes"]="repo"
            return result
        self.origin.adjust=wrong_scope
        self.assertEqual(post(self.app),(503,{"error":"unavailable"}))
        self.assertEqual(len(self.origin.calls),1)

    def test_cooldown_after_provider_limit_and_restart(self):
        def limit(path,result):
            return 429,dict(result[1],**{"retry-after":"120"}),None
        self.origin.adjust=limit
        self.assertEqual(post(self.app)[0],429)
        self.origin.adjust=None
        reopened=self.open()
        self.origin.now+=119
        self.assertEqual(post(reopened,B)[0],429)
        self.assertEqual(len(self.origin.calls),1)
        self.origin.now+=2
        self.assertEqual(post(reopened,B)[0],200)

    def test_retains_primary_headroom_and_no_anonymous_fallback(self):
        self.origin.allowance=12
        self.assertEqual(post(self.app)[0],200)
        self.assertEqual(post(self.open(),B)[0],429)
        self.assertEqual(len(self.origin.calls),9)
        self.origin.now+=3600
        self.assertEqual(post(self.app,B)[0],200)

    def test_bad_auth_stops_traffic(self):
        self.origin.adjust=lambda p,r:(401,r[1],None)
        self.assertEqual(post(self.app)[0],503)
        self.assertEqual(post(self.open(),B)[0],429)
        self.assertEqual(len(self.origin.calls),1)

    def test_rolling_hour_counters_expire_without_sharing_lanes(self):
        with self.app.directory.db(True) as db:
            db.execute("INSERT INTO verification_load VALUES ('manual',?,891)", (NOW-3500,))
        self.assertEqual(post(self.open())[0],429)
        self.assertEqual(self.origin.calls,[])
        self.enqueue(B)
        self.assertEqual(self.app.directory.run_due()["checked"],1)
        self.origin.now+=100
        self.assertEqual(post(self.app)[0],200)

    def test_rejected_upstream_validator_never_leaks_into_next_check(self):
        def no_echo(path,result):
            if result[0]==304:
                result[1].pop("etag",None)
            return result
        self.origin.adjust=no_echo
        self.assertEqual(post(self.app)[0],503)
        self.origin.adjust=None
        self.assertEqual(post(self.app)[0],200)
        self.assertFalse(self.origin.traffic[-8][2])

    def test_two_contenders_coalesce_on_one_recent_check(self):
        barrier=threading.Barrier(2)
        def run(app):
            barrier.wait(timeout=5)
            return post(app)[0]
        with ThreadPoolExecutor(max_workers=2) as workers:
            self.assertEqual(sorted(workers.map(run,[self.app,self.open()])),[200,429])
        self.assertEqual(len(self.origin.calls),9)
        self.assertEqual(self.app.directory.get("repo",A)["available"],8)
        self.origin.now+=30
        self.assertEqual(post(self.app)[0],200)

    def test_manual_burst_cannot_deprive_due_work(self):
        self.enqueue(A,B)
        answers=[]
        for i in range(10):
            slug=f"example/extra{i}"
            self.origin.add(slug)
            answers.append(post(self.app,slug)[0])
        self.assertEqual(answers,[200]*7+[429]*3)
        self.assertEqual(self.open().directory.run_due(limit=2)["checked"],2)
        self.assertEqual(len(self.origin.calls),81)
        self.origin.now+=60
        self.assertEqual(post(self.app,"example/extra9")[0],200)

    def test_due_work_preserves_manual_capacity_and_oldest_waiter(self):
        names=[f"example/wait{i:02d}" for i in range(12)]
        for name in names:
            self.origin.add(name)
        self.enqueue(*names)
        results=[self.app.directory.run_due(limit=2) for _ in range(6)]
        self.assertEqual(sum(r["checked"] for r in results),11)
        self.assertEqual(results[-1]["refused"],["rate_limited"])
        self.assertEqual(post(self.app)[0],200)
        self.origin.now+=60
        self.assertEqual(self.open().directory.run_due()["checked"],1)
        self.assertEqual(self.app.directory.get("repo",names[-1])["slug"],names[-1])

    def test_faulting_credit_backoff_and_next_waiter(self):
        self.enqueue(A,B)
        app=self.open(ServiceObservedDirectory)
        def fault(path,result):
            if path=="/repos/"+A and self.origin.calls.count(path)%3==0:
                return 500,result[1],None
            return result
        self.origin.adjust=fault
        for delay in (60,120,240,480,960,1920,3600):
            answer=app.directory.run_due(limit=2)
            self.assertIn("unavailable",answer["refused"])
            with app.directory.db() as db:
                self.assertEqual(db.execute("SELECT due FROM work WHERE slug=?",(A,)).fetchone()[0],
                                 self.origin.now+delay)
                self.assertEqual(state(db,"pause"),0)
            if delay==60:
                self.assertEqual(app.directory.get("repo",B)["slug"],B)
            self.origin.now+=delay

    def test_model_uses_measured_fixture_counts(self):
        for service,mixed,wire,charges in (
            (False,False,[60,0,60],[60,0,60]),
            (False,True,[60,0,60],[60,0,60]),
            (True,False,[90,50,50],[80,40,40]),
            (True,True,[171,135,135],[144,108,108])):
            with self.subTest(service=service,mixed=mixed):
                rows=trial(12 if mixed else 10,service=service,mixed=mixed)
                self.assertEqual([r[3] for r in rows],wire)
                self.assertEqual([r[4] for r in rows],charges)

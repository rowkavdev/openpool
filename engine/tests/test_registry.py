"""No real GitHub origin, account, scheduler, auth header or live factory in these tests."""

from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from http.client import HTTPConnection
from io import BytesIO
import json
from pathlib import Path
import tempfile
import threading
import unittest
from wsgiref.simple_server import make_server, WSGIRequestHandler

from registry.api import App
from registry.fixture import NOW, Origin, credit, issue, make_app
from registry.github import Refusal, Reader, policy
from registry.store import Directory, TTL, HOLD_TTL, state

CORE = dict(schema=1, kind="repo", slug="example/core", asOf="2026-12-29T11:00:00Z",
            available=6, claimed=2, merged=14, contributors=5, projects=None)
DEV = dict(schema=1, kind="contributor", slug="sampledev", asOf="2026-12-29T11:00:00Z",
           available=None, claimed=None, merged=8, contributors=None, projects=3)
BASE = "https://github.com/"
CHECK = "/v1/check"
MIME = "application/json"
URL = BASE+"example/docs"


def post(app, url=URL):
    return app.request("POST", CHECK, json.dumps({"url":url}).encode(), MIME)


class Base(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name)/"test.db"

    def get(self, target):
        return self.app.request("GET", "/v1/"+target)


class Contract(Base):
    def setUp(self):
        super().setUp()
        self.app = make_app(self.path)
        self.db = self.app.directory
        self.origin = self.db.public
        self.origin.calls.clear()

    def test_exact_records_no_remote_calls_for_reads(self):
        self.assertEqual(self.get("repos/EXAMPLE/Core"), (200, CORE))
        self.assertEqual(self.get("contributors/sampledev"), (200, DEV))
        report = self.get("search")[1]
        self.assertIn(CORE, report["items"])
        self.assertIn(DEV, report["items"])
        self.assertEqual(report["discovery"], "fixture")
        self.assertFalse(report["more"])
        self.assertEqual(self.get("contributors/demo-a")[0], 404)
        self.assertFalse(self.origin.calls)

    def test_fixture_database_cannot_be_used_as_public_data(self):
        with self.assertRaises(Refusal):
            Directory(self.path, self.origin, clock=self.origin.clock)
        self.assertFalse(self.origin.calls)

    def test_holds_expire_individually(self):
        with self.db.db() as db:
            rid,head=db.execute("SELECT rid,head FROM projects WHERE slug='example/core'").fetchone()
        self.db.attest("example/core",rid,head,NOW,holds={1: NOW+10, 2: NOW+90})
        self.origin.now += 10
        data=self.get("repos/example/core")[1]
        self.assertEqual((data["claimed"],data["available"]),(1,7))
        self.assertIsNone(data["merged"])

    def test_search_and_prefix(self):
        for q, expected in (("EXAMPLE%2Fc", [CORE]), ("saMple", [DEV]), ("notfound", [])):
            self.assertEqual(self.get("search?q="+q), (200, dict(items=expected, more=False, discovery="fixture")))
        for q in ("q=x&q=y","x=b","q=%25","q=../%27","q=%00"):
            self.assertEqual(self.get("search?"+q)[0], 400)

    def test_unindexed_without_search_then_reopen(self):
        self.assertEqual(self.get("repos/example/docs")[0], 404)
        status, result = post(self.app, "https://github.com/Example/Docs/")
        self.assertEqual(status, 200)
        self.assertEqual(result["slug"], "example/docs")
        self.assertEqual(result,dict(CORE,slug="example/docs",available=2,claimed=None,
                                     merged=None,contributors=None))
        self.assertEqual(len(self.origin.calls), 9)
        self.assertTrue(all(p.startswith("/repos/example/docs") for p in self.origin.calls))
        self.assertEqual(make_app(self.path).request("GET","/v1/repos/example/docs"), (200,result))

    def test_failure_codes(self):
        for name, code, why in (("missing",404,"no_config"),("disabled",409,"disabled"),
                                ("broken",422,"invalid_config"),("not-in-fixture",404,"not_found")):
            self.assertEqual(post(self.app, BASE+"example/"+name), (code,{"error":why}))
            self.assertEqual(self.get("repos/example/"+name)[0], 404)

    def test_invalid_destinations_make_no_request(self):
        for url in (None, 42, {}, "http://github.com/a/b", URL+".git", URL+"?x", URL+"#main",
                    URL+"/issues", URL+"/.", URL+"\n", BASE+"a/..", BASE+"../b",
                    BASE+"a/%2fb", BASE+"a/b\\c", "https://github.com:443/a/b",
                    "https://github.com.other/a/b", "https://x@github.com/a/b",
                    "https://github.com@other/a/b", "file:///a/b", BASE+"b/é"):
            self.assertEqual(post(self.app,url),(400,{"error":"invalid_url"}))
        self.assertFalse(self.origin.calls)

    def test_no_public_mutation_api(self):
        for endpoint in ("attest","ledger","claim","discover","attribution","refresh","publish"):
            self.assertEqual(self.app.request("POST","/v1/"+endpoint,b"{}",MIME)[0],404)
        for body in (b'{"url":"a","url":"b"}', b"x"*513, b'[]', b'{"url":"x","metrics":{}}'):
            self.assertEqual(self.app.request("POST",CHECK,body,MIME)[0],400)
        self.assertEqual(self.app.request("POST",CHECK,b"{}","text/plain")[0],400)
        self.assertFalse(self.origin.calls)

    def test_wsgi_rejects_cross_site_and_bad_frame(self):
        for change in (dict(HTTP_SEC_FETCH_SITE="cross-site"),dict(CONTENT_LENGTH="513"),
                       dict(HTTP_TRANSFER_ENCODING="chunked"),dict(CONTENT_LENGTH="bad")):
            env=dict(REQUEST_METHOD="POST",PATH_INFO=CHECK,CONTENT_TYPE=MIME,CONTENT_LENGTH="2")
            env["wsgi.input"]=BytesIO(b"{}")
            env.update(change)
            status=[]
            self.app(env,lambda s,h:status.append(s))
            self.assertTrue(status[0].startswith("400"))
        self.assertFalse(self.origin.calls)

    def test_loopback_wsgi_then_close(self):
        class Quiet(WSGIRequestHandler):
            def log_message(self, *args):
                pass
        with make_server("127.0.0.1", 0, self.app, handler_class=Quiet) as server:
            server.timeout = 3
            worker = threading.Thread(target=server.handle_request)
            worker.start()
            connection = HTTPConnection("127.0.0.1", server.server_port, timeout=3)
            try:
                connection.request("POST", CHECK, json.dumps(dict(url=URL)), {"Content-Type":MIME})
                reply = connection.getresponse()
                self.assertEqual(reply.status,200)
                self.assertEqual(reply.getheader("X-OpenPool-Discovery"),"fixture")
                self.assertEqual(json.loads(reply.read())["slug"],"example/docs")
            finally:
                connection.close()
                worker.join(4)
            self.assertFalse(worker.is_alive())

    def test_parallel_submissions_preserve_one_record(self):
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _:post(self.app), range(2)))
        self.assertEqual(results[0][0],200)
        self.assertEqual(results[0],results[1])
        self.assertEqual(len(self.get("search?q=example/docs")[1]["items"]),1)

    def test_ledger_requires_explicit_complete_authorized_facts(self):
        with self.db.db() as db:
            rid,head=db.execute("SELECT rid,head FROM projects WHERE slug='example/core'").fetchone()
        def replace(rows):
            self.db.attest("example/core",rid,head,NOW,accepted=rows)
        for key in ("authorized","merged","linked"):
            with self.assertRaises(Refusal):
                replace([dict(credit(1,"sampledev"),**{key:False})])
        with self.assertRaises(Refusal):
            replace([credit(1,"sampledev"),credit(1,"demo-b")])
        self.assertEqual(self.get("repos/example/core")[1],CORE)
        replace([credit(1,"sampledev")]*2)
        record = self.get("repos/example/core")[1]
        self.assertEqual((record["merged"],record["contributors"]),(1,1))
        self.assertIsNone(record["claimed"])
        self.db.attribution([])
        self.assertEqual(self.get("contributors/sampledev")[0],404)
        self.assertFalse(self.get("search?q=sample")[1]["items"])

    def test_expiry_and_stale_snapshots(self):
        self.origin.now += HOLD_TTL
        row = self.get("repos/example/core")[1]
        self.assertEqual(row,dict(CORE,claimed=None,available=8))
        self.origin.now = NOW+TTL
        self.assertEqual(self.get("repos/example/core")[0],404)
        self.assertEqual(self.get("contributors/sampledev")[0],404)
        self.assertEqual(self.get("search")[1]["items"],[])

    def test_withdrawal_recomputes_contributor_scope(self):
        self.origin.repos["example/core"]["raw"]=b'{"openpool":1,"enabled":false}'
        self.assertEqual(post(self.app, BASE+"example/core")[0],409)
        self.assertEqual(self.get("repos/example/core")[0],404)
        self.assertEqual(self.get("contributors/sampledev")[1],dict(DEV,merged=4,projects=2))
        self.origin.repos["example/core"]["raw"]=b'{"openpool":1}'
        self.assertIsNone(post(self.app,BASE+"example/core")[1]["merged"])

    def test_repo_changed_or_hidden(self):
        item=self.origin.repos["example/core"]
        original=deepcopy(item["meta"])
        for attrs in (dict(archived=True),dict(private=True),dict(visibility="private"),
                      dict(disabled=True),dict(fork=True),dict(mirror_url="example"),
                      dict(full_name="other/core"),dict(id=12345)):
            item["meta"] = dict(original, **attrs)
            self.assertEqual(post(self.app,BASE+"example/core")[0],409)
            self.assertEqual(self.get("repos/example/core")[0],404)
            item["meta"]=original
            self.assertEqual(post(self.app,BASE+"example/core")[0],200)
        del self.origin.repos["example/core"]
        self.assertEqual(post(self.app,BASE+"example/core")[0],404)
        self.assertEqual(self.get("repos/example/core")[0],404)

    def test_no_identity_transfer(self):
        original = self.origin.repos["example/core"]
        moved = self.origin.add("other/core")
        moved["meta"]["id"]=original["meta"]["id"]
        self.assertEqual(post(self.app,BASE+"other/core")[0],409)
        self.assertEqual(self.get("repos/example/core")[0],404)
        self.assertEqual(self.get("repos/other/core")[0],404)


class Discovery(Base):
    def setUp(self):
        super().setUp()
        self.origin=Origin()
        self.docs=self.origin.repos["example/docs"]
        self.db=Directory(self.path,self.origin,clock=self.origin.clock)
        self.app=App(self.db)

    def reopen(self, search=None):
        return Directory(self.path,self.origin,search=search,clock=self.origin.clock)

    def change(self, f):
        def get(path, timeout):
            status,headers,data=self.origin(path,timeout)
            return f(path,status,headers,data) or (status,headers,data)
        self.db.public=get

    def test_minimal_and_advanced_contracts(self):
        self.assertEqual(self.get("search")[1]["discovery"],"unconfigured")
        self.assertEqual(post(self.app)[0],200)
        self.assertEqual(self.reopen(self.origin).listing()["discovery"],"limited")
        rules = Path(__file__).with_name("project_policies.json")
        for project in json.loads(rules.read_text(encoding="utf-8")):
            self.assertTrue(policy(json.dumps(project).encode(), project["repository"])["labels"])
        self.docs["raw"]=b'{"openpool":1,"labels":["bug"]}'
        self.assertEqual(Reader(self.origin,self.origin.clock).inspect("example/docs")[3],[])

    def test_invalid_minimal_configs(self):
        for data in (b'{}', b'{"openpool":true}', b'{"openpool":1,"openpool":1}',
                     b'{"openpool":2}', b'{"openpool":1,"labels":[]}',b'{"openpool":1,"enabled":0}',
                     b'{"openpool":1,"labels":["bug","Bug"]}',b'{"openpool":1,"run":"ignored"}',
                     b" "*65537):
            self.docs["raw"]=data
            self.assertEqual(post(self.app),(422,{"error":"invalid_config"}))

    def test_minimal_candidates_without_ledger_and_withdrawal(self):
        self.assertEqual(self.docs["raw"], b'{"openpool":1}')
        self.docs["issues"] = [issue(1), issue(2, "help wanted"), issue(3,"bug"),
                               dict(issue(4), pull_request={}), dict(issue(5), assignees=[{}])]
        self.docs["issues"][0]["labels"].append({"name":"help wanted"})
        result = dict(CORE,slug="example/docs",available=2,claimed=None,merged=None,contributors=None)
        self.assertEqual(post(self.app),(200,result))
        self.assertEqual(self.get("search?q=example/d")[1]["items"],[result])
        self.docs["issues"] = [issue(1, "bug")]
        self.assertEqual(post(self.app),(200,dict(result,available=0)))
        self.docs["issues"] = [issue(n) for n in range(1,202)]
        self.assertEqual(post(self.app),(200,dict(result,available=None)))
        self.docs["raw"] = None
        self.assertEqual(post(self.app),(404,{"error":"no_config"}))
        self.assertEqual(self.get("repos/example/docs")[0],404)
        self.assertEqual(self.get("search")[1]["items"],[])

    def test_search_only_stages_hints_and_never_lists_unverified(self):
        self.origin.indexed = ["example/docs","example/disabled","example/missing"]
        db = self.reopen(self.origin)
        self.assertEqual(db.run_due(limit=0)["discovery"],"page")
        self.assertEqual(db.listing()["items"],[])
        db.run_due(limit=2)
        db.run_due(limit=2)
        self.assertEqual([r["slug"] for r in db.listing()["items"]],["example/docs"])
        self.assertEqual(db.get("repo","example/docs")["available"],2)

    def test_tree_modes_reject_symlinks_executables_submodules(self):
        for key,mode in (("tree_mode","120000"),("tree_mode","160000"),("mode","120000"),
                         ("mode","100755"),("mode","160000")):
            original=self.docs[key]
            self.docs[key]=mode
            self.assertEqual(post(self.app)[0],422)
            self.docs[key]=original
        self.assertFalse(any("/git/blobs/" in x or "/contents/" in x for x in self.origin.calls))

    def test_substitution_and_truncation(self):
        for route, vals in (("/git/trees/",dict(truncated=True)),("/git/blobs/",dict(content="AAAA")),
                            ("/git/commits/",dict(sha="a"*40)),("/git/ref/",dict(ref="refs/tags/main"))):
            def corrupt(path,status,headers,data):
                if route in path:
                    data.update(vals)
            self.change(corrupt)
            self.assertEqual(post(self.app)[0],503)
            self.assertEqual(self.get("repos/example/docs")[0],404)

    def test_default_branch_and_head_checked_twice(self):
        self.docs["meta"]["default_branch"]="release/docs"
        self.assertEqual(post(self.app)[0],200)
        def changed(path,*_):
            if "/issues?" in path:
                self.docs["raw"]=b'{"openpool":1,"enabled":false}'
        self.change(changed)
        self.assertEqual(post(self.app)[0],409)
        self.assertEqual(self.get("repos/example/docs")[0],404)

    def test_renamed_or_transient_unknown_unavailable(self):
        for status in (301,302,500):
            self.db.public=self.origin
            self.assertEqual(post(self.app)[0],200)
            self.change(lambda p,s,h,d:(status,dict(h,location="ignored"),None))
            self.assertEqual(post(self.app)[0],409 if status<400 else 503)
            self.assertEqual(self.get("repos/example/docs")[0],404)

    def test_issue_page_limits_no_followed_links(self):
        self.docs["issues"]=[issue(n) for n in range(1,202)]
        self.assertIsNone(Reader(self.origin,self.origin.clock).inspect("example/docs")[3])
        self.assertEqual(len(self.origin.calls),10)
        self.assertTrue(all(x.startswith("/repos/example/docs") for x in self.origin.calls))
        self.docs["issues"].pop()
        self.assertEqual(len(Reader(self.origin,self.origin.clock).inspect("example/docs")[3]),200)

    def test_short_page_with_more_data_never_presents_partial_count(self):
        def misleading(path,status,headers,data):
            if "/issues?" in path:
                headers["link"] = '<https://example.invalid/skip>; rel="next"'
        self.change(misleading)
        status, record = post(self.app)
        self.assertEqual(status,200)
        self.assertIsNone(record["available"])
        self.assertFalse(any("example.invalid" in path for path in self.origin.calls))

    def test_discovery_resume_dedup_and_bounded_listing(self):
        self.origin.indexed=[]
        for i in range(26):
            slug=f"example/lib{i:02d}"
            self.origin.add(slug)
            self.origin.indexed.append(slug)
        self.origin.indexed.append("example/lib00")
        db=self.reopen(self.origin)
        self.assertEqual(db.run_due(limit=2)["checked"],2)
        self.assertEqual(len(self.origin.calls),19)
        self.origin.now+=61
        db=self.reopen(self.origin)
        db.run_due(limit=0)
        self.assertIn("page=2",self.origin.calls[-1])
        with db.db() as con:
            self.assertEqual(state(con,"page"),1)
            self.assertEqual(con.execute("SELECT count(*) FROM work").fetchone()[0],26)
        for _ in range(12):
            db.run_due(limit=2)
        self.assertEqual(len(db.listing()["items"]),20)
        self.assertTrue(db.listing()["more"])
        self.assertEqual(len(db.listing("example/lib2")["items"]),6)
        with self.assertRaises(Refusal):
            db.run_due(limit=3)
        self.origin.now+=901
        self.assertEqual(db.run_due()["checked"],0)

    def test_incomplete_page_never_advanced(self):
        def partial(path,timeout):
            s,h,d=self.origin(path,timeout)
            d["incomplete_results"]=True
            return s,h,d
        db=self.reopen(partial)
        self.assertEqual(db.run_due()["discovery"],"unavailable")
        self.assertEqual(db.listing()["items"],[])
        with db.db() as con:
            self.assertEqual(state(con,"page"),0)
        self.assertEqual(post(self.app)[0],200)

    def test_separate_search_limits_and_anonymous_check(self):
        def limited(path,timeout):
            assert path.startswith("/search/code?")
            return 429,{"retry-after":"90"},None
        db=self.reopen(limited)
        self.assertEqual(db.run_due()["discovery"],"rate_limited")
        self.assertEqual(self.reopen(limited).run_due()["discovery"],"waiting")
        self.assertEqual(post(self.app)[0],200)
        self.assertTrue(all(x.startswith("/repos/") for x in self.origin.calls))

    def test_manual_rate_limit_survives_restart(self):
        self.change(lambda p,s,h,d:(403,{"x-ratelimit-remaining":"0",
            "x-ratelimit-reset":str(NOW+300)},None))
        self.assertEqual(post(self.app)[0],429)
        fresh=App(self.reopen())
        self.origin.now+=299
        self.assertEqual(post(fresh)[0],429)
        self.assertEqual(len(self.origin.calls),1)
        self.origin.now+=2
        self.assertEqual(post(fresh)[0],200)

    def test_recurring_review_detects_disappearance(self):
        self.assertEqual(post(self.app)[0],200)
        self.docs["raw"]=None
        self.origin.now+=TTL//2
        self.assertEqual(self.reopen().run_due()["refused"],["no_config"])
        self.assertEqual(self.get("repos/example/docs")[0],404)

    def test_transport_failure_redacted(self):
        def offline(*_):
            raise OSError("fictional upstream details")
        self.db.public=offline
        self.assertEqual(post(self.app),(503,{"error":"unavailable"}))

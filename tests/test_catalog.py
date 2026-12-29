"""Run with python -B tests/test_catalog.py from a source checkout. All origins fictional."""
from contextlib import redirect_stderr, redirect_stdout
import io
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import catalog
from registry.fixture import Origin


class CatalogTests(unittest.TestCase):
    def setUp(self):
        blocked = patch.object(catalog.PublicREST, "_get", side_effect=AssertionError("No sockets"))
        self.network = blocked.start()
        self.addCleanup(blocked.stop)
        self.origin = Origin()
        self.slug = "example/core"
        self.core = self.origin.repos[self.slug]

    def tearDown(self):
        self.network.assert_not_called()

    def collect(self, read=None, repos=None, search=None):
        return catalog.collect(read or self.origin, repos=repos or (),
                               search=None if repos else search or self.origin, clock=self.origin.clock)

    def test_verified_minimal(self):
        seen = []

        def search(path, timeout):
            self.assertTrue(path.startswith("/search/code?q=is%3Apublic+"))
            seen.append(path)
            return self.origin(path, timeout)

        result, calls, failed = self.collect(search=search)
        self.assertEqual(result, [self.origin.now, sorted(self.origin.indexed)])
        self.assertEqual((calls, len(seen), failed), (24, 1, False))
        self.assertTrue(all(p.startswith("/repos/") and not any(k in p for k in
                            ("/issues", "/pulls", "/users", "/contents")) for p in self.origin.calls[1:]))
        self.assertEqual(self.origin.calls.count("/repos/example/core"), 2)

    def test_removed_disabled_bad_file_and_profile(self):
        for raw in (None, b'{"openpool":1,"enabled":false}', b'{"openpool":1,"profile":true}',
                    b'{"openpool":1,"openpool":1}', b'{"openpool":true}', b"bad"):
            with self.subTest(raw=raw):
                self.core["raw"] = raw
                self.assertEqual(self.collect(repos=[self.slug])[0][1], [])

    def test_policy_not_supported_by_checker(self):
        self.core["raw"] = (b'{"version":1,"enabled":true,"repository":"example/core",'
                            b'"label":"openpool:ready","lease_minutes":10,"issues":{}}')
        reader = catalog.Reader(self.origin, self.origin.clock)
        head = reader.head("/repos/" + self.slug, "main")
        self.assertIn("allow", reader.read_policy(self.slug, None, head)[1])
        self.assertEqual(self.collect(repos=[self.slug])[0][1], [])

    def test_metadata_and_modes(self):
        for key,value in (("disabled",True),("private",True),("fork",True),("archived",True),
                          ("mirror_url","mirror"),("visibility","internal"),("full_name","example/moved")):
            with self.subTest(key=key),patch.dict(self.core["meta"],{key:value}):
                self.assertEqual(self.collect(repos=[self.slug])[0][1],[])
        with patch.dict(self.core,mode="120000"):
            self.assertEqual(self.collect(repos=[self.slug])[0][1],[])

    def test_hint_and_verification_require_same_identity_and_blob(self):
        self.origin.indexed=[self.slug]
        for key,value in (("sha","a"*40),("path","openpool.json"),("id",1001),
                          ("full_name","<script>/injected"),("fork",True),("private",True)):
            def search(path,timeout):
                status,h,page=self.origin(path,timeout)
                hit=page["items"][0]
                hit["repository"]=hit["repository"].copy()
                (hit if key in ("sha","path") else hit["repository"])[key]=value
                return status,h,page
            self.assertEqual(self.collect(search=search)[0][1],[],key)

    def test_ambiguous_identity(self):
        self.origin.indexed=[self.slug,"example/web"]
        self.core["meta"]["id"]=self.origin.repos["example/web"]["meta"]["id"]
        self.assertEqual(self.collect()[0][1],[])
        self.assertEqual(self.collect(repos=self.origin.indexed)[0][1],[])

    def test_final_rechecks_and_stale_data(self):
        for fault in ("rename","transfer","branch","head","truncated","cache","redirect"):
            calls=[]
            def read(path,timeout):
                calls.append(path)
                st,h,data=self.origin(path,timeout)
                if len(calls)==8:
                    if fault=="rename":data["full_name"]="example/moved"
                    if fault=="transfer":data["id"]+=9
                    if fault=="branch":data["default_branch"]="new"
                    if fault=="cache":h["age"]="1"
                    if fault=="redirect":st=301
                if fault=="head" and len(calls)==7:data["object"]["sha"]="a"*40
                if fault=="truncated" and "/trees/" in path:data["truncated"]=True
                return st,h,data
            self.assertEqual(self.collect(read,[self.slug])[0][1],[],fault)

    def test_search_failure_does_not_verify(self):
        def partial(path,timeout):
            st,h,data=self.origin(path,timeout)
            data["incomplete_results"]=True
            return st,h,data
        result,calls,stopped=self.collect(search=partial)
        self.assertEqual((result[1],calls,stopped),([],0,True))

    def test_caps(self):
        self.origin.indexed=[]
        for n in range(32):
            name=f"example/lib-{n}"
            self.origin.add(name)
            self.origin.indexed.append(name)
        result,calls,stopped=self.collect()
        self.assertEqual((len(result[1]),calls,stopped,len(self.origin.calls)),(5,40,False,41))

    def test_interrupt_and_quota(self):
        for reason in ("low","quota","error"):
            def read(path,timeout):
                st,h,data=self.origin(path,timeout)
                if reason=="quota":return 429,{},None
                if reason=="low":h["x-ratelimit-remaining"]="12"
                if reason=="error":raise OSError()
                return st,h,data
            result,calls,stopped=self.collect(read)
            self.assertEqual((result[1],calls,stopped),([],1,True))

    def test_stop_keeps_only_completed_checks(self):
        def read(path, timeout):
            if path == "/repos/example/tools":
                return 429,{},None
            return self.origin(path,timeout)
        result,calls,stopped=self.collect(read)
        self.assertEqual((result[1],calls,stopped),([self.slug],9,True))

    def test_tails_after_rejections(self):
        bad=[]
        for n in range(6):
            name=f"example/rejected-{n}"
            self.origin.add(name)["meta"]["archived"]=True
            bad.append(name)
        self.origin.indexed=bad+[self.slug]
        result,calls,stopped=self.collect()
        self.assertEqual((result[1],calls,stopped),([self.slug],14,False))

    def test_snapshot_cannot_start_stale(self):
        def delayed(path,timeout):
            result=self.origin(path,timeout)
            if len(self.origin.calls)==8:self.origin.now+=3600
            return result
        self.assertEqual(self.collect(delayed,[self.slug]),(None,8,True))

    def test_cli_explicit_and_empty(self):
        with tempfile.TemporaryDirectory() as root,redirect_stdout(io.StringIO()),redirect_stderr(io.StringIO()):
            target=Path(root)/"find"
            def call(*options):
                return catalog.main(["--out",str(target),*options],get=self.origin,
                                    search_get=self.origin,clock=self.origin.clock)
            for flags in [[],["--discover"],["--repo",self.slug],["--public","--empty"],
                          ["--public","--repo","bad/path/name"],["--public","--repo","a/a"],
                          ["--public","--repo",self.slug,"--repo","Example/Core"]]:
                with self.assertRaises(SystemExit):call(*flags)
            self.assertEqual(call("--empty"),0)
            self.assertEqual(self.origin.calls,[])
            expected = (catalog.SOURCE / "index.html").read_bytes().replace(
                b"../../site/index.html", b"../setup/index.html")
            self.assertEqual((target / "index.html").read_bytes(), expected)
            with self.assertRaises(SystemExit):call("--public","--discover")
            self.assertEqual(self.origin.calls,[])
            target=Path(root)/"fresh"
            self.assertEqual(call("--public","--repo","Example/Core"),0)
            self.assertEqual(len(self.origin.calls),8)
            self.assertIn("example/core",(target/"index.html").read_text(encoding="utf8"))

    def test_discovery_cli_rebuild_without_old_rows(self):
        with tempfile.TemporaryDirectory() as root,redirect_stdout(io.StringIO()):
            for i in range(2):
                target=Path(root)/str(i)
                self.assertEqual(catalog.main(["--public","--discover","--out",str(target)],
                    get=self.origin,search_get=self.origin,clock=self.origin.clock),0)
                page=(target/"index.html").read_text(encoding="utf8")
                self.assertEqual(self.slug in page,i==0)
                self.assertNotIn(str(self.core["meta"]["id"]),page)
                self.assertNotIn("help wanted",page)
                self.core["raw"]=None

    def test_cli_withholds_snapshot_if_clock_moves_during_export(self):
        original = Path.write_bytes
        for delta in (-1, catalog.TTL):
            with self.subTest(delta=delta), tempfile.TemporaryDirectory() as root:
                target = Path(root) / "find"
                def delay(path, data):
                    result = original(path, data)
                    if path.name == "find.js":
                        self.origin.now += delta
                    return result
                with patch.object(Path, "write_bytes", delay), redirect_stderr(io.StringIO()):
                    status = catalog.main(["--public", "--repo", self.slug, "--out", str(target)],
                                          get=self.origin, clock=self.origin.clock)
                self.assertEqual(status, 1)
                self.assertFalse(target.exists())

    def test_renderer_refuses_injection(self):
        with tempfile.TemporaryDirectory() as root,self.assertRaises(catalog.Refusal):
            catalog.export(Path(root)/"bad",[self.origin.now,["example/</template>"]])


if __name__=="__main__":
    unittest.main()

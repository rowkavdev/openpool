"""Only public-shaped fictional data. No live transport, server, credentials or scheduler."""

from contextlib import redirect_stdout
from copy import deepcopy
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from check_discovery import Index, config, park, sample, slug
from registry.api import App
from registry.fixture import Origin
from registry.github import Reader, Refusal, SIZES
from registry.store import Directory, set_state, state


class RangeTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name)/"db.sqlite"
        self.origin = Origin()
        self.index = Index(self.origin)
        self.reopen()

    def reopen(self):
        self.db = Directory(self.path,self.origin,search=self.index,clock=self.origin.clock)

    def step(self, expect="page", *, delay=60):
        count = len(self.index.pages)
        self.assertEqual(self.db.run_due(limit=0)["discovery"],expect)
        self.assertEqual(len(self.index.pages),count+1)
        self.assertEqual(self.db.run_due(limit=0)["discovery"],"waiting")
        park(self.db,self.origin.now+86400)
        self.origin.now += delay
        self.reopen()

    def test_one_sweep_1500_hits_and_manual_recovery(self):
        with redirect_stdout(StringIO()):
            hints,pages=sample()
        self.assertEqual(len(hints),1360)
        self.assertEqual(len(pages),57)
        self.assertEqual(len(set(pages)),57)
        self.assertIn(slug(1200,34),hints)
        self.assertNotIn(slug(14,1139),hints)
        self.assertTrue(all(1 <= n <= 40 for _,n in pages))

    def test_exact_byte_boundaries_and_no_arbitrary_filters(self):
        self.assertEqual(list(map(len,[config(n) for n in (14,15,16)])),[14,15,16])
        last=13
        for label in SIZES[1:]:
            bounds=[int(s) for s in label.split("..")]
            self.assertEqual(bounds[0],last+1)
            last=bounds[-1]
        self.assertEqual(last,65536)
        reader=Reader(self.index,self.origin.clock)
        for band,page in [(True,1),(42,1),("14",1),(-1,1),(1,41),(1,0)]:
            with self.assertRaises(Refusal):
                reader.search(page,band)
        self.assertEqual(self.index.pages,[])

    def test_real_queue_reaches_a_late_size_class_without_parking(self):
        # The broad window and first 14-byte page contain inaccessible repositories.
        # The larger file would never appear on those first forty broad pages.
        self.index.rows=[(14,i) for i in range(1000)]+[(1200,0)]
        name=slug(1200,0)
        repo=self.origin.add(name)
        repo["raw"]=config(1200)
        repo["meta"]["id"]=120000000
        for page in range(7):
            self.assertEqual(self.db.run_due(limit=2)["discovery"],"page")
            if page < 6:
                self.assertEqual(self.db.listing()["items"],[])
            for _ in range(12):
                if not self.db.discovery_status()["due"]:
                    break
                self.db.run_due(limit=2)
            self.origin.now+=60
        self.assertEqual(len(self.index.pages),7)
        self.assertEqual(self.index.pages[-1],("1024..65536",1))
        self.assertEqual(self.db.discovery_status()["refused"],{"not_found":25})
        self.assertEqual(len(self.origin.calls),34)
        self.assertEqual([item["slug"] for item in self.db.listing()["items"]],[name])
        self.assertEqual(self.db.get("repo",name)["available"],2)

    def test_same_size_saturation_gets_a_bounded_honest_signal(self):
        self.index.rows=[(14,i) for i in range(1001)]
        for _ in range(46):
            self.step()
        info=self.db.discovery_status()
        self.assertEqual(info["rounds"],1)
        self.assertFalse(info["exhaustive"])
        self.assertTrue(info["ranges"][1]["at_cap"])
        self.assertEqual(info["ranges"][1]["reported_excess"],1)
        self.assertEqual(info["ranges"][2]["total"],0)
        self.assertEqual(self.db.run_due()["discovery"],"waiting")
        self.assertEqual(self.db.listing(),{"discovery":"limited","items":[],"more":False})
        self.assertFalse(self.origin.calls)

    def test_exact_cap_and_round_robin_restart(self):
        self.index.rows=self.index.rows[:1000]
        for _ in range(8):
            self.step()
        self.assertEqual(self.index.pages,[("",1)]+[(s,1) for s in SIZES[1:]]+[("14",2)])
        info=self.db.discovery_status()
        self.assertTrue(info["split"])
        self.assertEqual(info["ranges"][1]["reported_excess"],0)
        self.assertTrue(info["ranges"][1]["at_cap"])

    def test_old_cursor_and_single_small_query(self):
        self.index.rows=self.index.rows[:27]
        with self.db.db(True) as conn:
            conn.execute("DROP TABLE discovery_ranges")
            set_state(conn,"page",2)
        self.reopen()
        self.step()
        self.assertEqual(self.index.pages,[("",2)])
        self.assertFalse(self.db.discovery_status()["split"])
        with self.db.db() as conn:
            self.assertEqual(state(conn,"page"),1)
            self.assertEqual(conn.execute("SELECT count(*) FROM work").fetchone()[0],2)

    def test_bad_hit_skipped_valid_neighbors_preserved_no_private_diagnostics(self):
        self.index.rows=self.index.rows[:8]
        def mutate(size,page,headers,data):
            hits=data["items"]
            hits[0]=None
            hits[1]["repository"].update(private=True,full_name="private/unpublished")
            hits[2]["path"]="src/.github/openpool.json"
            hits[3]["repository"].pop("id")
            hits[4]["sha"]="wrong"
            hits[5]=deepcopy(hits[6])
            hits[5]["sha"]="a"*40
            return 200,headers,data
        self.index.alter=mutate
        self.step()
        info=self.db.discovery_status()
        self.assertNotIn("private/unpublished",str(info))
        row=info["ranges"][0]
        self.assertEqual((row["malformed"],row["skipped"],row["duplicates"]),(4,2,1))
        with self.db.db() as conn:
            self.assertEqual([r[0] for r in conn.execute("SELECT slug FROM work")],[slug(14,7)])
        self.assertEqual(App(self.db).request("GET","/v1/search")[1]["items"],[])

    def test_repeated_incomplete_broad_query_and_deferred_band_retry(self):
        def partial(size,page,headers,data):
            if size in ("","14"):
                data["incomplete_results"]=True
            return 200,headers,data
        self.index.alter=partial
        for _ in range(3):
            self.step("unavailable")
        info=self.db.discovery_status()
        self.assertTrue(info["split"])
        self.assertEqual(info["ranges"][0]["incomplete"],2)
        self.assertEqual(info["ranges"][1]["page"],1)
        self.assertEqual(info["ranges"][1]["problem"],"incomplete")
        with self.db.db() as conn:
            self.assertEqual(conn.execute("SELECT count(*) FROM work").fetchone()[0],0)
        for _ in range(18):
            self.step()
            if self.db.discovery_status()["rounds"]:
                break
        self.assertEqual(self.db.discovery_status()["rounds"],1)
        self.origin.now+=900
        self.index.alter=None
        self.step()
        self.assertEqual(self.index.pages[-1],("14",1))
        self.assertIsNone(self.db.discovery_status()["ranges"][1]["problem"])

    def test_short_last_page_does_not_advance(self):
        self.index.rows=self.index.rows[:27]
        self.step()
        def short(size,page,headers,data):
            data["items"].pop()
            return 200,headers,data
        self.index.alter=short
        self.step("unavailable")
        row=self.db.discovery_status()["ranges"][0]
        self.assertEqual((row["problem"],row["page"],row["failed"]),("malformed_page",2,1))
        self.index.alter=None
        self.step()
        self.assertEqual(self.index.pages[-1],("",2))

    def test_provider_pause_applies_to_every_band_and_survives_restart(self):
        self.step()
        self.index.alter=lambda s,p,h,d:(429,{"retry-after":"130"},None)
        self.step("rate_limited",delay=129)
        self.assertEqual(self.db.run_due(limit=0)["discovery"],"waiting")
        self.assertEqual(len(self.index.pages),2)
        self.origin.now+=1
        self.index.alter=None
        self.step()
        self.assertEqual(self.index.pages[-1],("15",1))
        self.assertEqual(self.db.discovery_status()["ranges"][1]["page"],1)

    def test_backpressure_does_not_lose_cursor(self):
        with self.db.db(True) as conn:
            conn.executemany("INSERT INTO work(slug,due) VALUES (?,?)",
                             [(f"example/test{i}",self.origin.now) for i in range(50)])
        self.assertEqual(self.db.run_due(limit=0)["discovery"],"backlog")
        self.assertEqual(self.db.discovery_status()["due"],50)
        self.assertFalse(self.index.pages)
        park(self.db,self.origin.now+5000)
        self.step()
        self.assertEqual(self.index.pages,[("",1)])

    def test_inaccessible_and_withdrawn_verification_remain_unlisted(self):
        self.index.rows=self.index.rows[:3]
        for i in range(3):
            repo=self.origin.add(slug(14,i))
            repo["meta"]["id"]=1400000+i
        del self.origin.repos[slug(14,0)]
        self.origin.repos[slug(14,1)]["meta"]["private"]=True
        self.origin.repos[slug(14,2)]["raw"]=None
        self.db.run_due(limit=2)
        self.db.run_due(limit=2)
        self.assertEqual(self.db.listing()["items"],[])
        self.assertEqual(self.db.discovery_status()["refused"],
                         dict(not_found=1,not_eligible=1,no_config=1))
        self.assertNotIn("example/",str(self.db.discovery_status()))

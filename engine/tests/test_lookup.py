"""Search frozen, fictional SQLite records. No network or account access."""

from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from urllib.parse import quote

from registry.fixture import NOW, make_app
from registry.store import TTL


class Lookup(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "sample.db"
        self.app = make_app(self.path)
        self.store = self.app.directory
        self.store.public.calls.clear()

    def tearDown(self):
        self.assertFalse(self.store.public.calls)

    def add(self, names, *, checked=NOW, visible=1):
        with self.store.db(True) as db:
            db.executemany("INSERT INTO projects(slug,checked,issues,visible) VALUES (?,?, '[]', ?)",
                           ((name, checked, visible) for name in names))

    def find(self, text):
        code, data = self.app.request("GET", "/v1/search?q=" + quote(text, safe=""))
        self.assertEqual(code, 200)
        self.assertEqual(set(data), {"items", "more", "discovery"})
        for row in data["items"]:
            self.assertEqual(set(row), {"schema","kind","slug","asOf","available","claimed",
                                        "merged","contributors","projects"})
        return [row["slug"] for row in data["items"]], data["more"]

    def test_existing_store_and_exact_results_beyond_first_page(self):
        self.add([f"team{i:03d}/core-lab" for i in range(600)] + ["zzz/core"])
        with self.store.db(True) as db:
            db.execute("DROP INDEX project_basename")  # previous schema
            before = db.execute("""SELECT slug FROM projects WHERE visible=1 AND checked>? AND checked<=?
                                   AND slug>=? AND slug<? ORDER BY slug LIMIT 21""",
                                (NOW-TTL, NOW, "core", "core~")).fetchall()
            self.assertEqual(before, [])
            self.assertEqual(db.execute("SELECT count(*) FROM projects").fetchone()[0],604)
        self.app = make_app(self.path)
        self.store = self.app.directory
        with self.store.db() as db:
            self.assertIn("project_basename", [row[1] for row in db.execute("PRAGMA index_list(projects)")])
            self.assertEqual(db.execute("SELECT count(*) FROM projects").fetchone()[0],604)
            self.assertEqual(db.execute("SELECT count(*) FROM credits").fetchone()[0],18)
        names,more = self.find("CoRe")
        self.assertTrue(more)
        self.assertEqual(names, ["example/core","zzz/core"] + [f"team{i:03d}/core-lab" for i in range(18)])
        self.assertEqual(self.find("ZZZ/CORE"), (["zzz/core"],False))
        self.assertEqual(self.find("team599/CORE-LAB"), (["team599/core-lab"],False))
        self.assertEqual(self.find("core"), (names,more))

    def test_exact_then_prefix_then_literal_middle_with_stable_ties(self):
        self.add(["aaa/precore", "zzz/core", "core/core-plus", "core/core", "bbb/core-next", "core/tools"])
        self.assertEqual(self.find("CORE"), (["core/core", "example/core", "zzz/core", "bbb/core-next",
                                             "core/core-plus", "core/tools", "aaa/precore"],False))
        self.assertEqual(self.find("core/core"), (["core/core","core/core-plus"],False))
        self.assertEqual(self.find("or"),([],False))
        self.assertEqual(self.find("e/c"),(["core/core","core/core-plus","example/core"],False))

    def test_punctuation_is_literal_and_wildcards_rejected(self):
        self.add(["org/a_b", "org/axb", "org/a.b", "org/a-b"])
        for raw in ("a_b", "a.b", "a-b"):
            self.assertEqual(self.find(raw), (["org/"+raw],False))
        for bad in ("%", "a*b", "a?b", "a[b]", "'", "@", "@a/b", "@@name", "x"*141, "K"):
            self.assertEqual(self.app.request("GET","/v1/search?q="+quote(bad))[0],400)

    def test_handles_require_opt_in_and_live_credits(self):
        self.add(["zzz/sampledev","sampledev/test"])
        self.assertEqual(self.find("@Samp"),(["sampledev"],False))
        self.assertEqual(self.find("@PLEDEV"),(["sampledev"],False))
        self.assertEqual(self.find("sampledev")[0],["sampledev","zzz/sampledev","sampledev/test"])
        self.assertEqual(self.find("demo-a"),([],False))
        self.store.attribution([])
        self.assertEqual(self.find("@sampledev"),([],False))
        self.store.attribution(["sampledev"])
        with self.store.db(True) as db:
            db.execute("UPDATE evidence SET at=?", (NOW-TTL,))
        self.assertEqual(self.find("@sampledev"),([],False))
        self.assertEqual(self.find("sampledev")[0],["zzz/sampledev","sampledev/test"])

    def test_hidden_future_and_expired_results_never_fill_the_page(self):
        self.add(["hidden/core", "hidden/zcore", "core-hidden/test"], visible=0)
        self.add(["old/core", "old/zcore"], checked=NOW-TTL)
        self.add(["new/core", "new/zcore"], checked=NOW+1)
        self.assertEqual(self.find("core"),(["example/core"],False))
        self.store.public.now += TTL+2
        self.assertEqual(self.find("core"),([],False))
        self.assertEqual(self.find("@sampledev"),([],False))

    def test_more_includes_lookahead_in_middle_matches(self):
        self.add([f"org/run{i:02d}" for i in range(20)])
        self.assertFalse(self.find("run")[1])
        self.add(["org/overrun"])
        self.assertTrue(self.find("run")[1])
        self.assertEqual(self.find("org/overrun"), (["org/overrun"],False))

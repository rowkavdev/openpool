"""In-process public REST simulation. These cases cannot open a socket."""
from copy import deepcopy
import json
from pathlib import Path
import tempfile
import unittest
from urllib.parse import parse_qs

from registry.api import App
from registry.fixture import Origin, NOW, credit
from registry.observed import ObservedDirectory, MAX_PULLS
from registry.store import Directory, HOLD_TTL, TTL, state

A, B = "example/core", "example/tools"
DEV, OTHER = "sampledev", "quietdev"
TAG = "openpool:accepted"
FLAG = b'{"openpool":1,"profile":true}'
SECRET_TEXT = "NEVER_STORE_THIS_ISSUE_OR_PR_BODY"


def who(login, uid):
    return dict(login=login, id=uid, type="User")


class Fake(Origin):
    def __init__(self):
        super().__init__()
        self.pages = {A: [], B: []}
        self.details = {}
        self.cut = set()
        self.limit = None
        self.intercept = None
        self.profile(DEV, 772)

    def profile(self, name, uid, raw=FLAG):
        account = self.add(name + "/" + name)
        account["raw"] = raw
        account["meta"]["owner"] = who(name, uid)
        return account

    def add_pr(self, slug, n, name=DEV, uid=772, tag=TAG, merged=True):
        repo = "https://api.github.com/repos/" + slug
        identity = who(name, uid)
        row = dict(number=n, state="closed", user=identity, repository_url=repo,
                   labels=[dict(id=88, name=tag)], title=SECRET_TEXT, body=SECRET_TEXT,
                   pull_request=dict(url=repo + "/pulls/" + str(n)))
        self.pages[slug].append(row)
        detail = deepcopy(row)
        detail.update(base=dict(repo=deepcopy(self.repos[slug]["meta"])),
                      merged=merged, merged_at="2026-12-20T13:11:01Z" if merged else None,
                      merge_commit_sha="4" * 40 if merged else None)
        self.details[slug, n] = detail
        return row

    def __call__(self, path, timeout):
        assert path.startswith(("/repos/","/search/code?")) and 0 < timeout <= 4
        if path.startswith("/search/code?"):
            return super().__call__(path, timeout)
        code, headers, result = super().__call__(path, timeout)
        bare, _, query = path.partition("?")
        _, _, org, project, *parts = bare.split("/")
        slug = org + "/" + project
        if self.limit and self.limit in path:
            return 429, dict(headers, **{"retry-after":"75"}), None
        if parts == ["issues"] and parse_qs(query)["state"] == ["closed"]:
            assert parse_qs(query) == dict(labels=[TAG], state=["closed"], per_page=["100"],
                                           page=["1"], sort=["created"], direction=["asc"])
            if slug in self.cut:
                headers["link"] = '<https://ignored.invalid/no>; rel="next"'
            result = deepcopy(self.pages.get(slug, []))
        if parts and parts[0] == "pulls":
            code, result = 200, deepcopy(self.details[slug, int(parts[1])])
        if self.intercept:
            self.intercept(path, result, headers)
        return code, headers, result


class ObservedTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "db.sqlite"
        self.origin = Fake()
        self.reopen()

    def reopen(self):
        self.directory = ObservedDirectory(self.path, self.origin, clock=self.origin.clock)
        self.api = App(self.directory)

    def refresh(self, slug=A, status=200):
        status_code, record = self.api.request("POST", "/v1/check", json.dumps(
            dict(url="https://github.com/" + slug)).encode(), "application/json")
        self.assertEqual(status_code, status, record)
        return record

    def profile(self, name=DEV, status=200):
        code, record = self.api.request("GET", "/v1/contributors/" + name)
        self.assertEqual(code, status, record)
        items = self.directory.listing(name)["items"]
        self.assertEqual(items, [record] if status == 200 else [])
        return record

    def both(self):
        self.origin.add_pr(A, 5)
        self.origin.add_pr(A, 6)
        self.origin.add_pr(B, 5)
        self.refresh()
        self.refresh(B)
        self.assertEqual(self.profile()["merged"], 3)

    def test_two_projects_no_seed_no_private_names_or_prose(self):
        self.origin.add_pr(A, 1, DEV.upper())
        self.origin.add_pr(A, 2)
        self.origin.add_pr(A, 3, OTHER, 818)
        self.origin.add_pr(B, 1)
        self.origin.add_pr(B, 2, OTHER, 818)
        a, b = self.refresh(), self.refresh(B)
        self.assertEqual((a["merged"], a["contributors"], b["merged"], b["contributors"]), (3,2,2,2))
        self.assertIsNone(a["claimed"])
        reads = len(self.origin.calls)
        self.reopen()
        self.assertEqual((self.profile()["merged"], self.profile()["projects"]), (3,2))
        self.profile(OTHER, 404)
        self.assertNotIn(OTHER, json.dumps(self.directory.listing()))
        self.assertEqual(len(self.origin.calls), reads)
        for sensitive in (OTHER, SECRET_TEXT):
            self.assertNotIn(sensitive.encode(), self.path.read_bytes())

    def test_closed_issues_unmerged_or_unrelated_tags_give_known_zero(self):
        self.origin.add_pr(A, 1).pop("pull_request")
        self.origin.add_pr(A, 2, merged=False)
        for i, name in enumerate(["OpenPool:accepted", TAG+"-test", "merged"], 3):
            self.origin.add_pr(A,i,tag=name)
        result = self.refresh()
        self.assertEqual((result["merged"], result["contributors"]), (0,0))
        self.assertEqual(sum("/pulls/" in path for path in self.origin.calls), 1)
        self.profile(status=404)

    def test_duplicate_exact_and_conflicting(self):
        row = self.origin.add_pr(A, 1)
        other = deepcopy(row)
        self.origin.pages[A].append(other)
        self.assertEqual(self.refresh()["merged"],1)
        other["user"]["id"] = 27
        self.assertIsNone(self.refresh()["merged"])
        self.profile(status=404)

    def test_incomplete_page_is_unknown_then_empty_is_zero(self):
        self.origin.add_pr(A,1)
        self.refresh()
        self.origin.cut.add(A)
        x = self.refresh()
        self.assertIsNone(x["merged"])
        self.assertIsNone(x["contributors"])
        self.profile(status=404)
        self.origin.cut.clear()
        self.origin.pages[A].clear()
        self.assertEqual(self.refresh()["merged"], 0)

    def test_partial_merge_or_inconsistent_metadata_never_count(self):
        self.origin.add_pr(A,1)
        detail = self.origin.details[A,1]
        for change in (dict(merged=1),dict(merged_at=None),dict(merged_at="2032-01-01T00:00:00Z"),
                       dict(merged_at="not-a-date"),dict(merge_commit_sha=None),dict(state="open"),
                       dict(base={"repo":self.origin.repos[B]["meta"]}),dict(user=who(DEV,998)),
                       dict(labels=[]),dict(labels=[dict(name=TAG,id=9)]),dict(number=True),
                       dict(user=None), dict(base=None)):
            with self.subTest(fields=list(change)):
                self.origin.details[A,1] = dict(detail, **change)
                self.assertIsNone(self.refresh()["merged"])
        self.profile(status=404)

    def test_missing_fields_wrong_repo_or_redirect_hint(self):
        row = self.origin.add_pr(A,1)
        for change in (dict(user=None),dict(labels=None),dict(repository_url="https://other.invalid/"),
                       dict(pull_request=dict(url="https://ignored.invalid/")), dict(state="open")):
            self.origin.pages[A] = [dict(row, **change)]
            self.assertIsNone(self.refresh()["merged"])
        self.assertFalse(any("invalid" in p for p in self.origin.calls))

    def test_global_revocation_then_new_grant_cannot_resurrect_other_project(self):
        self.both()
        account = self.origin.repos[DEV+"/"+DEV]
        account["raw"] = None
        self.assertEqual(self.refresh()["merged"], 2)
        self.reopen()
        self.profile(status=404)
        self.assertEqual(self.directory.get("repo",B)["merged"],1)
        account["raw"] = FLAG
        self.refresh()
        self.assertEqual(self.profile()["merged"],2)
        self.refresh(B)
        self.assertEqual(self.profile()["merged"],3)

    def test_profile_is_exact_public_regular_account_owned_file(self):
        self.origin.add_pr(A,1)
        for bad in [b'{"openpool":1}', b'{"openpool":true,"profile":true}',
                    b'{"openpool":1,"profile":false}', b'{"openpool":1,"profile":1}',
                    b'{"openpool":1,"profile":true,"extra":0}',
                    b'{"openpool":1,"profile":false,"profile":true}']:
            self.origin.profile(DEV,772,bad)
            self.assertEqual(self.refresh()["merged"],1)
            self.profile(status=404)
        for update in [dict(private=True), dict(archived=True), dict(fork=True),
                       dict(owner=who(DEV,773)), dict(owner=who(OTHER,772)),
                       dict(owner={**who(DEV,772),"type":"Organization"})]:
            self.origin.profile(DEV,772)["meta"].update(update)
            self.assertEqual(self.refresh()["merged"],1)
            self.profile(status=404)
        self.origin.profile(DEV,772)["mode"]="120000"
        self.assertEqual(self.refresh()["merged"],1)
        self.profile(status=404)

    def test_owner_change_on_second_metadata_read_revokes_everywhere(self):
        self.both()
        path = "/repos/"+DEV+"/"+DEV
        self.origin.calls.clear()
        def transfer(p, data, headers):
            if p==path and self.origin.calls.count(path)==2:
                data["owner"]["id"] += 1
        self.origin.intercept = transfer
        self.refresh()
        self.profile(status=404)

    def test_reused_name_never_inherits_prior_totals(self):
        self.both()
        self.origin.profile(DEV, 998)
        self.origin.pages[A].clear()
        self.origin.add_pr(A, 20, DEV, 998)
        self.refresh()
        self.assertEqual((self.profile()["merged"],self.profile()["projects"]),(1,1))

    def test_same_id_renamed_drops_old_login(self):
        self.both()
        self.origin.profile("newname",772)
        self.origin.pages[B].clear()
        self.origin.add_pr(B,33,"newname")
        self.refresh(B)
        self.profile(status=404)
        self.assertEqual(self.profile("newname")["merged"],1)

    def test_private_and_withdrawn_projects_leave_other_counts(self):
        self.both()
        self.origin.repos[A]["meta"]["private"] = True
        self.refresh(A,409)
        self.assertEqual(self.profile()["merged"],1)
        self.origin.repos[B]["raw"] = None
        self.refresh(B,404)
        self.profile(status=404)
        with self.directory.db() as db:
            for table in ("observed","named"):
                self.assertEqual(db.execute("SELECT count(*) FROM "+table).fetchone()[0],0)

    def test_project_moves_or_goes_private_during_observation(self):
        self.origin.add_pr(A,1)
        self.refresh()
        self.origin.calls.clear()
        def hide(p,data,headers):
            if p=="/repos/"+A and self.origin.calls.count(p)==3:
                data["private"]=True
        self.origin.intercept=hide
        self.refresh(status=409)
        self.profile(status=404)
        self.assertEqual(self.directory.listing()["items"],[])

    def test_changed_head_after_scan_rejects_snapshot(self):
        self.origin.add_pr(A,1)
        def advance(p,data,headers):
            if p=="/repos/"+A+"/git/ref/heads/main" and self.origin.calls.count(p)==3:
                data["object"]["sha"]="c"*40
        self.origin.intercept=advance
        self.refresh(status=409)
        self.profile(status=404)

    def test_rate_limit_for_profile_revokes_everywhere_and_persists(self):
        self.both()
        self.origin.limit = "/repos/"+DEV+"/"
        self.refresh(status=429)
        self.profile(status=404)
        self.reopen()
        reads = len(self.origin.calls)
        self.refresh(B,429)
        self.assertEqual(reads,len(self.origin.calls))
        with self.directory.db() as db:
            self.assertEqual(state(db,"pause"),NOW+75)
        self.origin.limit=None
        self.origin.now += 76
        self.refresh()
        self.assertEqual(self.profile()["merged"],2)

    def test_hold_age_unchanged_even_when_merge_status_unknown(self):
        self.origin.add_pr(A,1)
        self.refresh()
        with self.directory.db() as db:
            rid,head = db.execute("SELECT rid,head FROM projects WHERE slug=?",(A,)).fetchone()
        self.directory.attest(A,rid,head,NOW,holds={1:NOW+700},accepted=[credit(55,OTHER)])
        self.directory.attribution([OTHER])
        self.profile(OTHER,404)
        self.origin.now+=30
        self.origin.cut.add(A)
        result=self.refresh()
        self.assertEqual(result["claimed"],1)
        self.assertIsNone(result["merged"])
        before=Directory(self.path,self.origin,clock=self.origin.clock).get("repo",A)
        self.assertEqual(result["available"],before["available"])
        self.origin.now+=HOLD_TTL
        self.origin.cut.clear()
        result=self.refresh()
        self.assertIsNone(result["claimed"])
        self.assertEqual(result["merged"],1)
        with self.directory.db() as db:
            self.assertEqual(db.execute("SELECT at FROM evidence WHERE slug=?",(A,)).fetchone()[0],NOW)

    def test_budget_never_publishes_partial_totals(self):
        for i in range(1,MAX_PULLS+2):
            self.origin.add_pr(A,i)
        self.assertIsNone(self.refresh()["merged"])
        self.assertFalse(any("/pulls/" in x for x in self.origin.calls))
        self.origin.pages[A].pop()
        self.origin.calls.clear()
        self.assertEqual(self.refresh()["merged"],MAX_PULLS)
        self.assertLessEqual(len(self.origin.calls),45)

    def test_profile_budget_only_limits_names(self):
        for i in range(5):
            name="dev"+str(i)
            self.origin.profile(name,i+10)
            self.origin.add_pr(A,i+1,name,i+10)
        x=self.refresh()
        self.assertEqual((x["merged"],x["contributors"]),(5,5))
        self.assertEqual(sum(x["kind"]=="contributor" for x in self.directory.listing()["items"]),2)
        self.assertLessEqual(len(self.origin.calls),45)

    def test_lookup_indexes_profiles_only_until_revocation(self):
        self.both()
        self.assertEqual(self.directory.listing("CORE")["items"][0]["slug"],A)
        for key in ("@sampledev", "@Sam", "mpledev"):
            self.assertEqual(self.directory.listing(key)["items"],[self.profile()])
        self.origin.repos[DEV+"/"+DEV]["raw"] = None
        self.refresh()
        for key in ("@sampledev", "@Sam", "mpledev"):
            self.assertEqual(self.directory.listing(key)["items"],[])
        self.assertEqual(self.directory.listing("core")["items"][0]["slug"],A)

    def test_manual_factory_is_still_the_default_and_existing_evidence_is_retained(self):
        from registry import make_public_app
        from unittest.mock import patch
        with patch("registry.api.PublicREST",return_value=self.origin):
            app = make_public_app(self.path,allow_public_read=True)
        self.assertIs(type(app.directory),Directory)
        app.directory.clock=self.origin.clock
        app.directory.submit("https://github.com/"+A)
        with app.directory.db() as db:
            rid,head=db.execute("SELECT rid,head FROM projects WHERE slug=?",(A,)).fetchone()
        app.directory.attribution([OTHER])
        app.directory.attest(A,rid,head,NOW,holds={1:NOW+700},accepted=[credit(4,OTHER)])
        self.origin.add_pr(A,7)
        self.refresh()
        self.profile(OTHER,404)
        self.assertEqual(self.profile()["merged"],1)
        self.assertEqual(app.directory.get("contributor",OTHER)["merged"],1)
        self.assertEqual(app.directory.get("repo",A)["claimed"],1)

    def test_scheduled_refresh_and_ttl(self):
        self.origin.indexed=[A]
        self.directory = ObservedDirectory(self.path,self.origin,clock=self.origin.clock,search=self.origin)
        self.api=App(self.directory)
        self.origin.add_pr(A,5)
        self.assertEqual(self.directory.run_due()["checked"],1)
        self.assertEqual(self.profile()["merged"],1)
        self.origin.now+=TTL
        self.profile(status=404)
        self.origin.pages[A].clear()
        self.assertEqual(self.directory.run_due()["checked"],1)
        self.profile(status=404)

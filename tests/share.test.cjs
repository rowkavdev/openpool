"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "../website/join/share.js"), "utf8");
const marker = "const published = new Set([]);";
const home = "https://openpool-example.vercel.app/";
const slug = "example/field_notes";

// Mirror the static substitution in build_vercel.project_files. No browser APIs.
function load(homes) {
  assert.equal(source.split(marker).length, 2);
  const script = homes ? source.replace(marker, "const published = new Set(" + JSON.stringify(homes) + ");") : source;
  const window = {};
  Object.defineProperty(window, "location", {get() { throw Error("Ambient location read"); }});
  vm.runInNewContext(script, {window}, {contextCodeGeneration:{strings:false, wasm:false}});
  assert.deepEqual(Object.keys(window), ["PoolShare"]);
  assert.ok(Object.isFrozen(window.PoolShare));
  return window.PoolShare.invitation;
}

function fallback(result) {
  assert.equal(result.hosted, false);
  const url = new URL(result.url);
  assert.equal(url.origin, "https://github.com");
  assert.equal(url.pathname, "/" + slug + "/issues");
  assert.equal(url.username + url.password + url.hash, "");
  assert.deepEqual([...url.searchParams], [["q", 'is:issue is:open label:"openpool: readme"']]);
  assert.equal(result.markdown, "Help fix README links in `example/field_notes`. " +
    "[Browse open README issues on GitHub](" + result.url + ")");
}

test("ordinary builds only offer the labelled open-issue search, even on a production-looking page", () => {
  const invite = load();
  for (const page of [undefined, "file:///offline/join/index.html", home + "join/", home + "join/index.html"]) {
    fallback(invite(slug, page, home));
  }
});

test("the reviewed build and both exact setup routes give a clean, prefilled contributor link", () => {
  const invite = load([home]);
  for (const route of ["join/", "join/index.html", "join/#another/repo",
    "join/index.html?q=discard-me#shortlist", "join/?next=https://example.invalid/"]) {
    const result = invite("Example/Field_Notes", home + route);
    const url = new URL("../run/index.html#" + slug, home + route);
    assert.ok(Object.isFrozen(result));
    assert.deepEqual({...result}, {
      url:url.href, hosted:true,
      markdown:"Help fix README links in `example/field_notes`. [Check for a fix with OpenPool](" + url.href + ")"
    });
    assert.equal(url.hash, "#" + slug);
    assert.equal(url.search, "");
  }
});

test("preview, lookalike, local, malformed and cross-route URLs fall back without forwarding input", () => {
  const invite = load([home]);
  const host = new URL(home).host;
  for (const page of [
    "https://openpool-example-git-branch-team.vercel.app/join/",
    "https://openpool-example-abcd12345-team.vercel.app/join/",
    "https://other.vercel.app/join/", "https://localhost/join/", "http://127.0.0.1:8000/join/",
    "file:///join/index.html", "//" + host + "/join/", "http://" + host + "/join/",
    "https://" + host + ".example.invalid/join/", "https://" + host + "@example.invalid/join/",
    "https://user@" + host + "/join/", "https://" + host + ":443/join/", "https://" + host + "./join/",
    "https://%6fpenpool-example.vercel.app/join/", home + "join/index.html\n", home + "join/index.html.bak",
    home + "join/../join/", home + "prefix/join/", home + "run/", home + "join/#" + "a".repeat(2048),
    "", null, undefined, {toString(){ throw Error("No coercion"); }}
  ]) fallback(invite(slug, page));
});

test("even a malformed static substitution cannot enable a noncanonical home or multiple hosts", () => {
  for (const value of ["https://localhost/", "http://x.vercel.app/", "https://x.y.vercel.app/",
    "https://xn--test.vercel.app/", "https://x-.vercel.app/", "https://a.vercel.app/sub/",
    "https://" + "a".repeat(64) + ".vercel.app/", "https://x.vercel.app:443/"]) {
    fallback(load([value])(slug, value + "join/"));
  }
  fallback(load([home, "https://other.vercel.app/"])(slug, home + "join/"));
});

test("only portable slugs enter the Markdown or URL, without coercion or error echoes", () => {
  const invite = load([home]);
  const page = home + "join/";
  const max = "a".repeat(39) + "/" + "b".repeat(100);
  assert.equal(invite(max, page).url, home + "run/index.html#" + max);
  assert.equal(invite("a-b/.github", page).url, home + "run/index.html#a-b/.github");
  for (const bad of [
    null, undefined, 1, [slug], {toString(){ throw Error("No coercion"); }},
    "", "owner", "a--b/c", "-a/b", "a-/b", "a_b/c", "a/.", "a/..", "a/b.GIT", "a/b/c",
    "a/b#example", "a/b?x", "a/%2f", "a/b](x)", "a/b\n", "a/b\u202e", "a/汉", " a/b",
    "https://github.com/a/b", "a/ghp_test", "SK-example/b", max + "b", "a".repeat(40) + "/b"
  ]) {
    assert.throws(() => invite(bad, page), {
      name:"TypeError", message:"Use a public repository name in owner/repo form."
    });
  }
});

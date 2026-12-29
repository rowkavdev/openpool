// Run with node --test tests/repair.test.cjs. All inputs are synthetic.
"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const vm = require("node:vm");

const context = vm.createContext({window:{}}, {codeGeneration:{strings:false, wasm:false}});
for (const name of ["repair", "diff"]) {
  const file = join(__dirname, "../website/run", name + ".js");
  vm.runInContext(readFileSync(file, "utf8"), context, {filename:name + ".js"});
}
const {PoolRepair: {propose}, PoolDiff: {create}} = context.window;
const files = Object.freeze(["README.md", "docs/Start.md", "docs/FAQ.md", "tips.md"]);
const old = "[Read](docs/start)", fixed = "[Read](docs/Start.md)";
const edit = line => ({line, from:"docs/start", to:"docs/Start.md"});
const header = "diff --git a/README.md b/README.md\n--- a/README.md\n+++ b/README.md\n";
function check(before, after, edits) {
  const result = propose(before, files);
  assert.deepEqual(structuredClone(result), {before, after, edits, skipped:0});
  const patch = create(result);
  assert.ok(patch.startsWith(header));
  assert.equal(propose(after, files).edits.length, 0);
  return patch;
}

test("phone layout with a badge row, emoji, BOM, CRLF and an unterminated last line", () => {
  const badge = "[![Build](assets/ok.svg)](https://example.invalid/build)";
  const row = "📱 **" + old + "**";
  const last = "[FAQ](docs/faq.MD)";
  const before = "\uFEFF" + row + "\r\n" + badge + "\r\n" + last;
  const after = before.replace(old, fixed).replace("faq.MD", "FAQ.md");
  const patch = check(before, after, [edit(1), {line:3, from:"docs/faq.MD", to:"docs/FAQ.md"}]);
  const eof = "\n\\ No newline at end of file\n";
  assert.equal(patch, header + "@@ -1,3 +1,3 @@\n-\uFEFF" + row + "\r\n+\uFEFF📱 **" + fixed +
    "**\r\n " + badge + "\r\n-" + last + eof + "+[FAQ](docs/FAQ.md)" + eof);
});

test("inline neighbors stay intact, including code, currency variables, badges and references", () => {
  for (const prefix of ["[![CI](icon.svg)](docs/start)", "[Manual][id]", "![Icon](docs/start)",
    "`$base`", "`" + old + "`", "`` " + old + " ``", "| [API][ref] |"]) {
    check(prefix + " " + old, prefix + " " + fixed, [edit(1)]);
  }
  check("[`--help`](docs/start)", "[`--help`](docs/Start.md)", [edit(1)]);
});

test("literal indentation and list fences end before following prose", () => {
  for (const [open, pad] of [["    ", "    "], ["\t", "\t"], ["-   ", "    "], ["1. ", "   "]]) {
    const prefix = open + "```md\n" + pad + old + "\n" + pad + "```\n\n";
    check(prefix + old, prefix + fixed, [edit(5)]);
  }
  const nested = "```\n    ```\n" + old + "\n```\n\n";
  check(nested + old, nested + fixed, [edit(6)]);
});

test("a bare marker after an indented literal can start a real example", () => {
  for (const pad of ["    ", "\t", "- ", "1. "]) {
    for (const marker of ["```", "~~~~"]) {
      const before = pad + marker + "\n\n" + marker + "\n" + old + "\n" + marker;
      assert.equal(propose(before, files).after, before);
      const forged = {before, after:before.replace(old, fixed), edits:[edit(4)], skipped:0};
      assert.throws(() => create(forged), {name:"TypeError"});
    }
  }
});

test("reference destinations, ambiguous titles, HTML, code and images stay inert", () => {
  for (const value of ["[id]: docs/start\n\n[Read][id]", "[name][Read](docs/start)",
    '[name][id](url " ' + old + ' ")', "`" + old + "`", "!" + old, "<!-- " + old + " -->",
    "[![Read](docs/start)](docs/start)", "~~~\n" + old, "````\n```\n" + old,
    "\t" + old, "    " + old, "> `\n" + old + "\n`", "<pre>\n\n" + old + "\n</pre>"]) {
    assert.equal(propose(value, files).after, value);
  }
});

test("raw HTML after a closing tag stays literal and cannot open a Markdown fence", () => {
  for (const prefix of ['<p align="center">Build</p>', "<div>\nBuild\n</div>", "<h2>Build</h2>\n   "]) {
    const start = prefix + "\n" + old + "\n\n";
    const line = prefix.split("\n").length + 1;
    check(start + old, start + fixed, [edit(line+2)]);
    const before = start + old;
    assert.throws(() => create({before, after:before.replace(old, fixed), edits:[edit(line)], skipped:0}),
      {name:"TypeError"});
  }
  for (const [open, close] of [["~~~\n\n~~~", "~~~"], ["<pre>\n", "</pre>"], ["<!--\n", "-->"]]) {
    const prefix = "<div>Build</div>\n" + open + "\n" + old + "\n" + close + "\n\n";
    check(prefix + old, prefix + fixed, [edit(prefix.split("\n").length)]);
  }
});

test("no external, escaped, encoded, traversal, fragment or executable destination", () => {
  for (const from of ["https://example.invalid/tips", "/tips", "../tips", "a/../tips", "x\\tips",
    "ti%70s", "tips?x", "tips#id", "ti\u202eps", "tips.sh", "tips.md.exe", "tips (title)"]) {
    assert.equal(propose("[x](" + from + ")", [...files, from + ".md"]).edits.length, 0);
  }
  for (const shadow of ["tips", "tips/other.js", "Tips.MD"]) {
    assert.equal(propose("[x](TIPS)", [...files, shadow]).edits.length, 0);
  }
});

test("repeated paths, distinct hunks and the ten-edit limit", () => {
  const text = old + old + "\n" + "context\n".repeat(8) + old;
  const patch = check(text, text.replaceAll(old, fixed), [edit(1),edit(1),edit(10)]);
  assert.deepEqual(patch.match(/^@@ .*@@$/gm), ["@@ -1,4 +1,4 @@", "@@ -7,4 +7,4 @@"]);
  const r = propose((old + "\n").repeat(12), files);
  assert.equal(r.edits.length, 10);
  assert.equal(r.skipped, 2);
  assert.equal(r.after, (fixed + "\n").repeat(10) + (old + "\n").repeat(2));
  assert.ok(create(r).startsWith(header));
});

test("bounded UTF-8 input and no undeclared change in a patch", () => {
  const n = 65536 - Buffer.byteLength(old + "\n");
  const text = "🙂".repeat(Math.floor(n/4)) + " ".repeat(n%4) + "\n" + old;
  assert.equal(Buffer.byteLength(text), 65536);
  const r = propose(text, files);
  assert.ok(create(r).includes("+" + fixed));
  assert.throws(() => propose(text + "!", files), {name:"TypeError"});
  for (const changes of [{after:r.after + "!"}, {edits:[edit(1)]}, {edits:[]},
    {edits:[{...edit(2), to:"../Start.md"}]}, {before:r.before.replace("🙂","x")}]) {
    assert.throws(() => create({...r, ...changes}), {name:"TypeError"});
  }
});

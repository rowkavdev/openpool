"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const context = vm.createContext({window:{}}, {codeGeneration:{strings:false, wasm:false}});
for (const name of ["attempts", "log", "choose"]) {
  const file = path.join(__dirname, "../website/run", name + ".js");
  vm.runInContext(fs.readFileSync(file, "utf8"), context);
}
const {PoolAttempts, PoolLog, PoolChoose} = context.window;
const {read} = PoolAttempts;
const stages = ["repository", "head", "commit", "tree", "config", "issue", "readme",
  "verify", "verify", "verify"];

function record(changes = {}, sample = false, status = "exported") {
  const log = PoolLog.begin({sample});
  stages.forEach((stage, i) => assert.ok(log.add(stage, i + 1)));
  if (status !== "running") {
    assert.ok(log.ready({slug:"example/core", head:"a".repeat(40), issue:3, edits:2, skipped:1, ...changes}));
  }
  if (status === "stopped") assert.ok(log.stop("cancelled"));
  if (status === "exported") assert.ok(log.exported());
  return log.report();
}

function reject(text) {
  assert.throws(() => read(text), {
    name:"TypeError", message:"Expected 1 to 10 exported OpenPool README records without samples."
  });
}

test("accepts real recorder output, including pretty downloads, and returns only frozen identifiers", () => {
  const row = record();
  const out = read(JSON.stringify(row, null, 2) + "\n");
  assert.deepEqual(structuredClone(out), {attempted:["example/core#3"], slugs:["example/core"]});
  for (const item of [PoolAttempts, out, out.attempted, out.slugs]) assert.ok(Object.isFrozen(item));
  const longest = "a".repeat(39) + "/" + "b".repeat(100);
  const rows = Array.from({length:10}, (_, i) =>
    record({slug:longest, issue:9999999999 - i, edits:10, skipped:Number.MAX_SAFE_INTEGER}));
  const text = JSON.stringify(rows, null, 2).replaceAll("\n", "\r\n");
  assert.deepEqual([...read(text).attempted], rows.map(r => longest + "#" + r.verified.issue));
  reject(JSON.stringify([...rows, row]));
});

test("keeps first-seen order across heads and collapses repeats without merging conflicting facts", () => {
  const row = record();
  const batch = [row, record({slug:"example/tools"}), row,
    record({head:"b".repeat(40), edits:5}), record({issue:1})];
  assert.deepEqual(structuredClone(read(JSON.stringify(batch))), {
    attempted:["example/core#3", "example/tools#3", "example/core#1"],
    slugs:["example/core", "example/tools"]
  });
  reject(JSON.stringify([row, record({edits:1})]));
  reject(JSON.stringify([row, record({issue:7, skipped:0})]));
  assert.equal(read(JSON.stringify(record({edits:1}))).attempted.length, 1);
});

test("chooser skips a prior issue even at a new head and never receives trust from history", () => {
  const {attempted} = read(JSON.stringify([record(), record({slug:"example/tools"})]));
  const trusted = ["example/core"];
  const rows = [record({slug:"example/tools", issue:1}), record({issue:4}),
    record({head:"b".repeat(40)})].map(r => ({...r.verified, head:"b".repeat(40)}));
  const choose = prefs => PoolChoose.choose(rows, prefs);
  assert.equal(choose({trusted}).selected, "example/core#3");
  const result = choose({trusted, attempted});
  assert.equal(result.selected, "example/core#4");
  assert.equal(result.authorized, false);
  assert.equal(choose({trusted, attempted, choice:"example/core#3"}).selected, null);
  assert.equal(choose({trusted:[], attempted}).selected, null);
});

test("rejects entire batches with samples, incomplete or cancelled runs, missing or additional fields", () => {
  const row = record();
  for (const invalid of [record({}, true), record({}, false, "running"),
    record({edits:0}, false, "ready"), record({}, false, "stopped"), null, [], {report:row},
    {...row, code:"changed"}, {...row, version:2}, {...row, sample:0}]) {
    reject(JSON.stringify([row, invalid]));
  }
  for (const select of [r => r, r => r.events[0], r => r.verified, r => r.permissions]) {
    for (const key of Object.keys(select(row))) {
      const copy = structuredClone(row);
      delete select(copy)[key];
      reject(JSON.stringify(copy));
    }
    const extra = structuredClone(row);
    select(extra).body = "discard-me";
    reject(JSON.stringify(extra));
  }
});

test("pins each permission and requires all ten ordered reads and plausible UTC timestamps", () => {
  const row = record();
  function invalid(change) {
    const copy = structuredClone(row);
    change(copy);
    reject(JSON.stringify(copy));
  }
  for (const key of Object.keys(row.permissions)) {
    invalid(r => { r.permissions[key] = !r.permissions[key]; });
  }
  invalid(r => r.events.pop());
  invalid(r => r.events.push(row.events[9]));
  for (const i of row.events.keys()) {
    invalid(r => { r.events[i].count = i; });
    invalid(r => { r.events[i].stage = "other"; });
    invalid(r => { r.events[i].at = "2001-02-29T00:00:00.000Z"; });
  }
  invalid(r => { r.startedAt = "9999-01-01T00:00:00.000Z"; });
  invalid(r => { r.updatedAt = "0001-01-01T00:00:00.000Z"; });
  invalid(r => { r.events[4].at = "9999-01-01T00:00:00.000Z"; });
  invalid(r => { r.updatedAt = r.updatedAt.replace("Z", "+00:00"); });
});

test("rejects invalid and nonportable metadata", () => {
  const row = record();
  for (const [key, values] of Object.entries({
    slug:["Example/core", "a--b/c", "a/..", "a/b.git", "a/b#1", "a/sk-demo", "https://example.invalid",
      "a/b/c", "a/" + "b".repeat(101), ["example/core"]],
    head:["a".repeat(39), "A".repeat(40), "0".repeat(40), "z".repeat(40)],
    edits:[0, 11, 1.2, true], skipped:[-1, 1.5, 2**53], issue:[0, -1, 1.5, "3", 1e10]
  })) {
    for (const value of values) reject(JSON.stringify({...row, verified:{...row.verified, [key]:value}}));
  }
});

test("bounds the parser and rejects duplicate keys, ambiguous numbers and malformed text without echo", () => {
  const text = JSON.stringify(record());
  assert.equal(read(text.padEnd(32768)).attempted.length, 1);
  for (const value of [null, {toString(){ throw Error("discard-me"); }}, "", "[]", "null", "discard-me",
    text + text, text.padEnd(32769), "[".repeat(4000) + text + "]".repeat(4000),
    text.replace("{", '{"__proto__":{},'), text.replace("{", '{"sample":true,'),
    text.replace('"count":1', '"count":1,"count":1'), text.replace("slug", "sl\\u0075g"),
    text.replace("example/core", "example/coré"), text.replace('"issue":3', '"issue":3e0'),
    text.replace('"issue":3', '"issue":3.0000000000000001'), text.replace('"skipped":1', '"skipped":-0'),
    text.replace("openpool: readme", "openpool:  readme")]) reject(value);
});

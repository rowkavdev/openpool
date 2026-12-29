import {test} from "node:test";
import assert from "node:assert/strict";
import {createPicker} from "./index.mjs";

function sample() {
  return {
    revision: 1, checkedAt: 1_000_000, expiresAt: 1_500_000, allowed: true,
    budget: 4000, used: 500, reserve: 500,
    reviews: [
      {id: "example/core#5", scope: "docs", effort: "small", cost: 1000, optIn: true},
      {id: "example/core#6", scope: "code", effort: "medium", cost: 3000, optIn: true},
      {id: "example/tools#2", scope: "tests", effort: "large", cost: 4000, optIn: true}
    ]
  };
}
const held = {status: "held", authorized: false};
const pack = ({v, offer, options}, id = options[0].id) => JSON.stringify({v, offer, id});

test("only reviewed, affordable IDs, scopes and effort cross the boundary", () => {
  const host = sample();
  const picker = createPicker(() => host, () => 1_000_000);
  const menu = picker.offer();
  assert.deepEqual(Object.keys(menu), ["v", "offer", "instruction", "options"]);
  assert.deepEqual(menu.options, [
    {id: "example/core#5", scope: "docs", effort: "small"},
    {id: "example/core#6", scope: "code", effort: "medium"}
  ]);
  assert.throws(() => { menu.options[0].id = "example/tools#2"; });
  const raw = pack(menu, "example/core#6");
  assert.deepEqual(picker.review(raw), {status: "suggested", authorized: false, id: "example/core#6"});
  assert.deepEqual(picker.review(raw), held);
});

test("changed budget, hidden row or private revision invalidates even an affordable choice", () => {
  for (const change of [
    state => state.used++, state => state.reserve++, state => state.reviews[2].cost++,
    state => state.allowed = false, state => state.reviews[0].optIn = false,
    state => state.revision++
  ]) {
    const state = sample();
    const picker = createPicker(() => state, () => 1_000_000);
    const raw = pack(picker.offer());
    change(state);
    assert.deepEqual(picker.review(raw), held);
  }
});

test("letters, other offers and duplicate reply fields consume a request without a choice", () => {
  const picker = createPicker(sample, () => 1_000_000);
  const foreign = createPicker(sample, () => 1_000_000).offer();
  for (const invalid of [
    p => pack(p, "A"), p => pack(p, "example/tools#2"), () => pack(foreign),
    p => pack(p).replace("{", '{"v":1,'), p => pack(p).replace("1,", "1.0,"),
    p => pack(p).replace("offer", "offerId")
  ]) {
    const menu = picker.offer();
    assert.deepEqual(picker.review(invalid(menu)), held);
    assert.deepEqual(picker.review(pack(menu)), held);
  }
});

test("original wall and elapsed deadlines both apply to fresh and cached readings", t => {
  let tick;
  t.mock.method(globalThis.performance, "now", () => tick);
  for (const [wall, elapsed, lifetime, age, expected] of [
    [105000, 125000, 500000, 0, "held"],
    [59000, 60000, 60000, 0, "held"],
    [29000, 30000, 500000, 90000, "held"],
    [29999, 29999, 500000, 90000, "suggested"],
    [30000, 29000, 500000, 90000, "held"],
    [0, -1, 500000, 0, "held"],
    [119999, 119999, 500000, 0, "suggested"]
  ]) {
    tick = 1000;
    let now = 1_000_000;
    const host = {...sample(), checkedAt: now - age, expiresAt: now + lifetime};
    const picker = createPicker(() => host, () => now);
    const raw = pack(picker.offer());
    tick += elapsed;
    now += wall;
    host.checkedAt = now;
    host.expiresAt = now + 500000;
    assert.equal(picker.review(raw).status, expected);
  }
});

test("expiry during a synchronous host refresh still holds", t => {
  let tick = 0;
  t.mock.method(globalThis.performance, "now", () => tick);
  const picker = createPicker(() => {
    tick += 1;
    return sample();
  }, () => 1_000_000);
  const raw = pack(picker.offer());
  tick = 119999;
  assert.deepEqual(picker.review(raw), held);
});

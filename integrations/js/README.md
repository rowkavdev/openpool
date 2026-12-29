# One reviewed issue for discussion

Use the same menu for a local button or a tools-off chat. Your host owns the review and keeps the budget private. The picker can suggest one ID. It cannot grant permission or start work.

Copy this directory and the project's MIT licence into a trusted host. Import `index.mjs` by path. TypeScript declarations sit beside the module. No install, build, Python, MCP, account or network access is needed. Use a modern ES module runtime with Web Crypto and `performance.now()`. Save this example beside `index.mjs` as `example.mjs` and run `node example.mjs`. For a browser integration serve the module from your app's origin. Local HTML opened from disk can block separate module imports.

```js
import {createPicker} from "./index.mjs";

const checkedAt = Date.now();
const state = {
  revision: 1, allowed: true, checkedAt, expiresAt: checkedAt + 60_000,
  budget: 4000, used: 500, reserve: 250,
  reviews: [
    {id: "example/core#5", scope: "docs", effort: "small", cost: 1000, optIn: true},
    {id: "example/core#6", scope: "code", effort: "medium", cost: 3000, optIn: true}
  ]
};
const picker = createPicker(() => state);
const choose = (packet, id) => JSON.stringify({v: packet.v, offer: packet.offer, id});

const menu = picker.offer();
if (!menu) throw Error("No current choices");
// A local button captures this exact menu and one of its IDs.
const human = picker.review(choose(menu, "example/core#5"));
if (human.status !== "suggested" || human.authorized) throw Error("Unexpected decision");

const next = picker.offer();
if (!next) throw Error("Preview again");
// Stand in for a raw chat reply. No service involved.
const raw = choose(next, "example/core#5");
state.used += 100; // Both issues still fit, but the host's balance changed.
if (picker.review(raw).status !== "held") throw Error("Stale suggestion");
if (picker.review(raw).status !== "held") throw Error("Replay");
console.log(human.id, "suggested for review. Later replies held.");
```

Run `node --test picker.test.mjs` in this folder to check the host contract.

## What the host supplies

`createPicker(current, now = Date.now)` expects a synchronous reader of trusted, consistent local state. Use one instance per user and conversation. Return plain data with exactly the fields above or `null` if you cannot verify it. The reader is consulted when offering and again before suggesting a valid choice. For asynchronous sources, finish a fresh independent read in your host before each step. Cancel on failure.

- Keep `allowed` true only while every policy, account limit and freshness check passes. Supply 1–20 distinct, individually opted-in public issues in your chosen order. Verify identity, eligibility, claim status and disclosure consent yourself. Never use the chat's data to populate these fields.
- Use nonnegative safe integers. Times are Unix milliseconds from one trusted clock. `checkedAt` marks the actual observation. `expiresAt` is the earliest relevant deadline. Keep the original timestamp on cached facts. Increase `revision` on any change to user, eligibility, consent, review context or accounting, even if values later revert.
- Budget, usage, reserve and per-issue estimates share one local unit, up to 10,000,000 each. Costs must be positive. The first ten rows fitting `budget - used - reserve` individually are shown in ASCII ID order. For studio order, supply projects in trust order and issues in numeric order within each project.
- Use canonical lower-case `owner/repo#number` IDs. Scopes are `docs`, `tests`, `code`, `maintenance` or `design`. Efforts are `small`, `medium` or `large`. Missing opt-in or any invalid row holds the entire menu.

## What crosses the boundary

`offer()` replaces any pending offer. It returns `null` on failure or a frozen Work v1 object. Share only `JSON.stringify(menu)`, after checking the recipients can see all listed IDs, scopes and efforts. It includes a fixed instruction and a random 128-bit reference. A recipient may infer eligibility from changes in the list.

Pass the **original text** to `review(raw)`. Do not parse and reserialize it or attach a newer reference. Work accepts a single ASCII JSON object up to 512 characters, with integer `v` equal to 1, the original `offer` and one listed `id`. No escapes, duplicate keys, code fences or extra fields. Always check `status`. Both `held` and `suggested` have `authorized: false`. Only the latter includes an ID.

Every attempt consumes the offer. Changed accounting, revision or reviews (including hidden rows) invalidate it. A newer reading cannot extend the original window. The earlier of `expiresAt` and `checkedAt + 120_000` applies. After issue, elapsed time and wall time both have to fit. Call `cancel()` on edits, abstention, logout or abandonment. Refresh again before acting on any suggestion.

Use an independent picker per conversation. Bind your UI to the offered object. While awaiting a new reading, discard replies for older views and cancel on error. Never attach a fresh reference to an old reply. Each picker can review only its own offers. The studio's Work dialog uses the same packet format with its own references. Plan uses local letters and costs, and the MCP integration uses a separate protocol.

This is an in-memory check. It cannot authenticate a chooser, detect hidden changes the host omits, enforce tool restrictions, reserve funds or coordinate independent instances. Keep the picker in a trusted process if the other side controls the browser.

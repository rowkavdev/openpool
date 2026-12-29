(() => {
  "use strict";

  // Only the host verifies consent, issue state and the README at this head.
  // A suggestion never grants permission to claim, run or publish anything.
  function check(ok) {
    if (!ok) throw new TypeError("Invalid README shortlist or contributor preferences.");
  }

  function value(obj, key) {
    const field = Object.getOwnPropertyDescriptor(obj, key);
    check(field?.enumerable && Object.hasOwn(field, "value") && field.value !== undefined);
    return field.value;
  }

  function record(obj, keys) {
    check(obj && typeof obj === "object" && !Array.isArray(obj));
    const proto = Object.getPrototypeOf(obj);
    check((!proto || !Object.getPrototypeOf(proto)) && Reflect.ownKeys(obj).every(k => keys.includes(k)));
    return keys.map(k => Object.hasOwn(obj, k) ? value(obj, k) : undefined);
  }

  function list(input, max) {
    check(Array.isArray(input));
    const n = Object.getOwnPropertyDescriptor(input, "length").value;
    check(n <= max && Reflect.ownKeys(input).length === n+1);
    return Array.from({length:n}, (_, i) => value(input, i));
  }

  function project(s) {
    check(typeof s === "string" && s.length <= 140 &&
      /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9_.-]{1,100}$/.test(s) &&
      !s.split("/")[0].includes("--") && !/\/\.{1,2}$|\.git$/.test(s) &&
      !/(?:^|\/)(?:sk-|gh[pousr]_|github_pat_|xoxb-)/.test(s));
    return s;
  }

  function identity(id) {
    check(typeof id === "string" && id.length <= 151 && /^[^#]+#[1-9][0-9]{0,9}$/.test(id));
    project(id.split("#")[0]);
    return id;
  }

  function candidate(input) {
    const [slug,issue,head,edits,skipped,lines,createdAt] = record(input,
      ["slug","issue","head","edits","skipped","lines","createdAt"]);
    project(slug);
    check(Number.isInteger(issue) && issue > 0 && issue < 1e10 &&
      typeof head === "string" && /^[a-f0-9]{40}$/.test(head) &&
      Number.isInteger(edits) && edits >= 0 && edits <= 10 &&
      Number.isSafeInteger(skipped) && skipped >= 0);
    if (lines != null) check(Number.isInteger(lines) && lines >= (edits ? 1 : 0) && lines <= edits);
    if (createdAt != null) check(typeof createdAt === "string" &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(createdAt) && Number.isFinite(Date.parse(createdAt)) &&
      new Date(createdAt).toISOString() === createdAt.replace("Z",".000Z"));
    return {id:slug+"#"+issue,slug,issue,head,edits,skipped,lines,createdAt};
  }

  function result(reason, pick) {
    return Object.freeze({selected:pick?.id ?? null, head:pick?.head ?? null, reason, authorized:false});
  }

  function choose(candidates, preferences) {
    const [trusted,strategy="trusted-first",attempted=[],choice=null] = record(preferences,
      ["trusted","strategy","attempted","choice"]);
    check(["trusted-first","oldest-first","smallest-first","biggest-first","biggest-impact"].includes(strategy));
    const order = list(trusted,32).map(project);
    check(new Set(order).size === order.length);
    const tried = new Set(list(attempted,100).map(identity));
    if (choice !== null) identity(choice);

    const seen = new Set(), projects = new Map(), pool = [];
    for (const item of list(candidates,100)) {
      const row = candidate(item);
      // A single project snapshot produces one deterministic README proposal.
      const prior = projects.get(row.slug);
      check(!seen.has(row.id) && (!prior || (prior.head === row.head && prior.edits === row.edits &&
        prior.skipped === row.skipped && (prior.lines == null || row.lines == null || prior.lines === row.lines))));
      seen.add(row.id);
      if (!prior || row.lines != null) projects.set(row.slug,row);
      if (row.edits && order.includes(row.slug) && !tried.has(row.id)) pool.push(row);
    }
    if (!order.length) return result("Choose a trusted project first.");
    if (choice !== null) {
      const exact = pool.find(r => r.id === choice);
      return exact ? result("You chose this issue.",exact) : result("Your choice is unavailable. No substitute selected.");
    }
    if (!pool.length) return result("No untried README repairs in your trusted projects.");

    // Preserve the SDK's trusted order and numeric issue tie-breaks, independent of arrival order.
    let score = () => 0;
    if (strategy === "oldest-first") {
      if (pool.some(r => !r.createdAt)) return result("Opening dates are missing. Choose another preference.");
      score = r => Date.parse(r.createdAt);
    } else if (strategy === "smallest-first" || strategy === "biggest-first") {
      if (pool.some(r => !r.lines)) return result("Changed line counts are missing. Choose another preference.");
      score = r => strategy === "smallest-first" ? r.lines : -r.lines;
    } else if (strategy === "biggest-impact") score = r => -r.edits;

    pool.sort((a,b) => score(a)-score(b) || order.indexOf(a.slug)-order.indexOf(b.slug) || a.issue-b.issue);
    const pick = pool[0];
    const reasons = {
      "trusted-first":"First project on your trusted list with an untried repair.",
      "oldest-first":"Oldest remaining issue in this list, opened "+pick.createdAt+".",
      "smallest-first":"Fewest README lines changed ("+pick.lines+").",
      "biggest-first":"Most README lines changed ("+pick.lines+").",
      "biggest-impact":"Most link repairs ("+pick.edits+")."
    };
    return result(reasons[strategy],pick);
  }

  window.PoolChoose = Object.freeze({choose});
})();

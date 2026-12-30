(() => {
  "use strict";
  // Pin the complete v1 contract. A new rule or permission requires separate review.
  const stages = ["repository", "head", "commit", "tree", "config", "issue", "readme",
    "verify", "verify", "verify"];
  const permissions = {
    rule: "readme-relative-links-v1", config: ".github/openpool.json", openpool: 1,
    label: "openpool: readme", requiresOpenUnassignedUnlocked: true,
    defaultBranch: true, targets: "tracked-ordinary-files-at-head", patchOnly: true,
    file: "README.md", maxEdits: 10, maxReads: 10,
    commentsRead: false, issueTextUsed: false, externalModel: false,
    providerTokens: 0, repositoryWrites: 0, commands: 0
  };

  function check(ok) {
    if (!ok) throw new TypeError("Expected 1 to 10 exported OpenPool README records without samples.");
  }

  function fields(obj, keys) {
    check(obj && typeof obj === "object" && !Array.isArray(obj) &&
      Object.keys(obj).length === keys.length && keys.every(key => Object.hasOwn(obj, key)));
  }

  function timestamp(value) {
    check(typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) &&
      !value.startsWith("0000") && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value);
    return value;
  }

  function validate(row) {
    fields(row, ["version","sample","startedAt","updatedAt","status","code","events","verified","permissions"]);
    check(row.version === 1 && row.sample === false && row.status === "exported" && row.code === null);
    fields(row.permissions, Object.keys(permissions));
    check(Object.keys(permissions).every(key => row.permissions[key] === permissions[key]));
    check(Array.isArray(row.events) && row.events.length === stages.length);
    let last = timestamp(row.startedAt);
    row.events.forEach((event, i) => {
      fields(event, ["stage","count","at"]);
      check(event.stage === stages[i] && event.count === i + 1 && timestamp(event.at) >= last);
      last = event.at;
    });
    check(timestamp(row.updatedAt) >= last);
    fields(row.verified, ["slug","head","issue","edits","skipped"]);
    const {slug,head,issue,edits,skipped} = row.verified;
    check(typeof slug === "string" && slug.length <= 140 &&
      /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9_.-]{1,100}$/.test(slug) &&
      !slug.split("/")[0].includes("--") && !/\/\.{1,2}$|\.git$/.test(slug) &&
      !/(?:^|\/)(?:sk-|gh[pousr]_|github_pat_|xoxb-)/.test(slug) &&
      typeof head === "string" && /^[0-9a-f]{40}$/.test(head) && !/^0+$/.test(head) &&
      Number.isInteger(issue) && issue > 0 && issue < 1e10 &&
      Number.isInteger(edits) && edits > 0 && edits <= permissions.maxEdits &&
      Number.isSafeInteger(skipped) && skipped >= 0);
    return row.verified;
  }

  function read(text) {
    // The download uses plain ASCII strings. Bound nesting before parsing.
    check(typeof text === "string" && text.length <= 32768 && !/[^\t\n\r -~]|\\/.test(text));
    let depth = 0, quoted = false;
    for (const c of text) {
      if (c === '"') quoted = !quoted;
      if (quoted) continue;
      if (c === "[" || c === "{") check(++depth <= 4);
      if (c === "]" || c === "}") check(--depth >= 0);
    }
    let data;
    try { data = JSON.parse(text); } catch { check(false); }
    const rows = Array.isArray(data) ? data : [data];
    check(rows.length > 0 && rows.length <= 10);
    // Preserve spaces in labels. Reject repeated keys, rounded numbers and non-integer spelling.
    check(JSON.stringify(data) === text.replace(/"[^"]*"|[ \t\r\n]+/g, s => s[0] === '"' ? s : ""));
    const attempted = new Set(), slugs = new Set(), snapshots = new Map();
    for (const row of rows) {
      const {slug,head,issue,edits,skipped} = validate(row);
      const key = slug + "@" + head, prior = snapshots.get(key);
      check(!prior || (prior.edits === edits && prior.skipped === skipped));
      snapshots.set(key, {edits, skipped});
      attempted.add(slug + "#" + issue);
      slugs.add(slug);
    }
    // These are exclusions only. The caller supplies trust and fresh eligibility independently.
    return Object.freeze({attempted:Object.freeze([...attempted]), slugs:Object.freeze([...slugs])});
  }

  window.PoolAttempts = Object.freeze({read});
})();

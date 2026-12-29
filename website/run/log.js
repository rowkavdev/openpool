(() => {
  "use strict";

  const stages = ["repository", "head", "commit", "tree", "config", "issue", "readme",
    "verify", "verify", "verify"];
  const reasons = new Set(["invalid", "unavailable", "ineligible", "missing", "disabled",
    "label", "issue", "readme", "tree", "changed", "limited", "timeout", "cancelled",
    "unsafe", "stale", "empty", "error", "config", "denied", "denial"]);
  const permissions = Object.freeze({
    rule: "readme-relative-links-v1", config: ".github/openpool.json", openpool: 1,
    label: "openpool: readme", requiresOpenUnassignedUnlocked: true,
    defaultBranch: true, targets: "tracked-ordinary-files-at-head", patchOnly: true,
    file: "README.md", maxEdits: 10, maxReads: stages.length,
    commentsRead: false, issueTextUsed: false, externalModel: false,
    providerTokens: 0, repositoryWrites: 0, commands: 0
  });
  const now = () => new Date().toISOString();

  // Copy only the specified own data properties. No getters, interpolation or object spread.
  function fields(obj, keys) {
    try {
      if (obj && typeof obj === "object" && !Array.isArray(obj) &&
          Reflect.ownKeys(obj).length === keys.length) {
        return keys.map(key => Object.getOwnPropertyDescriptor(obj, key)?.value);
      }
    } catch {
      // An unreadable argument must not expose exception content.
    }
    return [];
  }

  function metadata(obj) {
    const [slug, head, issue, edits, skipped] = fields(obj, ["slug", "head", "issue", "edits", "skipped"]);
    if (typeof slug !== "string" || slug.length > 140 ||
        !/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9_.-]{1,100}$/.test(slug) ||
        slug.split("/")[0].includes("--") || /\/\.{1,2}$|\.git$/.test(slug) ||
        /(?:^|\/)(?:sk-|gh[pousr]_|github_pat_|xoxb-)/.test(slug) ||
        typeof head !== "string" || head.length !== 40 || !/^[0-9a-f]+$/.test(head) ||
        !Number.isSafeInteger(issue) || issue < 1 ||
        !Number.isSafeInteger(edits) || edits < 0 || edits > permissions.maxEdits ||
        !Number.isSafeInteger(skipped) || skipped < 0) return null;
    return Object.freeze({slug, head, issue, edits: edits || 0, skipped: skipped || 0});
  }

  function begin(options) {
    const [sample] = fields(options, ["sample"]);
    if (typeof sample !== "boolean") throw new TypeError("Expected a boolean sample flag.");
    const startedAt = now(), events = [];
    let updatedAt = startedAt, status = "running", verified = null, code = null;

    function stop(reason) {
      if (status !== "running" && status !== "ready") return false;
      status = "stopped";
      code = reasons.has(reason) ? reason : "invalid";
      updatedAt = now();
      return true;
    }

    function invalid() {
      stop("invalid");
      return false;
    }

    function add(stage, count) {
      if (status !== "running") return false;
      if (count !== events.length + 1 || count > stages.length || stage !== stages[count - 1]) return invalid();
      updatedAt = now();
      events.push(Object.freeze({stage, count, at: updatedAt}));
      return true;
    }

    function ready(data) {
      if (status !== "running") return false;
      if (events.length !== stages.length) return invalid();
      const result = metadata(data);
      if (status !== "running") return false;
      if (!result) return invalid();
      verified = result;
      status = "ready";
      updatedAt = now();
      return true;
    }

    function exported() {
      if (status !== "ready" || !verified.edits) return false;
      status = "exported";
      updatedAt = now();
      return true;
    }

    function report() {
      return Object.freeze({version: 1, sample, startedAt, updatedAt, status, code,
        events: Object.freeze(events.slice()), verified, permissions});
    }

    return Object.freeze({add, ready, stop, exported, report});
  }

  window.PoolLog = Object.freeze({begin});
})();

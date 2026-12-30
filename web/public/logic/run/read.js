"use strict";

// Read one public, explicitly opted-in README task. Repository data is inert.
// Never follow a response URL, interpret issue prose, or return a raw API object.
(() => {
  const api = "https://api.github.com/repos/";
  const label = "openpool: readme", config = ".github/openpool.json";
  const page = "/issues?state=open&labels=openpool%3A%20readme&sort=created&direction=asc&per_page=30";
  const maxCalls = 10, kib = 1024;
  const messages = {
    invalid: "Use owner/repository without a URL, query or extra path.",
    unavailable: "Couldn’t verify the public project. Check the name or try again later.",
    ineligible: "Use an active, public, non-fork project with GitHub Issues enabled.",
    missing: "No .github/openpool.json on the default branch. Ask the maintainer to opt in.",
    disabled: "The maintainer turned off OpenPool for this project.",
    label: "The project file must opt in to only the openpool: readme label.",
    issue: "No eligible open issue on the first page. Check the label, lock and assignees.",
    readme: "Use a regular root README.md with up to 64 KiB of UTF-8 text.",
    tree: "Couldn’t verify a complete, unambiguous list of Markdown files.",
    changed: "The repository, branch or issue changed. Check again before continuing.",
    limited: "Too few public GitHub reads remain. Try again after the limit resets.",
    timeout: "GitHub took too long. Try again later.",
    cancelled: "The check was cancelled."
  };
  class Stop extends Error {}
  function check(ok, code = "unavailable") {
    if (!ok) throw new Stop(code);
  }
  const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
  const positive = n => Number.isSafeInteger(n) && n > 0;
  const sha = s => typeof s === "string" && /^[a-f0-9]{40}$/.test(s);
  const same = (s, expected) => typeof s === "string" && /^[ -~]+$/.test(s) && s.toLowerCase() === expected;
  const decode = bytes => new TextDecoder("utf-8", {fatal:true, ignoreBOM:true}).decode(bytes);

  // As in the public file checker, reject duplicate keys and rounded numbers.
  function parse(raw, code) {
    let keys = 0;
    const data = JSON.parse(raw, (_, value) => {
      if (object(value)) keys += Object.keys(value).length;
      return value;
    });
    const syntax = raw.replace(/"(?:[^"\\]|\\.)*"/g, " ");
    check(!/\d[.eE]/.test(syntax) && (syntax.match(/:/g) || []).length === keys, code);
    return data;
  }

  function metadata(row, slug) {
    const [login, name] = slug.split("/");
    check(object(row) && positive(row.id) && object(row.owner) && positive(row.owner.id));
    check(same(row.full_name, slug) && same(row.name, name) && same(row.owner.login, login) &&
      (!("url" in row) || same(row.url, api+slug)), "changed");
    check(["Organization","User"].includes(row.owner.type) && row.visibility === "public" &&
      row.private === false && row.archived === false && row.disabled === false &&
      row.fork === false && row.mirror_url === null && row.has_issues === true, "ineligible");
    const branch = row.default_branch;
    check(typeof branch === "string" && /^[A-Za-z0-9_./-]{1,150}$/.test(branch) &&
      !branch.includes("..") && !branch.endsWith(".") &&
      branch.split("/").every(s => s && !s.startsWith(".") && !s.endsWith(".lock")));
    return {id:row.id, owner:row.owner.id, type:row.owner.type, branch};
  }

  function files(data, root) {
    check(data?.sha === root && data.truncated === false && Array.isArray(data.tree) &&
      data.tree.length <= 20000, "tree");
    const entries = new Map(), unique = new Set(), paths = [];
    const kinds = {"040000":"tree", "100644":"blob", "100755":"blob", "120000":"blob", "160000":"commit"};
    for (const entry of data.tree) {
      check(object(entry) && sha(entry.sha) && typeof entry.mode === "string" &&
        Object.hasOwn(kinds, entry.mode) && entry.type === kinds[entry.mode], "tree");
      const path = entry.path;
      check(typeof path === "string" && path.length <= 1024 && path.normalize() === path &&
        !/[\\\x00-\x1f\x7f\ud800-\udfff]|%(?:2e|2f|5c)/iu.test(path) &&
        path.split("/").every(s => s && !/[. ]$/.test(s)), "tree");
      const key = path.toLowerCase();
      check(!unique.has(key), "tree");
      if (key === ".github" || key === config) check(key === path, "tree");
      unique.add(key);
      entries.set(path, entry);
      if (path.endsWith(".md") && ["100644","100755"].includes(entry.mode)) paths.push(path);
    }
    for (const path of entries.keys()) {
      const slash = path.lastIndexOf("/");
      if (slash >= 0) check(entries.get(path.slice(0,slash))?.mode === "040000", "tree");
    }
    check(paths.length <= 5000 && (!entries.has(".github") ||
      entries.get(".github").mode === "040000"), "tree");
    const policy = entries.get(config), readme = entries.get("README.md");
    check(policy, "missing");
    check(policy.mode === "100644" && positive(policy.size) && policy.size <= 64*kib, "label");
    // An existing extensionless entry (including a folder or symlink) must veto
    // appending .md, even though it can never be a repair destination.
    const blockers = paths.map(path => path.slice(0,-3).toLowerCase())
      .filter(stem => /^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/.test(stem) && unique.has(stem));
    check(paths.length + blockers.length <= 5000, "tree");
    return {policy, readme, paths:paths.concat(blockers).sort()};
  }

  async function blob(get, entry, stage) {
    const raw = await get(stage, "/git/blobs/" + entry.sha, 128);
    const code = stage === "config" ? "label" : "readme";
    check(raw?.sha === entry.sha && raw.size === entry.size && raw.encoding === "base64" &&
      typeof raw.content === "string", "changed");
    try {
      const encoded = raw.content.replace(/\n/g, "");
      const binary = atob(encoded);
      check(btoa(binary) === encoded && binary.length === entry.size, code);
      const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
      // Git object ID compatibility only.
      const prefix = new TextEncoder().encode("blob " + bytes.length + "\0");
      const framed = new Uint8Array(prefix.length + bytes.length);
      framed.set(prefix);
      framed.set(bytes, prefix.length);
      const id = new Uint8Array(await crypto.subtle.digest("SHA-1", framed));
      check(Array.from(id, n => n.toString(16).padStart(2,"0")).join("") === entry.sha, "changed");
      return decode(bytes);
    } catch (error) {
      if (error instanceof Stop) throw error;
      throw new Stop(code);
    }
  }

  function consent(text) {
    let data;
    try { data = parse(text, "label"); } catch { throw new Stop("label"); }
    check(object(data), "label");
    check(data.enabled !== false, "disabled");
    check(Object.keys(data).every(key => ["openpool","labels","enabled"].includes(key)) &&
      data.openpool === 1 && (!("enabled" in data) || data.enabled === true) &&
      Array.isArray(data.labels) && data.labels.length === 1 && data.labels[0] === label, "label");
  }

  function issue(row, slug) {
    check(object(row) && positive(row.id) && positive(row.number) && row.number < 1e10 &&
      same(row.repository_url, api+slug) && same(row.url, api+slug+"/issues/"+row.number) &&
      typeof row.locked === "boolean" && Array.isArray(row.assignees) && Array.isArray(row.labels) &&
      typeof row.updated_at === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(row.updated_at) &&
      Number.isFinite(Date.parse(row.updated_at)) &&
      new Date(row.updated_at).toISOString() === row.updated_at.replace("Z",".000Z"), "changed");
    if ("pull_request" in row || row.state !== "open" || row.locked ||
        row.assignee != null || row.assignees.length) return null;
    check(!("html_url" in row) || same(row.html_url,"https://github.com/"+slug+"/issues/"+row.number), "changed");
    const names = row.labels.map(l => l?.name);
    check(names.every(s => typeof s === "string" && s) && new Set(names).size === names.length &&
      row.labels.every(l => !("id" in l) || positive(l.id)), "changed");
    if (!names.includes(label)) return null;
    const labels = row.labels.map(l => JSON.stringify([l.name,l.id])).sort();
    let created = null;
    if (typeof row.created_at === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(row.created_at) &&
        Number.isFinite(Date.parse(row.created_at)) && new Date(row.created_at).toISOString() ===
        row.created_at.replace("Z",".000Z") && row.created_at <= row.updated_at) created = row.created_at;
    return {number:row.number, id:row.id, updated:row.updated_at, created, labels};
  }

  function choose(rows, slug) {
    check(Array.isArray(rows) && rows.length <= 30);
    const ids = new Set(), numbers = new Set();
    let pick = null;
    for (const row of rows) {
      const candidate = issue(row, slug);
      check(!ids.has(row.id) && !numbers.has(row.number), "changed");
      ids.add(row.id);
      numbers.add(row.number);
      if (!pick && candidate) pick = candidate;
    }
    check(pick, "issue");
    return pick;
  }

  async function read(input, options) {
    let requests = 0, remaining = 6144*kib, timer;
    const controller = new AbortController();
    const abort = () => controller.abort();
    const start = performance.now(), wall = Date.now();
    const elapsed = () => Math.max(performance.now()-start, Date.now()-wall);
    let signal;
    try {
      check(typeof input === "string" && input.length <= 140 &&
        /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9_.-]{1,100}$/i.test(input) &&
        !input.split("/")[0].includes("--") && !/\/\.{1,2}$|\.git$/i.test(input), "invalid");
      const slug = input.toLowerCase();
      check(options?.signal instanceof AbortSignal &&
        (options.progress === undefined || typeof options.progress === "function"), "invalid");
      check(globalThis.crypto?.subtle);
      signal = options.signal;
      signal.addEventListener("abort", abort, {once:true});
      function live() {
        check(!signal.aborted, "cancelled");
        check(!controller.signal.aborted && elapsed() < 30000 && Date.now() >= wall, "timeout");
      }
      async function get(stage, path, limit) {
        live();
        check(requests < maxCalls);
        const url = api + slug + path;
        options.progress?.(stage, requests+1);
        live();
        requests++;
        const sent = elapsed();
        timer = setTimeout(abort, Math.min(8000, 30000-sent));
        try {
          const response = await fetch(url, {method:"GET", signal:controller.signal, mode:"cors",
            credentials:"omit", cache:"no-store", redirect:"error", referrerPolicy:"no-referrer",
            headers:{Accept:"application/vnd.github+json"}});
          live();
          const {status, headers} = response;
          check(!response.redirected && response.url === url);
          check(status !== 403 && status !== 429 && !headers.has("retry-after"), "limited");
          check(status === 200 && response.body && /^application\/(?:json|vnd\.github[^;]*\+json)(;|$)/i.test(headers.get("content-type")),
            stage === "verify" && status === 404 ? "changed" : "unavailable");
          const quota = headers.get("x-ratelimit-remaining"), reset = headers.get("x-ratelimit-reset");
          check(/^\d{1,10}$/.test(quota) && /^\d{1,11}$/.test(reset) && Number(reset)*1000 > Date.now() &&
            (!headers.has("age") || headers.get("age") === "0"));
          check(Number(quota) >= maxCalls-requests, "limited");
          const cap = Math.min(remaining, limit*kib), size = headers.get("content-length");
          check(size === null || (/^\d+$/.test(size) && Number(size) <= cap));
          const reader = response.body.getReader(), bytes = new Uint8Array(cap);
          let used = 0;
          try {
            while (true) {
              const {done,value} = await reader.read();
              live();
              if (done) break;
              check(value.byteLength <= cap-used);
              bytes.set(value, used);
              used += value.byteLength;
            }
          } finally { reader.releaseLock(); }
          check(elapsed()-sent < 8000, "timeout");
          remaining -= used;
          return parse(decode(bytes.subarray(0, used)), "unavailable");
        } finally { clearTimeout(timer); }
      }
      const meta = metadata(await get("repository", "", 128), slug);
      const ref = "/git/ref/heads/" + meta.branch;
      function pin(data) {
        check(data?.ref === "refs/heads/" + meta.branch && data.object?.type === "commit" &&
          sha(data.object.sha), "changed");
        return data.object.sha;
      }
      const head = pin(await get("head", ref, 8));
      const commit = await get("commit", "/git/commits/" + head, 128);
      check(commit?.sha === head && sha(commit.tree?.sha), "changed");
      const root = commit.tree.sha;
      const tree = files(await get("tree", "/git/trees/"+root+"?recursive=1", 4096), root);
      consent(await blob(get, tree.policy, "config"));
      // Report a withdrawn or inapplicable rule before diagnosing the repair target.
      check(tree.readme && tree.paths.includes("README.md") && positive(tree.readme.size) &&
        tree.readme.size <= 64*kib, "readme");
      const selected = choose(await get("issue", page, 1536), slug);
      const readme = await blob(get, tree.readme, "readme");
      check(readme.trim() && !readme.includes("\0"), "readme");
      const again = issue(await get("verify", "/issues/" + selected.number, 256), slug);
      check(JSON.stringify(again) === JSON.stringify(selected), "changed");
      check(pin(await get("verify", ref, 8)) === head, "changed");
      check(JSON.stringify(metadata(await get("verify", "", 128), slug)) === JSON.stringify(meta), "changed");
      live();
      const result = {slug,head,issue:selected.number,readme,paths:tree.paths,requests};
      if (options.comparison === true) {
        // In-memory only. Compare stable IDs and issue state before a selected review.
        result.identity = JSON.stringify([meta,selected]);
        result.createdAt = selected.created;
      }
      return result;
    } catch (error) {
      const code = signal?.aborted ? "cancelled" : controller.signal.aborted ? "timeout" :
        error instanceof Stop ? error.message : "unavailable";
      throw Object.assign(new Error(messages[code]), {code, requests});
    } finally {
      signal?.removeEventListener("abort", abort);
      abort();
    }
  }

  window.PoolReader = Object.freeze({read});
})();

"use strict";

(() => {
  const api = "https://api.github.com/repos/";
  const git = "https://github.com/";
  const path = ".github/openpool.json";
  const defaults = ["good first issue", "help wanted"];
  const maxFile = 65536;
  const kib = 1024;
  const $ = id => document.getElementById(id);
  // The invitation page shares the verifier but owns its own Copy button.
  const picks = $("matches");
  const guide = $("guide");
  const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
  const positive = n => Number.isSafeInteger(n) && n > 0;
  const ascii = s => typeof s === "string" && !/[^ -~]/.test(s);
  class Stop extends Error {}
  function requireThat(test, reason = "uncertain") {
    if (!test) throw new Stop(reason);
  }

  function repository(url) {
    if (!ascii(url) || url.length > 170) return "";
    const m = /^https:\/\/github\.com\/([a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?)\/([a-z0-9._-]{1,100})\/?$/i.exec(url);
    if (!m || m[1].includes("--") || /^\.{1,2}$|\.git$/i.test(m[2])) return "";
    return (m[1] + "/" + m[2]).toLowerCase();
  }

  // Count decoded object keys against the original separators. JSON.parse alone
  // silently discards duplicate keys, including ones spelled with escapes.
  function decode(bytes, page = false) {
    const raw = new TextDecoder("utf-8", {fatal:true, ignoreBOM:true}).decode(bytes);
    let keys = 0;
    const data = JSON.parse(raw, (key, value) => {
      if (object(value)) keys += Object.keys(value).length;
      return value;
    });
    const syntax = raw.replace(/"(?:[^"\\]|\\.)*"/g, " ");
    requireThat((page ? Array.isArray(data) : object(data)) &&
      !/\d[.eE]/.test(syntax) && (syntax.match(/:/g) || []).length === keys);
    return data;
  }

  // The same flat grammar as the studio editor. Never interpret recipes here.
  function policy(bytes, personal) {
    const invalid = {kind:"invalid"};
    if (!bytes.length || bytes.length > maxFile) return invalid;
    let data;
    try { data = decode(bytes); } catch { return invalid; }
    const keys = Object.keys(data);
    if (keys.includes("version") && !keys.includes("openpool")) return {kind:"advanced"};
    if (data.openpool !== 1 || keys.some(k => !["openpool","enabled","labels","profile"].includes(k)))
      return invalid;
    if (keys.includes("profile")) {
      if (data.profile !== true || keys.length !== 2) return invalid;
      return {kind:personal ? "profile" : "misplaced"};
    }
    if (keys.includes("enabled") && typeof data.enabled !== "boolean") return invalid;
    const labels = keys.includes("labels") ? data.labels : defaults;
    if (!Array.isArray(labels) || !labels.length || labels.length > 8 ||
        !labels.every(s => ascii(s) && s.length && s.length <= 50 && s.trim() === s) ||
        new Set(labels.map(s => s.toLowerCase())).size !== labels.length) return invalid;
    return data.enabled === false ? {kind:"disabled"} :
      {kind:"active", labels, ...(data.enabled === true ? {enabled:true} : {})};
  }

  function sha(id) {
    requireThat(ascii(id) && /^[a-f0-9]{40}$/.test(id));
    return id;
  }

  function metadata(data, slug) {
    const [login,name] = slug.split("/");
    const {id,owner,default_branch:branch,has_issues:issues} = data;
    requireThat(positive(id) && object(owner) && positive(owner.id) && ascii(owner.login) &&
      ascii(data.full_name) && ascii(data.name) && typeof issues === "boolean");
    requireThat(data.full_name.toLowerCase() === slug && owner.login.toLowerCase() === login &&
      data.name.toLowerCase() === name, "changed");
    requireThat(["User","Organization"].includes(owner.type) && data.visibility === "public" &&
      data.private === false && data.fork === false && data.archived === false &&
      data.disabled === false && data.mirror_url === null, "ineligible");
    requireThat(ascii(branch) && /^[A-Za-z0-9_./-]{1,150}$/.test(branch) &&
      !branch.includes("..") && !branch.endsWith(".") &&
      branch.split("/").every(s => s && !s.startsWith(".") && !s.endsWith(".lock")), "branch");
    return {id, owner:owner.id, type:owner.type, branch, issues};
  }

  function transport(slug, signal, issuePage = false) {
    let remaining = (issuePage ? 4608 : 2048) * kib, requests = issuePage ? 4 : 8, quota = Infinity;
    const start = performance.now();
    return async (suffix, limit, page = false) => {
      signal.throwIfAborted();
      requireThat(performance.now() - start < 20000, "timeout");
      requireThat(requests-- > 0);
      requireThat(quota > 0, "limited");
      const url = api + slug + suffix;
      const response = await fetch(url, {
        signal, method:"GET", mode:"cors", credentials:"omit", redirect:"error",
        cache:"no-store", referrerPolicy:"no-referrer", headers:{Accept:"application/vnd.github+json"}
      });
      requireThat(!response.redirected && response.url === url);
      const {headers,status} = response;
      if (status === 403 || status === 429 || headers.has("retry-after")) throw new Stop("limited");
      if (status === 404 && !suffix) throw new Stop("unreadable");
      requireThat(status === 200 && response.body && /^(application\/json|application\/vnd\.github[^;]*\+json)(;|$)/i.test(headers.get("content-type")));
      const left = headers.get("x-ratelimit-remaining"), reset = headers.get("x-ratelimit-reset");
      requireThat(/^\d{1,10}$/.test(left) && /^\d{1,11}$/.test(reset) && Number(reset) * 1000 > Date.now() &&
        (!headers.has("age") || headers.get("age") === "0"));
      quota = Number(left);
      const cap = Math.min(remaining, limit);
      const length = headers.get("content-length");
      requireThat(length === null || (/^\d+$/.test(length) && Number(length) <= cap), "large");
      const reader = response.body.getReader(), parts = [];
      let size = 0;
      try {
        while (true) {
          const {done,value} = await reader.read();
          if (done) break;
          size += value.byteLength;
          requireThat(size <= cap, "large");
          parts.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      remaining -= size;
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of parts) {
        bytes.set(chunk,offset);
        offset += chunk.byteLength;
      }
      return decode(bytes, page);
    };
  }

  async function entry(get, id, name) {
    const tree = await get("/git/trees/" + sha(id), 2048 * kib);
    requireThat(tree.sha === id && tree.truncated === false && Array.isArray(tree.tree));
    const seen = new Set();
    const kinds = new Map([["040000","tree"],["160000","commit"],["100644","blob"],
      ["100755","blob"],["120000","blob"]]);
    let match;
    for (const item of tree.tree) {
      requireThat(object(item) && typeof item.path === "string" && item.path &&
        !/[\/\0]/.test(item.path) && ![".",".."].includes(item.path) && sha(item.sha));
      if (item.path.toLowerCase() === name) {
        requireThat(!match && item.path === name, "layout");
        match = item;
      } else {
        requireThat(!seen.has(item.path) && kinds.has(item.mode) && kinds.get(item.mode) === item.type);
        seen.add(item.path);
      }
    }
    return match;
  }

  async function readFile(get, head, personal) {
    const commit = await get("/git/commits/" + head, 128 * kib);
    requireThat(commit.sha === head && object(commit.tree));
    const folder = await entry(get,commit.tree.sha,".github");
    if (!folder) return {kind:"missing"};
    requireThat(folder.type === "tree" && folder.mode === "040000", "layout");
    const file = await entry(get,folder.sha,"openpool.json");
    if (!file) return {kind:"missing"};
    requireThat(file.type === "blob" && file.mode === "100644", "layout");
    requireThat(positive(file.size) && file.size <= maxFile, "size");
    return {...await readBlob(get,file,personal), file:{sha:file.sha,size:file.size}};
  }

  async function readBlob(get, file, personal) {
    const blob = await get("/git/blobs/" + file.sha, 128 * kib);
    requireThat(blob.sha === file.sha && blob.size === file.size && blob.encoding === "base64" &&
      typeof blob.content === "string" && blob.content.length <= 100000);
    const encoded = blob.content.replace(/\n/g,"");
    const binary = atob(encoded);
    requireThat(binary.length === file.size && btoa(binary) === encoded);
    const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
    // Git object ID compatibility, not a signature or proof of authorship.
    const prefix = new TextEncoder().encode("blob " + bytes.length + "\0");
    const framed = new Uint8Array(prefix.length + bytes.length);
    framed.set(prefix);
    framed.set(bytes,prefix.length);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-1",framed));
    requireThat(Array.from(digest,n => n.toString(16).padStart(2,"0")).join("") === file.sha);
    return policy(bytes,personal);
  }

  async function head(get, branch) {
    const ref = await get("/git/ref/heads/" + branch,8*kib);
    requireThat(ref.ref === "refs/heads/" + branch && ref.object?.type === "commit");
    return sha(ref.object.sha);
  }

  async function verify(get, slug, meta, pin) {
    requireThat(await head(get,meta.branch) === pin &&
      JSON.stringify(metadata(await get("",128*kib),slug)) === JSON.stringify(meta),"changed");
  }

  async function inspect(slug, signal) {
    requireThat(globalThis.crypto?.subtle, "browser");
    const get = transport(slug,signal);
    const meta = metadata(await get("",128*kib),slug);
    const pin = await head(get,meta.branch);
    const [owner,repo] = slug.split("/");
    const result = await readFile(get,pin,owner === repo && meta.type === "User");
    await verify(get,slug,meta,pin);
    return {...result, slug, meta, branch:meta.branch, issues:meta.issues, pin};
  }

  // Match the studio's simple label policy. These case folds can produce ASCII.
  const folds = {"ß":"ss","ſ":"s","ﬀ":"ff","ﬁ":"fi","ﬂ":"fl","ﬃ":"ffi","ﬄ":"ffl","ﬅ":"st","ﬆ":"st"};
  function candidates(rows, slug, labels) {
    requireThat(rows.length <= 100);
    const wanted = new Set(labels.map(s => s.toLowerCase()));
    const seen = new Set(), ids = new Set(), numbers = [];
    let pulls = 0, locked = 0, assigned = 0, unlabelled = 0;
    const same = (value,expected) => ascii(value) && value.toLowerCase() === expected;
    for (const row of rows) {
      requireThat(object(row) && same(row.repository_url,api+slug) &&
        positive(row.number) && !seen.has(row.number) && row.state === "open" &&
        typeof row.locked === "boolean" && Array.isArray(row.assignees) && Array.isArray(row.labels) &&
        (!("id" in row) || (positive(row.id) && !ids.has(row.id))) &&
        (!("updated_at" in row) || typeof row.updated_at === "string") &&
        (!("url" in row) || same(row.url,api+slug+"/issues/"+row.number)));
      seen.add(row.number);
      if ("id" in row) ids.add(row.id);
      const names = row.labels.map(l => l?.name);
      requireThat(names.every(n => typeof n === "string" && n) && names.length === new Set(names).size);
      // Classify each exclusion once, even if a pull request also has an assignee.
      if ("pull_request" in row) { pulls++; continue; }
      if (row.locked) { locked++; continue; }
      if (row.assignee != null || row.assignees.length) { assigned++; continue; }
      requireThat(!("html_url" in row) || same(row.html_url,git+slug+"/issues/"+row.number));
      if (names.some(n => wanted.has(n.toLowerCase().replace(/[ßſﬀ-ﬆ]/g,c => folds[c])))) {
        requireThat(row.number < 1e10); // Plan accepts at most ten digits.
        numbers.push(row.number);
      } else unlabelled++;
    }
    return {numbers, total:rows.length, pulls, locked, assigned, unlabelled};
  }

  const general = ({labels,enabled}) => enabled === undefined &&
    labels?.length === 1 && labels[0] === "openpool";

  // Issue bodies, comments and URLs returned by GitHub never enter a task.
  // Only the display list uses the title. Recheck stable IDs before handoff.
  function projectIssues(rows, result) {
    const wanted = new Set(result.numbers);
    return rows.filter(row => wanted.has(row.number)).map(row => {
      const tags = row.labels.filter(l => l.name === "openpool");
      requireThat(tags.length === 1 && positive(tags[0].id) && positive(row.id) &&
        typeof row.title === "string" && row.title.length > 0 && row.title.length <= 2048 &&
        typeof row.updated_at === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(row.updated_at) &&
        Number.isFinite(Date.parse(row.updated_at)), "changed");
      return Object.freeze({
        id:row.id, number:row.number, tag:tags[0].id, updated:row.updated_at,
        title:row.title.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g," ")
      });
    });
  }

  async function lookup({slug,meta,pin,file,labels}, signal, queue = false, number = 0) {
    const get = transport(slug,signal,true);
    const rows = number ? [await get("/issues/"+number, 1024*kib)] :
      await get("/issues?state=open&"+(queue?"labels=openpool&":"")+"sort=created&direction=desc&per_page=100",
        4096*kib,true);
    if (number) requireThat(rows[0]?.number === number && rows[0].state === "open", "removed");
    const result = candidates(rows,slug,labels);
    if (queue) result.rows = projectIssues(rows,result);
    // The unchanged commit pins both trees. Verify the blob and policy again,
    // then require the same head, branch, owner, project and Issues setting.
    const fresh = await readBlob(get,file,false);
    requireThat(fresh.kind === "active" && JSON.stringify(fresh.labels) === JSON.stringify(labels),"changed");
    await verify(get,slug,meta,pin);
    return result;
  }

  const messages = {
    removed:["Issue unavailable","The issue must still be open, unlocked, unassigned and labelled openpool."],
    edited:["Issue changed","This issue or its label changed during review. Check the project again."],
    wrongRule:["Different project rules","This project hasn’t opted in to the general openpool label."],
    noIssues:["Issues disabled","GitHub Issues is off for this project."],
    active:["Valid project opt-in", "The file is active. This check does not register the project or grant permission."],
    failed:["Issue check stopped", "Couldn’t verify the issue page and project together. Check the file again before looking for issues."],
    missing:["File missing", "The default branch has no "+path+". If you maintain this project, add the file on GitHub, then check again."],
    disabled:["Project opted out", "The file sets enabled to false. Respect the maintainer’s choice."],
    profile:["Profile file only", "This personal profile file requests credit. It does not opt the project in or confirm any credited work."],
    misplaced:["Profile in the wrong repository", "A profile needs a personal repository named after its owner, such as login/login. This file does not opt the project in."],
    invalid:["Invalid opt-in file", "Check for repeated keys, extra fields or invalid labels. The file needs UTF-8 JSON and the integer 1 for openpool."],
    advanced:["Policy needs review", "This checker supports the simple file only. Keep the original policy and review its rules separately."],
    ineligible:["Repository not eligible", "Only public, active repositories that are neither forks nor mirrors can qualify."],
    changed:["Repository changed", "The identity, branch or commit did not match. Verify the current URL on GitHub and check again."],
    branch:["Branch not verified", "This checker cannot verify the default branch name. Check the file manually."],
    layout:["File path not verified", "Check the exact spelling of "+path+". It must be an ordinary, non-executable file inside a directory."],
    size:["File size not supported", "The file must contain at least one byte and be no larger than 64 KiB."],
    unreadable:["No public repository found", "Verify the exact URL and visibility. A private or unavailable repository can also produce this result."],
    limited:["GitHub limited the check", "Public reads may be restricted or out of quota. Wait before trying again."],
    large:["Response too large", "This check stops at its data limit. Inspect the default branch on GitHub instead."],
    uncertain:["Couldn’t verify this file", "GitHub returned incomplete or inconsistent information. A missing file cannot be assumed. Check again later."],
    timeout:["Check timed out", "The check stopped after 20 seconds. Try again later."],
    browser:["Browser verification unavailable", "Use an HTTPS copy in a browser with Web Crypto, or inspect the default branch on GitHub."],
    network:["Couldn’t reach GitHub", "Check the connection and exact URL. Browser restrictions, redirects and offline access can prevent verification."]
  };

  if ($("op-issues")) {
    const snapshots = new WeakMap();
    function failure(e, signal) {
      const kind = signal.aborted ? "timeout" :
        e instanceof Stop ? e.message : e instanceof TypeError ? "network" : "uncertain";
      const [title,reason] = messages[kind] || messages.uncertain;
      return {kind:"error",title,reason};
    }
    window.PoolIssues = Object.freeze({
      async read(slug,number,signal) {
        try {
          requireThat(slug && repository(git+slug) === slug &&
            !/(?:^|\/)(?:sk-|gh[pousr]_|github_pat_|xoxb-)/.test(slug) &&
            (number === 0 || (positive(number) && number < 1e10)));
          const snapshot = await inspect(slug,signal);
          requireThat(snapshot.kind === "active",snapshot.kind);
          requireThat(general(snapshot),"wrongRule");
          requireThat(snapshot.issues,"noIssues");
          const {rows,total} = await lookup(snapshot,signal,true,number);
          if(number)requireThat(rows.length === 1,"removed");
          const result = Object.freeze({kind:"ready",slug,pin:snapshot.pin,repoId:snapshot.meta.id,
            ownerId:snapshot.meta.owner,rows:Object.freeze(rows),total});
          snapshots.set(result,snapshot);
          return result;
        } catch(e) { return failure(e,signal); }
      },
      async recheck(result,number,signal) {
        try {
          const snapshot = snapshots.get(result);
          requireThat(snapshot,"changed");
          const expected = result.rows.find(row=>row.number === number);
          requireThat(expected,"removed");
          const {rows} = await lookup(snapshot,signal,true,number);
          requireThat(rows.length === 1,"removed");
          requireThat(JSON.stringify(expected) === JSON.stringify(rows[0]),"edited");
          return {kind:"verified"};
        } catch(e) {return failure(e,signal);}
      }
    });
    return;
  }

  // Join needs the same pinned, read-only decision without the check page's DOM.
  if ($("op-setup")) {
    window.PoolSetupCheck = Object.freeze({
      async read(slug, signal) {
        requireThat(slug && repository(git + slug) === slug);
        try {
          return await inspect(slug, signal);
        } catch (error) {
          const kind = signal.aborted ? "timeout" :
            error instanceof Stop ? error.message : error instanceof TypeError ? "network" : "uncertain";
          const [title, reason] = messages[kind] || messages.uncertain;
          return {kind, title, reason};
        }
      }
    });
    return;
  }

  function action(title, href, external=false) {
    const link = document.createElement("a");
    link.textContent = title;
    link.href = href;
    if (external) {
      link.rel = "noreferrer noopener";
      link.referrerPolicy = "no-referrer";
    }
    $("actions").append(link);
  }

  function hideGuide() {
    if (!guide) return;
    $("guided").hidden = true;
    guide.removeAttribute("href");
  }

  function showGuide({kind,slug,labels,issues,pin,enabled}) {
    // Run and Join accept a public slug only. Neither receives a previous decision.
    if (!guide || !pin || /(?:^|\/)(?:sk-|gh[pousr]_|github_pat_|xoxb-)/.test(slug)) return;
    const missing = kind === "missing";
    if (kind === "active" && issues && general({labels,enabled})) {
      guide.href = "/issues/#"+slug;
      guide.textContent = "Browse tagged issues →";
      $("guideNote").textContent = "Choose any approved issue and prepare a task for your coding agent.";
      $("guided").hidden = false;
      return;
    }
    if (!missing && !(kind === "active" && issues &&
        labels.length === 1 && labels[0] === "openpool: readme")) return;
    guide.href = (missing ? "../join/index.html#" : "../run/index.html#") + slug;
    guide.textContent = missing ? "Set up OpenPool →" : "Check README links →";
    $("guideNote").textContent = missing ?
      "Have your agent prepare the file or use GitHub. " +
        (issues ? "Nothing is posted." : "GitHub Issues is currently off.") :
      "Choose “Find a fix” to recheck the branch and rule, then look for an open, unlocked, unassigned issue with this label.";
    $("guided").hidden = false;
  }

  function display(slug, result) {
    const {kind,pin,branch,labels,issues} = result;
    const [title,reason] = messages[kind];
    $("result").dataset.state = kind;
    $("verdict").textContent = title;
    $("slug").textContent = slug;
    $("reason").textContent = reason;
    $("stamp").textContent = pin ? "Checked "+path+" on "+branch+" · Commit "+pin.slice(0,12) : "";
    if (kind === "active") {
      if (issues) {
        if (picks) consent = result;
        $("next").hidden = false;
        for (const label of labels) {
          const item = document.createElement("li");
          item.textContent = label;
          $("labels").append(item);
        }
        action("View issues on GitHub",git+slug+"/issues",true);
        action("Manage labels",git+slug+"/labels",true);
      } else {
        $("reason").textContent = "The project file is active, but GitHub Issues is turned off. No issues were checked.";
        action("View repository",git+slug,true);
      }
      action("Preview cards","../cards/index.html#"+slug);
    } else if (kind === "missing") {
      action("Advanced settings","../setup/index.html#"+slug);
      action("Open repository",git+slug,true);
    } else if (pin) {
      action("Open repository on GitHub",git+slug,true);
    } else if (location.protocol === "file:" && (kind === "network" || kind === "browser")) {
      $("reason").textContent += " Local files may be blocked. Use the HTTPS site or inspect "+path+" on GitHub.";
    }
    showGuide(result);
    $("result").hidden = false;
    if (document.activeElement === $("url") || document.activeElement === $("submit")) {
      $("verdict").focus();
    } else {
      $("status").className = "sr";
      $("status").textContent = slug+" · "+title;
    }
  }

  function showMatches(slug, {numbers,total,pulls,locked,assigned,unlabelled}) {
    const count = numbers.length, issues = total - pulls;
    const plural = (n, word) => n+" "+word+(n === 1 ? "" : "s");
    const skipped = [];
    if (pulls) skipped.push(plural(pulls,"pull request"));
    if (locked) skipped.push(plural(locked,"locked issue"));
    if (assigned) skipped.push(plural(assigned,"assigned issue"));
    if (unlabelled) skipped.push(plural(unlabelled,"issue")+" without a matching label");
    $("count").textContent = count ? plural(count,"matching issue") :
      issues ? "No matches on this page" : "No open issues on this page";
    const detail = !issues && pulls ?
      "GitHub returned "+plural(pulls,"pull request")+" and no issues." :
      !total ? "GitHub returned no open issues or pull requests." :
      "Checked "+total+" open "+(total === 1 ? "item" : "items")+", newest first."+
        (skipped.length ? " Skipped "+skipped.join(", ")+"." : "");
    $("coverage").textContent = detail+(total === 100 ? " Older issues may be missing." : "");
    $("claims").textContent = count ? "Claims unknown. Check with the maintainer before starting." :
      "Maintainers can invite help by adding one of the labels above to an open, unlocked and unassigned issue.";
    copyLinks = numbers.slice(0,10).map(n => git+slug+"/issues/"+n);
    for (const [index,n] of numbers.entries()) {
      const item = document.createElement("li"), link = document.createElement("a");
      link.href = git+slug+"/issues/"+n;
      link.textContent = "#"+n;
      link.setAttribute("aria-label","View issue "+n+" on GitHub");
      link.rel = "noreferrer noopener";
      item.append(link);
      (index < 10 ? $("first") : $("others")).append(item);
    }
    $("more").hidden = count <= 10;
    $("rest").textContent = count > 10 ? "Show "+(count-10)+" more" : "";
    $("copy").textContent = count > 10 ? "Copy first 10 links" : "Copy issue links";
    $("transfer").hidden = !count;
    picks.hidden = false;
    $("find").parentElement.hidden = true;
    $("count").focus();
  }

  let task, expiry, checkedAt, consent, copyLinks = [];
  function stop() {
    task?.abort();
    task = null;
    if (picks) $("find").textContent = "Find issues";
    $("submit").textContent = "Check file";
    $("status").className = "";
    $("status").textContent = "";
  }
  function clearMatches() {
    consent = null;
    picks.hidden = $("more").hidden = $("transfer").hidden = $("manual").hidden = true;
    copyLinks = [];
    $("copy").removeAttribute("aria-disabled");
    $("more").open = $("find").parentElement.hidden = false;
    $("manual").value = "";
    for (const id of ["first","others","count","coverage","rest","copied"]) $(id).replaceChildren();
  }
  function clear() {
    stop();
    hideGuide();
    if (picks) clearMatches();
    checkedAt = null;
    clearTimeout(expiry);
    $("result").hidden = $("next").hidden = true;
    delete $("result").dataset.state;
    $("starter").hidden = false;
    $("url").removeAttribute("aria-invalid");
    for (const id of ["labels","actions","slug","verdict","reason","stamp","error"]) $(id).replaceChildren();
  }
  function expire() {
    if (!checkedAt) return;
    clearTimeout(expiry);
    const elapsed = Math.max(Date.now()-checkedAt.wall,performance.now()-checkedAt.start);
    if (Date.now() >= checkedAt.wall && elapsed < 120000) {
      expiry = setTimeout(expire,120000-elapsed);
      return;
    }
    clear();
    $("status").textContent = "Result expired. Check again for a fresh snapshot.";
  }
  function prefill() {
    clear();
    const hint = location.hash.slice(1);
    const slug = repository(git+hint);
    $("url").value = slug && hint.toLowerCase() === slug ? git+slug : "";
  }
  $("url").addEventListener("input",clear);
  function trusted(event) {
    return event.isTrusted && !document.hidden && (!navigator.userActivation || navigator.userActivation.isActive);
  }
  function current(snapshot) {
    expire();
    if (!snapshot || consent !== snapshot) return false;
    if (document.hidden || repository($("url").value) !== snapshot.slug) {
      clear();
      return false;
    }
    return true;
  }

  if (picks) {
    // After sleep, a link activation can run before the overdue expiry timer.
    for (const name of ["click","auxclick","contextmenu","dragstart"]) {
      guide?.addEventListener(name,event => {
        expire();
        if (!checkedAt || task || !event.isTrusted) event.preventDefault();
        if (checkedAt && (document.hidden || repository($("url").value) !== $("slug").textContent)) {
          event.preventDefault();
          clear();
        }
      });
      picks.addEventListener(name,event => {
        if (!current(consent)) event.preventDefault();
      },true);
    }

    $("find").addEventListener("click",async event => {
      const snapshot = consent;
      if (!trusted(event) || !current(snapshot) || !picks.hidden) return;
      if (task) {
        clear();
        $("status").textContent = "Issue check cancelled. Check the file again to start over.";
        $("submit").focus();
        return;
      }
      const run = task = new AbortController();
      const timer = setTimeout(()=>run.abort(),20000);
      const start = performance.now(), wall = Date.now();
      hideGuide();
      $("find").textContent = "Cancel";
      $("status").textContent = "Reading one issue page and rechecking the project…";
      let result, reason;
      try {
        result = await lookup(snapshot,run.signal);
      } catch (e) {
        reason = e instanceof Stop && ["changed","limited","large","timeout"].includes(e.message) ?
          e.message : "failed";
      } finally {
        clearTimeout(timer);
      }
      if (task !== run || !current(snapshot)) return;
      if (run.signal.aborted || performance.now()-start >= 20000 ||
          Date.now()-wall >= 20000 || Date.now()<wall) reason = "timeout";
      stop();
      if (reason) {
        clear();
        $("starter").hidden = true;
        $("submit").focus({preventScroll:true});
        display(snapshot.slug,{kind:reason});
        return;
      }
      showGuide(snapshot);
      showMatches(snapshot.slug,result);
    });

    $("copy").addEventListener("click",async event => {
      const snapshot = consent;
      if (!trusted(event) || !current(snapshot) || !copyLinks.length || $("copy").hasAttribute("aria-disabled")) return;
      const links = copyLinks;
      $("copy").setAttribute("aria-disabled","true");
      $("manual").hidden = true;
      $("copied").textContent = "";
      try {
        await navigator.clipboard.writeText(links.join("\n"));
        if (current(snapshot)) $("copied").textContent =
          (links.length === 1 ? "Link copied." : links.length+" links copied.")+" Paste into Issue links in Plan.";
      } catch {
        if (!current(snapshot)) return;
        $("copied").textContent = "Select and copy these links, then paste them into Plan.";
        $("manual").value = links.join("\n");
        $("manual").hidden = false;
        $("manual").focus();
        $("manual").select();
        $("manual").scrollTop = 0;
      } finally {
        if (consent === snapshot) $("copy").removeAttribute("aria-disabled");
      }
    });
  }

  // Native Enter activates the submit button. Disallow script-only submissions.
  $("form").addEventListener("submit",event => event.preventDefault());
  $("submit").addEventListener("click",async event => {
    event.preventDefault();
    if (!trusted(event)) return;
    if (task && !consent) {
      clear();
      $("status").textContent = "Check cancelled.";
      return;
    }
    clear();
    const input = $("url").value, slug = repository(input);
    if (!slug) {
      $("url").setAttribute("aria-invalid","true");
      $("error").textContent = "Enter only https://github.com/owner/repo without a page, query or fragment.";
      $("url").focus();
      return;
    }
    const run = task = new AbortController();
    const clock = {start:performance.now(), wall:Date.now()};
    const timer = setTimeout(()=>run.abort(),20000);
    $("status").textContent = "Checking the public file on GitHub…";
    $("starter").hidden = true;
    $("submit").textContent = "Cancel";
    let result;
    try {
      result = await inspect(slug,run.signal);
    } catch (e) {
      result = {kind:e instanceof Stop ? e.message : e instanceof TypeError ? "network" : "uncertain"};
    } finally {
      clearTimeout(timer);
    }
    if (task !== run) return;
    if (input !== $("url").value || document.hidden) return clear();
    if (run.signal.aborted || performance.now()-clock.start >= 20000 ||
        Date.now()-clock.wall >= 20000 || Date.now()<clock.wall) result = {kind:"timeout"};
    stop();
    display(slug,result);
    checkedAt = clock;
    expire();
  });
  document.querySelector(".skip").onclick = event => {
    event.preventDefault();
    $("main").focus();
  };
  window.addEventListener("hashchange",prefill);
  window.addEventListener("pagehide",clear);
  document.addEventListener("visibilitychange",() => {
    if (document.hidden && (picks || task)) clear();
    else expire();
  });
  prefill();
  $("submit").disabled = false;
})();

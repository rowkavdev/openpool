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
  function decode(bytes, page = false, search = false) {
    const raw = new TextDecoder("utf-8", {fatal:true, ignoreBOM:true}).decode(bytes);
    let keys = 0;
    const data = JSON.parse(raw, (key, value) => {
      if (object(value)) keys += Object.keys(value).length;
      return value;
    });
    const syntax = raw.replace(/"(?:[^"\\]|\\.)*"/g, " ");
    requireThat((page ? Array.isArray(data) : object(data)) &&
      (search || !/\d[.eE]/.test(syntax)) && (syntax.match(/:/g) || []).length === keys);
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
    return data.enabled === false ? {kind:"disabled"} : {kind:"active", labels};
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

  function transport(slug, signal, issuePage = false, request = fetch) {
    let remaining = (issuePage ? 4608 : 2048) * kib, requests = issuePage ? 4 : 8, quota = Infinity;
    const start = performance.now();
    return async (suffix, limit, page = false) => {
      signal.throwIfAborted();
      requireThat(performance.now() - start < 20000, "timeout");
      requireThat(requests-- > 0);
      requireThat(quota > 0, "limited");
      const url = slug === null
        ? "https://api.github.com/search/repositories?q=topic%3Aopenpool%20is%3Apublic%20archived%3Afalse&per_page=3"
        : api + slug + suffix;
      const response = await request(url, {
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
      // Only repository search has decimal relevance scores. Never relax file parsing.
      return decode(bytes, page, slug === null);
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

  async function inspect(slug, signal, get = transport(slug,signal)) {
    requireThat(globalThis.crypto?.subtle, "browser");
    const meta = metadata(await get("",128*kib),slug);
    const pin = await head(get,meta.branch);
    const [owner,repo] = slug.split("/");
    const result = await readFile(get,pin,owner === repo && meta.type === "User");
    await verify(get,slug,meta,pin);
    return {...result, slug, meta, branch:meta.branch, issues:meta.issues, pin};
  }

  // Optional topic page. Use the same bounded reader and policy without binding Check UI.
  if (document.currentScript?.hasAttribute("data-topic-checks")) {
    window.PoolTopicChecks = Object.freeze({
      repository,
      search: (signal, request) => transport(null,signal,false,request)("",256*kib),
      async project(slug, id, signal, request) {
        requireThat(typeof slug === "string" && repository(git+slug) === slug && slug && positive(id));
        const get = transport(slug,signal,false,request);
        const result = await inspect(slug,signal,async (suffix, limit) => {
          const data = await get(suffix,limit);
          // Recheck the search identity and current topic at both ends of the pinned read.
          if (!suffix) requireThat(data.id === id && Array.isArray(data.topics) &&
            data.topics.includes("openpool"), "changed");
          return data;
        });
        // Export only the type of work. Keep all repository-provided label text out of the view.
        if (result.kind !== "active") return result.kind;
        if (!result.issues) return "issues-off";
        return result.labels.length === 1 && result.labels[0] === "openpool: readme" ? "readme" : "active";
      }
    });
    return;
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

  async function lookup({slug,meta,pin,file,labels}, signal) {
    const get = transport(slug,signal,true);
    const result = candidates(await get("/issues?state=open&sort=created&direction=desc&per_page=100",
      4096*kib,true),slug,labels);
    // The unchanged commit pins both trees. Verify the blob and policy again,
    // then require the same head, branch, owner, project and Issues setting.
    const fresh = await readBlob(get,file,false);
    requireThat(fresh.kind === "active" && JSON.stringify(fresh.labels) === JSON.stringify(labels),"changed");
    await verify(get,slug,meta,pin);
    return result;
  }

  const messages = {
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

  function showGuide({kind,slug,labels,issues,pin}) {
    // Run and Join accept a public slug only. Neither receives a previous decision.
    if (!guide || !pin || /(?:^|\/)(?:sk-|gh[pousr]_|github_pat_|xoxb-)/.test(slug)) return;
    const missing = kind === "missing";
    if (!missing && !(kind === "active" && issues &&
        labels.length === 1 && labels[0] === "openpool: readme")) return;
    guide.href = (missing ? "../join/index.html#" : "../run/index.html#") + slug;
    guide.textContent = missing ? "Invite a README fix →" : "Check README links →";
    $("guideNote").textContent = missing ?
      "Maintainers can prepare the file and label for review. " +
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
      action("Create a config","../../site/index.html#"+slug);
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

;
// Static invitation artwork. This page never reads directory or activity data.
const Invitation = (() => {
  "use strict";

  function repository(raw) {
    if (!/^[ -~]{1,170}$/.test(raw)) return "";
    const value = raw.trim().replace(/^https:\/\/github\.com\//i, "").replace(/\/$/, "");
    if (!/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9_.-]{1,100}$/i.test(value)) return "";
    if (value.split("/")[0].includes("--") || /\/(?:\.|\.\.)$|\.git$/i.test(value)) return "";
    return value.toLowerCase();
  }

  // Do not guess the trustworthiness of arbitrary hosts or do DNS lookups.
  // A publisher can add exact reviewed HTTPS home folders here, including the final slash.
  const published = new Set([]);
  function site(raw) {
    if (!/^[!-~]{1,220}$/.test(raw)) return "";
    const match = /^https:\/\/([a-z0-9.-]+)((?:\/[a-z0-9][a-z0-9_-]*)*)\/?$/i.exec(raw);
    if (!match) return "";
    const host = match[1].toLowerCase();
    const folder = "https://" + host + match[2] + "/";
    const pages = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:github\.io|pages\.dev)$/;
    return !host.startsWith("xn--") && (pages.test(host) || published.has(folder)) ? folder : "";
  }

  function suggestion(location) {
    if (location.protocol !== "https:" || location.username || location.password) return "";
    const suffix = /cards\/(?:index\.html)?$/;
    if (!/\/cards\/(?:index\.html)?$/.test(location.pathname)) return "";
    return site(location.origin + location.pathname.replace(suffix, ""));
  }

  const sizes = {
    standard: {w: 236, h: 44, r: 10, x: 13, s: .79, start: 46, baseline: 28, type: 16, divider: 130, second: 140, arrow: 216},
    tiny: {w: 178, h: 30, r: 7, x: 9, s: .59, start: 34, baseline: 19.5, type: 12, divider: 97, second: 105, arrow: 163}
  };
  const alt = (repo, check) => check ? "Check " + repo + " on OpenPool" : "Explore " + repo + " on GitHub";
  const family = "Arial, sans-serif";

  function displayName(name, size) {
    const ctx = document.createElement("canvas").getContext("2d");
    ctx.font = "bold " + size.type + "px " + family;
    const fits = value => ctx.measureText("Explore " + value).width <= size.arrow - size.start - 19;
    if (fits(name)) return name;
    for (let length = Math.min(22, name.length - 1); length > 1; length--) {
      const tail = Math.floor(length / 3) || 1;
      const compact = name.slice(0, length - tail) + "…" + name.slice(-tail);
      if (fits(compact)) return compact;
    }
    return "project";
  }

  // Draw the same primitives in both formats. No remote fonts, styles or linked images.
  function artwork(model, tone) {
    const size = sizes[model.size];
    const {w, h, r, x, s, start, baseline, type, divider, second, arrow} = size;
    const dark = tone === "dark";
    const solid = model.look === "solid";
    const project = model.look === "project";
    const blue = dark ? "#adc3ff" : "#1749df";
    const paper = dark ? "#1a1e26" : "#ffffff";
    const ink = dark ? "#f5f7ff" : "#14161a";
    const foreground = solid ? (dark ? "#101934" : "#ffffff") : ink;
    const accent = solid ? foreground : blue;
    const background = solid ? blue : paper;
    const outline = solid ? background : (dark ? "#727f99" : "#9da9be");
    const radius = project ? h / 2 - .5 : r;
    const title = alt(model.repo, model.check);
    const ns = "http://www.w3.org/2000/svg";
    const element = (tag, attrs) => {
      const el = document.createElementNS(ns, tag);
      for (const [key,value] of Object.entries(attrs)) el.setAttribute(key, value);
      return el;
    };
    const svg = element("svg", {width:w, height:h, viewBox:`0 0 ${w} ${h}`, role:"img", "aria-label":title});
    const label = element("title", {});
    label.textContent = title;
    svg.append(label, element("rect", {x:.5, y:.5, width:w-1, height:h-1, rx:radius,
      fill:background, stroke:outline}));

    const mark = element("g", {transform:`translate(${x} ${h/2-16*s}) scale(${s})`});
    const arcs = "M3 16a13.5 13.5 0 0 0 27 0M9.9 16a6.6 6.6 0 0 0 13.2 0";
    mark.append(element("path", {d:arcs, fill:"none", stroke:accent, "stroke-width":4, "stroke-linecap":"round"}),
      element("circle", {cx:16.5,cy:7,r:4.5,fill:accent}));
    svg.append(mark);
    const words = project
      ? [[start, "Explore " + displayName(model.repo.split("/")[1], size)]]
      : [[start, "OpenPool"], [second, "Explore"]];
    for (const [left,word] of words) {
      const text = element("text", {x:left,y:baseline,fill:foreground,"font-family":family,
        "font-size":type,"font-weight":700});
      text.textContent = word;
      svg.append(text);
    }
    const line = dark ? "#64718b" : "#b6c2d7";
    if (!project) svg.append(element("rect", {x:divider,y:h/4,width:1,height:h/2,
      fill:solid ? foreground : line,opacity:solid ? .5 : 1}));
    const a = h === 44 ? 5 : 3.5;
    const pointer = `M${arrow-a} ${h/2+a}l${2*a} ${-2*a}m${-2*a} 0h${2*a}v${2*a}`;
    const weight = h === 44 ? 2 : 1.6;
    svg.append(element("path", {d:pointer,stroke:accent,"stroke-width":weight,
      "stroke-linecap":"round","stroke-linejoin":"round",fill:"none"}));

    function png() {
      const canvas = document.createElement("canvas");
      canvas.width = 3*w;
      canvas.height = 3*h;
      const ctx = canvas.getContext("2d");
      ctx.scale(3,3);
      ctx.beginPath();
      ctx.roundRect(.5,.5,w-1,h-1,radius);
      ctx.fillStyle = background;
      ctx.strokeStyle = outline;
      ctx.fill();
      ctx.stroke();
      ctx.save();
      ctx.translate(x,h/2-16*s);
      ctx.scale(s,s);
      ctx.lineCap = "round";
      ctx.strokeStyle = ctx.fillStyle = accent;
      ctx.lineWidth = 4;
      ctx.stroke(new Path2D(arcs));
      ctx.beginPath();
      ctx.arc(16.5,7,4.5,0,2*Math.PI);
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = foreground;
      ctx.font = "bold " + type + "px " + family;
      for (const [left,word] of words) ctx.fillText(word,left,baseline);
      if (!project) {
        ctx.fillStyle = solid ? foreground : line;
        ctx.globalAlpha = solid ? .5 : 1;
        ctx.fillRect(divider,h/4,1,h/2);
        ctx.globalAlpha = 1;
      }
      ctx.lineCap = ctx.lineJoin = "round";
      ctx.lineWidth = weight;
      ctx.strokeStyle = accent;
      ctx.stroke(new Path2D(pointer));
      return new Promise((resolve,reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(), "image/png"));
    }

    return { svg, png, vector: () => new Blob([new XMLSerializer().serializeToString(svg)], {type:"image/svg+xml"}) };
  }

  function snippets({repo, check, destination, size, theme}) {
    const {w,h} = sizes[size];
    const title = alt(repo,check);
    const folder = "./openpool-invite/";
    const auto = theme === "auto";
    const first = theme === "dark" ? "dark" : "light";
    const picture = ext => {
      const src = folder + first + ext;
      const image = `<img src="${src}" width="${w}" height="${h}" alt="${title}">`;
      const tag = auto ? `<picture>
    <source media="(prefers-color-scheme: dark)" srcset="${folder}dark${ext}">
    ${image}
  </picture>` : image;
      return `<a href="${destination}">
  ${tag}
</a>`;
    };
    return {
      markdown:auto ? picture(".svg") : `[![${title}](${folder}${first}.svg)](${destination})`,
      html:picture("@3x.png"),
      text:`Interested in contributing to ${repo}? ${check ? "Check the project on OpenPool" : "Explore the project on GitHub"}: ${destination}`
    };
  }

  // A small, uncompressed ZIP with fixed ASCII paths and a deterministic DOS epoch.
  function pack(entries) {
    const encoder = new TextEncoder();
    const parts = [], directory = [];
    let offset = 0, length = 0;
    const header = (bytes, fields) => {
      const data = new Uint8Array(bytes);
      const view = new DataView(data.buffer);
      for (const [index, value, wide] of fields) {
        if (wide) view.setUint32(index, value, true);
        else view.setUint16(index, value, true);
      }
      return data;
    };
    for (const [file,bytes] of entries) {
      const name = encoder.encode("openpool-invite/" + file);
      let crc = -1;
      for (const byte of bytes) {
        crc ^= byte;
        for (let i=0; i<8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
      }
      const common = [[4,20],[12,33],[14,~crc,true],[18,bytes.length,true],[22,bytes.length,true],[26,name.length]];
      parts.push(header(30,[[0,0x04034b50,true],...common]), name, bytes);
      directory.push(header(46,[[0,0x02014b50,true],[4,20],...common.map(([i,v,b])=>[i+2,v,b]),[42,offset,true]]), name);
      offset += 30 + name.length + bytes.length;
      length += 46 + name.length;
    }
    const end = header(22,[[0,0x06054b50,true],[8,entries.length],[10,entries.length],[12,length,true],[16,offset,true]]);
    return new Blob([...parts,...directory,end], {type:"application/zip"});
  }

  return {repository, site, suggestion, sizes, artwork, snippets, pack};
})();

;
(() => {
  "use strict";

  // Fictional transport. Every response stays inside the tab and goes through Check.
  const names = ["field-notes", "aquarium", "paper-kite"];
  const rows = names.map((name, i) => ({
    name, full_name:"example/" + name, id:10 + i, owner:{login:"example", id:5, type:"Organization"},
    visibility:"public", private:false, fork:false, archived:false, disabled:false, mirror_url:null,
    default_branch:"main", has_issues:true, topics:["openpool"]
  }));

  window.PoolTopicExample = async (url, {signal}) => {
    signal.throwIfAborted();
    function reply(data) {
      const response = new Response(JSON.stringify(data), {headers:{
        "Content-Type":"application/json", "X-RateLimit-Remaining":"40",
        "X-RateLimit-Reset":String(Math.floor(Date.now()/1000)+600)
      }});
      Object.defineProperty(response,"url",{value:url});
      return response;
    }
    const path = new URL(url).pathname;
    if (path === "/search/repositories") return reply({items:rows,total_count:3,incomplete_results:false});
    const row = rows.find(r => path.split("/")[3] === r.name);
    const suffix = path.slice(("/repos/" + row.full_name).length);
    const head = "a".repeat(40), root = "b".repeat(40), dir = "c".repeat(40);
    if (!suffix) return reply(row);
    if (suffix === "/git/ref/heads/main") return reply({ref:"refs/heads/main",object:{type:"commit",sha:head}});
    if (suffix === "/git/commits/" + head) return reply({sha:head,tree:{sha:root}});
    if (suffix === "/git/trees/" + root) return reply({sha:root,truncated:false,
      tree:[{path:".github",mode:"040000",type:"tree",sha:dir}]});
    const file = JSON.stringify(row.name !== "paper-kite" ?
      {openpool:1,labels:["openpool: readme"]} : {openpool:1,enabled:true});
    const frame = new TextEncoder().encode("blob " + file.length + "\0" + file);
    const id = await crypto.subtle.digest("SHA-1",frame);
    const sha = Array.from(new Uint8Array(id), n=>n.toString(16).padStart(2,"0")).join("");
    if (suffix === "/git/trees/" + dir) return reply({sha:dir,truncated:false,
      tree:[{path:"openpool.json",mode:"100644",type:"blob",sha,size:file.length}]});
    if (suffix === "/git/blobs/" + sha) return reply({sha,size:file.length,encoding:"base64",content:btoa(file)});
    throw new Error("Unexpected example path.");
  };
})();

;
(() => {
  "use strict";

  const $ = id => document.getElementById(id);
  const checks = window.PoolTopicChecks;
  const github = "https://github.com/";
  let active, timer;
  const visibleClick = event => event.isTrusted && !document.hidden &&
    (!navigator.userActivation || navigator.userActivation.isActive);
  const age = task => Date.now() < task.wall ? Infinity :
    Math.max(performance.now() - task.start, Date.now() - task.wall);

  function busy(state) {
    $("search").hidden = $("example").hidden = state;
    $("cancel").hidden = !state;
  }

  function clear(message = "") {
    const prior = active;
    active = null;
    clearTimeout(timer);
    prior?.control.abort();
    busy(false);
    $("list").replaceChildren();
    $("compare").hidden = true;
    $("compare-state").textContent = "";
    $("review-projects").disabled = true;
    $("review-projects").onclick = null;
    $("kind").textContent = "Project search";
    $("coverage").textContent = "";
    $("results").hidden = !message;
    $("results").removeAttribute("data-wait");
    $("status").textContent = message;
  }

  function expire(task) {
    if (task !== active) return true;
    if (document.hidden || age(task) >= 120000) {
      clear("Results cleared. Search again for a fresh check.");
      return true;
    }
    return false;
  }

  function candidates(page) {
    if (!Number.isSafeInteger(page.total_count) || typeof page.incomplete_results !== "boolean" ||
        !Array.isArray(page.items) || page.items.length > 3 || page.total_count < page.items.length)
      throw new Error();
    const names = new Set(), ids = new Set(), rows = [];
    for (const item of page.items) {
      if (item?.private !== false || item.fork !== false || item.archived !== false ||
          !Number.isSafeInteger(item.id) || item.id < 1 || typeof item.full_name !== "string") continue;
      const slug = checks.repository(github + item.full_name);
      if (!slug || slug !== item.full_name.toLowerCase() ||
          /(?:^|\/)(?:sk-|gh[pousr]_|github_pat_|xoxb-)/.test(slug)) continue;
      if (names.has(slug) || ids.has(item.id)) throw new Error();
      names.add(slug);
      ids.add(item.id);
      rows.push({slug,id:item.id});
    }
    return rows;
  }

  function show(task, names, partial) {
    if (expire(task)) return;
    const {sample, reads} = task;
    $("list").replaceChildren();
    const optionsToCompare = new Map();
    for (const {slug,kind} of names) {
      const item = document.createElement("li");
      const name = document.createElement("b");
      name.textContent = slug;
      const description = document.createElement("span");
      description.className = "listing";
      const scope = document.createElement("span");
      const guided = kind === "readme";
      const off = kind === "issues-off";
      scope.textContent = guided ? "Guided README fixes" : off ? "GitHub Issues is off" : "General contributions";
      if (guided) scope.className = "guided";
      description.append(name,scope);
      if (guided) {
        const label = document.createElement("label");
        label.className = "take";
        const box = document.createElement("input");
        box.type = "checkbox";
        box.autocomplete = "off";
        box.setAttribute("aria-label", "Compare " + slug);
        box.checked = false;
        optionsToCompare.set(slug,box);
        label.append(box,description);
        item.append(label);
      } else item.append(description);
      if (!sample) {
        const actions = document.createElement("span");
        actions.className = "open";
        const options = [["GitHub ↗", github + slug, "View on GitHub "]];
        if (!off) options.push(guided ?
          ["Look for a fix →", "../run/index.html#" + slug, "Look for a fix in "] :
          ["Check issues →", "../check/index.html#" + slug, "Check issues for "]);
        for (const [title, path, label] of options) {
          const link = document.createElement("a");
          link.href = path;
          link.textContent = title;
          link.setAttribute("aria-label",label + slug);
          link.rel = "noreferrer";
          for (const action of ["click","auxclick","contextmenu","dragstart"]) {
            link.addEventListener(action,event => { if (expire(task)) event.preventDefault(); });
          }
          actions.append(link);
        }
        item.append(actions);
      }
      $("list").append(item);
    }
    if (optionsToCompare.size) {
      const submit = $("review-projects");
      $("compare").hidden = false;
      const checked = () => [...optionsToCompare].filter(([,box]) => box.isConnected && box.checked).map(([name])=>name);
      function selected() {
        if (expire(task)) return;
        const count = checked().length;
        submit.disabled = sample ? count!==2 : !count;
        submit.textContent = sample ? "Compare offline →" : count===1 ? "Add another project →" : "Review projects →";
        $("compare-state").textContent = sample ?
          count===2 ? "Two examples selected. Choose which fix comes first." : "Select both guided examples to compare them offline." :
          count===0 ? "Select guided projects you want to compare." :
          count===1 ? "One selected. Add a second here or on the next page." : count+" selected. Check the names before requesting a pick.";
      }
      for (const box of optionsToCompare.values()) box.addEventListener("change", selected);
      selected();
      submit.onclick = event => {
        if (!visibleClick(event) || expire(task) || submit.disabled) return;
        const names = checked();
        if (names.length<1 || names.length>3 || (sample && names.length!==2)) return;
        location.assign("../run/index.html#" + (sample ? "practice" : "compare=" + names.join(",")));
      };
    }
    const summary = names.length === 1 ? "One active opt-in" : names.length + " active opt-ins";
    $("status").textContent = names.length ? summary + " verified. Issue availability is unknown."
      : "No active opt-ins verified in this check.";
    $("coverage").textContent = sample
      ? "Fictional projects only. No network used."
      : (partial ? "Partial results. Some projects were outside this page or could not be checked. " : "") +
        reads + (reads === 1 ? " anonymous read." : " anonymous reads.") + " Results last up to two minutes.";
    timer = setTimeout(() => {
      if (active === task) clear("Results expired. Search again to see current opt-ins.");
    }, Math.max(0,120000-age(task)));
  }

  // GitHub search and repository reads use independent counters. A complete
  // policy needs eight repository reads. Never use the last few on a partial file.
  const coreCost = 8;
  let retryAt = 0;
  let short = false;
  function retryTime(response) {
    const now = Date.now();
    const valid = value => Number.isSafeInteger(value) && value > now && value <= now + 86400000;
    const raw = response.headers.get("retry-after");
    const reset = response.headers.get("x-ratelimit-reset");
    const exhausted = response.headers.get("x-ratelimit-remaining") === "0";
    let delay = 0;
    if (raw !== null) {
      if (/^\d{1,5}$/.test(raw)) delay = now + Number(raw)*1000;
      else if (/^[A-Za-z]{3}, \d\d [A-Za-z]{3} \d{4} \d\d:\d\d:\d\d GMT$/.test(raw)) {
        const date = Date.parse(raw);
        if (Number.isFinite(date) && new Date(date).toUTCString() === raw) delay = date;
      }
    }
    const cutoff = /^\d{10,11}$/.test(reset) && (exhausted || short) ? Number(reset)*1000 : 0;
    return Math.max(valid(cutoff) ? cutoff : 0, valid(delay) ? delay : 0);
  }
  function waitNotice(count = 0) {
    clear();
    $("results").hidden = false;
    $("results").setAttribute("data-wait","");
    $("kind").textContent = short ? "Too few GitHub reads left" : "GitHub has limited public reads";
    let time = "Try again later.";
    const now = Date.now();
    if (retryAt > now) {
      const date = new Date(retryAt);
      const day = date.toDateString() !== new Date(now).toDateString() ? " tomorrow" : "";
      const clock = date.toLocaleTimeString(undefined,{hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
      time = "Try again after " + clock + day + " (your local time).";
    }
    $("status").textContent = (short ? "A full policy check takes eight reads. " : "") +
      time + " You can still try the offline example.";
    $("coverage").textContent = (count ? count + (count === 1 ? " request sent. " : " requests sent. ") :
      "No new requests. ") + "OpenPool won’t retry automatically.";
  }

  async function start(event, sample) {
    if (!visibleClick(event)) return;
    if (!sample && Date.now() < retryAt) return waitNotice();
    if (!sample) { retryAt = 0; short = false; }
    clear();
    const task = active = {sample, reads:0, control:new AbortController(), start:performance.now(), wall:Date.now()};
    const {signal} = task.control;
    const timeout = "Search timed out. No previous results were kept.";
    const trigger = event.currentTarget;
    const finish = () => {
      const refocus = document.activeElement === $("cancel") && !document.hidden;
      busy(false);
      if (refocus) trigger.focus({preventScroll:true});
    };

    busy(true);
    $("cancel").focus({preventScroll:true});
    $("results").hidden = false;
    $("kind").textContent = sample ? "Fictional example" : "Public GitHub check";
    $("status").textContent = "Looking for the openpool topic…";
    timer = setTimeout(() => {
      if (active === task) { finish(); clear(timeout); }
    }, 30000);
    let exhausted = false;
    let lastCore = null;
    let firstOfProject = false;
    const request = async (url, options) => {
      signal.throwIfAborted();
      if (task !== active || document.hidden || age(task) >= 30000 || task.reads >= 25 || exhausted)
        throw new Error();
      task.reads++;
      const response = await (sample ? window.PoolTopicExample : fetch)(url, options);
      exhausted = response.status === 403 || response.status === 429 ||
        response.headers.has("retry-after") || response.headers.get("x-ratelimit-remaining") === "0";
      if (task !== active || signal.aborted) throw new Error();
      if (!sample) {
        const left = response.headers.get("x-ratelimit-remaining");
        if (!exhausted && response.status === 200 && /^\d{1,10}$/.test(left) && url.startsWith("https://api.github.com/repos/")) {
          lastCore = response;
          if (firstOfProject && Number(left) < coreCost - 1) {
            short = true;
            exhausted = true;
            retryAt = retryTime(response);
            throw new Error();
          }
        }
        if (exhausted) retryAt = retryTime(response);
      }
      firstOfProject = false;
      return response;
    };

    try {
      if (!globalThis.crypto?.subtle) {
        finish();
        clear("This browser needs Web Crypto. Use a supported secure browser to verify files.");
        return;
      }
      const page = await checks.search(signal,request);
      const rows = candidates(page);
      let partial = page.incomplete_results || page.total_count !== rows.length;
      const names = [];
      for (const [i, row] of rows.entries()) {
        if (task !== active) return;
        if (lastCore && Number(lastCore.headers.get("x-ratelimit-remaining")) < coreCost) {
          short = true;
          exhausted = true;
          retryAt = retryTime(lastCore);
          throw new Error();
        }
        firstOfProject = true;
        $("status").textContent = "Checking project " + (i+1) + " of " + rows.length + "…";
        try {
          const kind = await checks.project(row.slug,row.id,signal,request);
          if (["active","readme","issues-off"].includes(kind)) names.push({slug:row.slug,kind});
        } catch (error) {
          if (sample || exhausted || signal.aborted || error instanceof TypeError ||
              error.message === "limited") throw error;
          partial = true;
        }
      }
      if (task !== active) return;
      clearTimeout(timer);
      finish();
      if (age(task) >= 30000) return clear(timeout);
      show(task,names,partial);
    } catch (error) {
      if (task !== active) return;
      finish();
      if (exhausted || error.message === "limited") return waitNotice(task.reads);
      clear("Couldn’t verify this search. Check your connection or try again later.");
    }
  }

  $("cancel").onclick = () => {
    const back = active?.sample ? "example" : "search";
    clear("Search cancelled.");
    $(back).focus();
  };
  $("search").onclick = event => start(event,false);
  $("example").onclick = event => start(event,true);
  $("search").disabled = $("example").disabled = !checks;
  window.addEventListener("pagehide", () => clear());
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && active) clear("Results cleared when you left this tab.");
  });
  window.addEventListener("focus", () => { if (active) expire(active); });

  // Portable links resolve against the root README in the repository itself.
  const model = {repo:"this project", size:"standard", look:"solid",
    theme:"auto", check:false, destination:"./.github/openpool.json"};
  const art = ["light","dark"].map(tone => Invitation.artwork(model,tone));
  $("art").append(art[0].svg);
  $("pack").disabled = false;
  $("pack").onclick = async event => {
    if (!visibleClick(event)) return;
    const copy = Invitation.snippets(model).markdown;
    const instructions = [
      "Add the openpool topic in About on GitHub and save changes.",
      "Review existing files first. Put this folder beside the root README.",
      "Confirm .github/openpool.json is active on the default branch. Paste the following block into the root README.",
      "----- Begin README block -----",
      copy,
      "Read our OpenPool file above, then look for its labels under Issues. Check with us before starting work.",
      "[Browse the openpool topic on GitHub](https://github.com/topics/openpool)",
      "----- End README block -----",
      "The topic alone does not verify an opt-in. Remove the badge if you withdraw."
    ].join("\n\n");
    const bytes = await Promise.all(art.map(async image => new Uint8Array(await image.vector().arrayBuffer())));
    const zip = Invitation.pack([["light.svg",bytes[0]],["dark.svg",bytes[1]],
      ["snippets.txt",new TextEncoder().encode(instructions)]]);
    if (document.hidden) return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(zip);
    link.download = "openpool-invite.zip";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href),30000);
    $("download").textContent = "ZIP requested. Review snippets.txt before adding the files.";
  };
})();


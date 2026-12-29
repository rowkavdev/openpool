"use strict";

(() => {
  const api = "https://api.github.com/repos/";
  const git = "https://github.com/";
  const path = ".github/openpool.json";
  const defaults = ["good first issue", "help wanted"];
  const maxFile = 65536;
  const kib = 1024;
  const $ = id => document.getElementById(id);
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
  function decode(bytes) {
    const raw = new TextDecoder("utf-8", {fatal:true, ignoreBOM:true}).decode(bytes);
    let keys = 0;
    const data = JSON.parse(raw, (key, value) => {
      if (object(value)) keys += Object.keys(value).length;
      return value;
    });
    const syntax = raw.replace(/"(?:[^"\\]|\\.)*"/g, " ");
    requireThat(object(data) && !/\d[.eE]/.test(syntax) && (syntax.match(/:/g) || []).length === keys);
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

  function transport(slug, signal) {
    let remaining = 2048 * kib, requests = 8, quota = Infinity;
    const start = performance.now();
    return async (suffix, limit) => {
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
      return decode(bytes);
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

  async function inspect(slug, signal) {
    requireThat(globalThis.crypto?.subtle, "browser");
    const get = transport(slug,signal);
    const identify = async () => metadata(await get("",128*kib),slug);
    const meta = await identify();
    const head = async () => {
      const ref = await get("/git/ref/heads/" + meta.branch,8*kib);
      requireThat(ref.ref === "refs/heads/" + meta.branch && ref.object?.type === "commit");
      return sha(ref.object.sha);
    };
    const pin = await head();
    const [owner,repo] = slug.split("/");
    const result = await readFile(get,pin,owner === repo && meta.type === "User");
    requireThat(await head() === pin && JSON.stringify(await identify()) === JSON.stringify(meta),"changed");
    return {...result, branch:meta.branch, issues:meta.issues, pin};
  }

  const messages = {
    active:["Valid project opt-in", "The public file is active. This check does not register the project or verify claims, availability or permission."],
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
    $("result").hidden = false;
    if (document.activeElement === $("url") || document.activeElement === $("submit")) {
      $("verdict").focus();
    } else {
      $("status").className = "sr";
      $("status").textContent = slug+" · "+title;
    }
  }

  let task, expiry, checkedAt;
  function stop() {
    task?.abort();
    task = null;
    $("submit").textContent = "Check file";
    $("status").className = "";
    $("status").textContent = "";
  }
  function clear() {
    stop();
    checkedAt = null;
    clearTimeout(expiry);
    $("result").hidden = $("next").hidden = true;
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
  // Native Enter activates the submit button. Disallow script-only submissions.
  $("form").addEventListener("submit",event => event.preventDefault());
  $("submit").addEventListener("click",async event => {
    event.preventDefault();
    if (!event.isTrusted || document.hidden || (navigator.userActivation && !navigator.userActivation.isActive)) return;
    if (task) {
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
    if (document.hidden && task) clear();
    else expire();
  });
  prefill();
  $("submit").disabled = false;
})();

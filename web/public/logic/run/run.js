"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const checks = [
    "Check public repository", "Read default branch", "Pin commit", "List tracked documents",
    "Verify project rule", "Find an eligible issue", "Read README.md",
    "Confirm issue is unchanged", "Confirm commit is current", "Confirm repository identity"
  ];
  const failures = {
    invalid: "Enter a public repository as owner/name.",
    unavailable: "The project could not be verified. Check the address and your connection.",
    ineligible: "This project cannot be checked. It must be a public, active original repository with issues enabled.",
    missing: "The project needs a rule for README repairs before OpenPool can start.",
    config: "The project file does not specify this exact rule.",
    disabled: "The maintainer has turned off OpenPool.",
    label: "This project has not enabled the dedicated README rule.",
    issue: "No eligible issue was found among the first 30 labelled results. OpenPool skips pull requests and assigned, closed or locked issues.",
    readme: "OpenPool needs a plain UTF-8 README.md at the top of the project, up to 64 KiB.",
    tree: "The file list is incomplete or outside the limits for this rule.",
    changed: "The project or issue changed while it was being checked. Run the check again.",
    limited: "GitHub cannot serve the full check right now. Try again after the rate limit resets.",
    timeout: "The check took too long. Retry when your connection is stable.",
    cancelled: "You cancelled the check. No patch was prepared.",
    unsafe: "The files could not be matched safely. No patch was prepared.",
    stale: "The two-minute review period ended. Check the project again to get a fresh patch.",
    error: "The check did not finish. No patch was prepared."
  };
  let job;

  function slug(input) {
    if (typeof input !== "string" || !/^[\x20-\x7e]{1,175}$/.test(input)) return "";
    const s = input.trim().replace(/^https:\/\/github\.com\//i, "").replace(/\/$/, "").toLowerCase();
    if (!/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9_.-]{1,100}$/.test(s) ||
        s.split("/")[0].includes("--") || /\/\.{1,2}$|\.git$/.test(s) ||
        /(?:^|\/)(?:sk-|gh[pousr]_|github_pat_|xoxb-)/.test(s)) return "";
    return s;
  }

  function save(name, bytes, type) {
    const url = URL.createObjectURL(new Blob([bytes], {type}));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  function trail() {
    const log = job.log.report();
    $("read-label").textContent = log.sample ? "Simulated reads" : "GitHub reads";
    $("reads").value = log.events.length;
    $("read-count").textContent = String(log.events.length);
    $("download").disabled = log.status === "running";
    $("record-scope").hidden = !log.verified?.edits;
    if (log.verified?.edits) $("download").setAttribute("aria-describedby", "record-scope");
    else $("download").removeAttribute("aria-describedby");
    const lines = log.events.map(e => {
      const li = document.createElement("li");
      li.textContent = checks[e.count - 1] + " · " + e.at.slice(11,19) + " UTC";
      return li;
    });
    if (log.status !== "running") {
      const li = document.createElement("li");
      li.textContent = log.status === "stopped" ? "Stopped · " + log.code :
        log.status === "exported" ? "Patch download requested" :
        log.verified.edits ? "Prepared a local patch" : "Checked README.md · no edits";
      lines.push(li);
    }
    $("events").replaceChildren(...lines);
  }

  function stop(code) {
    if (!Object.hasOwn(failures, code)) code = "error";
    job.log.stop(code);
    job.controller.abort();
    clearReview(job);
    clearHandoff();
    $("progress").hidden = $("issue").hidden = true;
    $("help").hidden = false;
    $("join").hidden = !["label","missing","issue","config"].includes(code);
    // The repository name is public and has been confirmed by this visitor.
    if ($("join").hidden) $("join").removeAttribute("href");
    else $("join").href = "../join/index.html" + (job.sample ? "" : "#" + job.slug);
    $("result").textContent = code === "cancelled" ? "Check cancelled." :
      code === "issue" ? "Nothing in the queue." : "No change made.";
    $("summary").textContent = failures[code];
    trail();
  }

  function upToDate(task) {
    const since = Date.now() - task.start;
    return since >= 0 && since < 120000 && performance.now() - task.tick < 120000;
  }

  function line(n, content, adding, targets = []) {
    const row = document.createElement("div");
    row.className = "change " + (adding === null ? "kept" : adding ? "add" : "remove");
    const number = document.createElement("span"), mark = document.createElement("span");
    number.className = "line";
    number.textContent = n;
    mark.textContent = adding === null ? "" : adding ? "+" : "−";
    const text = document.createElement(adding === null ? "span" : adding ? "ins" : "del");
    let cursor = 0;
    for (const [start, length] of targets) {
      const path = document.createElement("mark");
      path.textContent = content.slice(start, start + length);
      text.append(content.slice(cursor, start), path);
      cursor = start + length;
    }
    text.append(content.slice(cursor));
    row.append(number, mark, text);
    return row;
  }

  function clearHandoff() {
    $("handoff").hidden = $("on-github").hidden = true;
    $("handoff").open = false;
    for (const id of ["checked-readme","on-github"]) $(id).removeAttribute("href");
    for (const id of ["pr-title","pr-body","copy-status"]) $(id).replaceChildren();
  }

  function showHandoff(info, change) {
    clearHandoff();
    if (job.sample || job.slug !== info.slug || !upToDate(job)) return;
    $("on-github").href = "https://github.com/" + info.slug + "/issues/" + info.issue;
    $("on-github").hidden = false;
    if (!change.edits.length || !job.bytes) return;
    try {
      const {editor, prTitle, prBody} = PoolSubmit.prepare(info.slug, info.head, info.issue, change.after);
      $("checked-readme").href = editor;
      $("pr-title").textContent = prTitle;
      $("pr-body").textContent = prBody;
      $("handoff").hidden = false;
    } catch {
      // The optional handoff can refuse a file without losing the verified patch.
    }
  }

  // PoolDiff has already verified the complete proposal. Walk its mismatches
  // in order, so repeated targets (including text inside code) stay distinct.
  function positions({before, after, edits}) {
    let a = 0, b = 0;
    const offsets = edits.map(({from, to}) => {
      const start = a;
      while (a < before.length && before[a] === after[b]) { a++; b++; }
      let prefix = 0;
      while (prefix < from.length && from[prefix] === to[prefix]) prefix++;
      const offset = a - prefix;
      if (offset < start || !before.startsWith(from, offset) || !after.startsWith(to, b-prefix))
        throw new Error("Unmatched README edit");
      a = offset + from.length;
      b += to.length - prefix;
      return offset;
    });
    if (before.slice(a) !== after.slice(b)) throw new Error("Unexpected README change");
    return offsets;
  }

  function subset({proposal, offsets, boxes}) {
    const {before, skipped} = proposal;
    let after = "", cursor = 0;
    const edits = [];
    proposal.edits.forEach((edit, i) => {
      if (!boxes[i].checked) return;
      after += before.slice(cursor, offsets[i]) + edit.to;
      cursor = offsets[i] + edit.from.length;
      edits.push(edit);
    });
    return {before, after:after + before.slice(cursor), edits, skipped};
  }

  function clearReview(task) {
    if (task) task.bytes = task.review = null;
    $("edits").replaceChildren();
    $("selection-note").textContent = $("n-edits").textContent = "";
    $("patch").disabled = true;
  }

  function makeReview(proposal, {slug, head, issue}) {
    const offsets = positions(proposal);
    const rows = new Map();
    const boxes = proposal.edits.map(({line:n, from, to}, index) => {
      if (!rows.has(n)) {
        const block = document.createElement("div"), preview = document.createElement("div");
        block.append(preview);
        rows.set(n, {block, preview, indices:[]});
      }
      const {block, preview, indices} = rows.get(n);
      indices.push(index);
      const label = document.createElement("label"), box = document.createElement("input");
      label.className = "fix";
      box.type = "checkbox";
      box.autocomplete = "off";
      box.checked = true;
      const repeated = indices.length > 1 || proposal.edits[index+1]?.line === n;
      const name = "Line "+n + (repeated ? " · Fix "+indices.length : "");
      const target = document.createElement("code");
      target.textContent = to;
      box.setAttribute("aria-label", name + ", include change from " + from + " to " + to);
      label.append(box, name, target);
      block.insertBefore(label, preview);
      return box;
    });
    $("edits").replaceChildren(...Array.from(rows.values(), row => row.block));
    return {proposal, offsets, boxes, rows, info:{slug, head, issue}};
  }

  function refreshReview() {
    const review = job.review;
    const change = subset(review);
    const count = change.edits.length;
    const before = change.before.split(/\r?\n/), after = change.after.split(/\r?\n/);
    for (const [n, {preview, indices}] of review.rows) {
      const old = before[n-1], next = after[n-1];
      const removed = [], added = [];
      const start = change.before.lastIndexOf("\n", review.offsets[indices[0]]-1) + 1;
      let shift = 0;
      for (const i of indices) {
        if (!review.boxes[i].checked) continue;
        const {from, to} = review.proposal.edits[i], column = review.offsets[i] - start;
        removed.push([column, from.length]);
        added.push([column + shift, to.length]);
        shift += to.length - from.length;
      }
      if (old === next) preview.replaceChildren(line(n, old, null));
      else preview.replaceChildren(line(n, old, false, removed), line(n, next, true, added));
    }
    $("n-edits").textContent = count + " of " + review.boxes.length + " selected";
    const proposed = review.boxes.length === 1 ? "One fix" : review.boxes.length + " fixes";
    $("result").textContent = proposed + (count === review.boxes.length ? " ready." : " proposed.");
    job.bytes = null;
    $("patch").disabled = true;
    $("selection-note").textContent = count ? "" : "Select at least one fix to save a patch.";
    if (count) {
      try {
        const bytes = PoolDiff.create(change);
        if (typeof bytes !== "string" || !bytes) throw new Error();
        job.bytes = bytes;
        $("patch").disabled = false;
      } catch {
        $("selection-note").textContent = "This selection could not be verified. Choose different fixes.";
      }
    }
    showHandoff(review.info, change);
  }

  $("edits").addEventListener("change", event => {
    if (!job?.review || !job.review.boxes.includes(event.target)) return;
    if (!job.sample && !upToDate(job)) return stop("stale");
    refreshReview();
  });

  function display(info, change) {
    const count = change.edits.length;
    $("summary").textContent = count ?
      "Choose which links to fix. Unchecked links stay unchanged." :
      "None of the links matched this rule. OpenPool only repairs links with a single clear destination.";
    $("project").textContent = info.slug + " #" + info.issue;
    $("head").textContent = "Checked commit " + info.head.slice(0, 12) + (job.sample ? " · example" : "");
    $("patch").hidden = !count;
    if (count) {
      job.review = makeReview(change, info);
      refreshReview();
    } else {
      $("result").textContent = "No safe fixes found.";
      $("n-edits").textContent = "0 edits";
      showHandoff(info, change);
    }
    $("patch").textContent = job.sample ? "Save example patch ↓" : "Save patch ↓";
    $("validity").textContent = (job.sample ?
      "This local example uses fictional files. The patch is only for that example." :
      "The patch matches the commit above. Recheck the issue and file before using it.") +
      (change.skipped ? " Skipped " + change.skipped + " uncertain links." : "");
    $("progress").hidden = true;
    $("issue").hidden = false;
    trail();
    $("result").focus();
  }

  function example(progress) {
    // Only the GitHub reads are simulated. Use the production repair and patch code.
    ["repository","head","commit","tree","config","issue","readme","verify","verify","verify"]
      .forEach((stage,i) => progress(stage,i+1));
    return {
      slug:"example/field-notes", issue:42, head:"12c0ffee".repeat(5), requests:10,
      readme:"# Field notes\n\n[Get started](docs/Guide.md)\n\n[Export a notebook](docs/export)\n",
      paths:["README.md","docs/guide.md","docs/export.md"]
    };
  }

  // The shortlist holds only validated counters and stable public identifiers.
  // Never use it as a reusable project grant or retain any of its README bytes.
  const listInfo = [
    {slug:"example/field-notes", issue:42, date:"2026-02-15", files:["guide","export"]},
    {slug:"example/aquarium", issue:7, date:"2026-01-23", files:["feed"]},
    {slug:"example/lantern", issue:18, date:"2026-07-05", files:["run","test","build"]}
  ];
  let batch = null;
  let importedNames = false, practice = false, accepted = null;
  const acceptedList = () => !importedNames || ($("accept-list").checked && accepted === $("projects").value);
  function invalidateChoice() {
    accepted = null;
    $("accept-list").checked = false;
  }
  const tried = new Set();
  let exclusions = new Set(), pending = 0;
  const excluded = id => tried.has(id) || exclusions.has(id);

  function historyReady(message,hold) {
    $("import-result").textContent = message;
    $("choose").disabled = hold;
    $("forget").disabled = !hold && exclusions.size === 0;
  }
  function clearImports() {
    clearList();
    ++pending;
    exclusions.clear();
    $("history").value = "";
    historyReady("No earlier records loaded.",false);
  }
  async function importChecks() {
    clearList();
    const snapshot = ++pending, files = [...$("history").files];
    if (!files.length) return clearImports();
    historyReady("Checking records in this tab…",true);
    try {
      if (files.length > 10 || files.some(f => !f.size || f.size > 32768)) throw new Error();
      const rows = [];
      for (const f of files) {
        const data = new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(await f.arrayBuffer());
        if (pending !== snapshot) return;
        // Check the original JSON first so parsing cannot erase duplicate keys.
        PoolAttempts.read(data);
        const value = JSON.parse(data);
        rows.push(...(Array.isArray(value) ? value : [value]));
        if (rows.length > 10) throw new Error();
      }
      // Apply the same count and consistency rules across separate files.
      const next = new Set(PoolAttempts.read(JSON.stringify(rows)).attempted);
      if (!next.size) throw new Error();
      exclusions = next;
      historyReady("Skipping "+next.size+(next.size===1?" earlier issue.":" earlier issues.")+
          " This list only affects Pick for me.",false);
    } catch {
      if (pending !== snapshot) return;
      exclusions.clear();
      historyReady("No files loaded. Choose up to ten activity records from real patch downloads, or clear imports to continue.",true);
    }
  }
  function demo(name, progress) {
    if (name === listInfo[0].slug) return {...example(progress), createdAt:listInfo[0].date+"T00:00:00Z", identity:name};
    const item = listInfo.find(row => row.slug === name);
    if (!item) throw new Error();
    const shared = example(progress);
    return {...shared, slug:name, issue:item.issue, identity:name, createdAt:item.date+"T00:00:00Z",
      head:String(item.issue).padStart(40,"a"),
      readme:"# Getting started\n\n"+item.files.map(file => "["+file+"](docs/"+file+")").join("\n\n")+"\n",
      paths:["README.md",...item.files.map(file => "docs/"+file+".md")]};
  }
  function finishedList(text, reason) {
    $("chosen").textContent = text;
    $("why-chosen").textContent = reason;
    $("cancel-list").hidden = true;
    $("review-pick").hidden = !batch?.selected;
    $("save-list").hidden = !batch?.reports.length;
    $("recheck").textContent = !batch?.selected ? "" : batch.sample ?
        "Example only. Review the selected changes offline." :
        "Review repeats up to 10 GitHub reads for the selected issue. A changed issue or branch stops the review.";
    $("entries").disabled = false;
    if (batch) batch.busy = false;
  }
  function clearList() {
    const previous = batch;
    batch = null;
    previous?.controller.abort();
    $("entries").disabled = false;
    $("lineup").hidden = true;
    $("projects").removeAttribute("aria-invalid");
    for (const id of ["choices","chosen","why-chosen","recheck","list-record","list-error"]) $(id).replaceChildren();
  }
  function mode(many) {
    if (job) return;
    clearList();
    $("multi").setAttribute("aria-pressed",String(many));
    $("single").setAttribute("aria-pressed",String(!many));
    $("start").hidden = $("sample").hidden = many;
    $("shortlist").hidden = !many;
    $("intro").querySelector(".lead").textContent = many && practice ? "Choose how to rank two fictional issues. No GitHub requests or model calls." : many ?
        "Pick a task from your trusted projects. OpenPool checks the rules and explains its choice." :
        "Give OpenPool a project. It will find a labelled issue and fix broken links to local documentation.";
  }
  function stopCurrentListRead(reason) {
    const inflight = batch.active;
    if (!inflight) return;
    batch.active = null;
    inflight.log.stop(reason);
    batch.reports.push(inflight.log.report());
    inflight.note.textContent = reason==="stale" ? "Check expired" : "Check cancelled";
  }
  function checkFreshList() {
    if (batch && !batch.sample && (batch.busy || batch.selected) && !upToDate(batch)) {
      stopCurrentListRead("stale");
      batch.controller.abort();
      batch.selected = null;
      finishedList("Check again.", "The list expired. Make a fresh selection.");
    }
  }
  function validList() {
    return !$("shortlist").hidden && !$("intro").hidden && !document.hidden && !job;
  }
  async function scan(sample) {
    if (!validList() || batch?.busy || (!sample && $("choose").disabled)) return;
    clearList();
    if (!sample && (practice || !acceptedList())) {
      $("list-error").textContent = "Review the project names and tick the confirmation box before continuing.";
      if (importedNames) $("accept-list").focus();
      return;
    }
    const trusted = sample ? (practice ? listInfo.slice(0,2) : listInfo).map(row => row.slug) :
        $("projects").value.trim().split(/\r?\n/).map(line=>slug(line));
    const order = $("order").value;
    if (trusted.length < 2 || trusted.length > 3 || trusted.includes("") ||
        new Set(trusted).size !== trusted.length) {
      $("list-error").textContent = "Enter two or three different projects as owner/repo, one per line.";
      $("projects").setAttribute("aria-invalid","true");
      $("projects").focus();
      return;
    }
    const now = {trusted,order,sample,start:Date.now(),tick:performance.now(),controller:new AbortController(),
      reports:[],candidates:[],identities:new Map(),selected:null,busy:true,reads:0};
    batch = now;
    const live = () => batch===now && now.busy && !now.controller.signal.aborted && validList() && upToDate(now);
    $("lineup").hidden = $("cancel-list").hidden = false;
    $("review-pick").hidden = $("save-list").hidden = true;
    $("entries").disabled = true;
    $("chosen").textContent = sample ? "Checking examples…" : "Checking your projects…";
    $("chosen").focus();
    if ($("chosen").getBoundingClientRect().top > innerHeight * .57)
      $("lineup").scrollIntoView({block:"start"});
    function tally() {
      $("list-record").textContent = (sample ? "Offline example · " : "") + now.reads +
        (sample ? " simulated reads" : " GitHub reads") + " · 0 commands · 0 writes · 0 model tokens";
    }
    tally();
    for (const name of trusted) {
      if (!live()) break;
      const log = PoolLog.begin({sample});
      const line = document.createElement("li");
      const title = document.createElement("strong"), note = document.createElement("span");
      title.textContent = name;
      note.textContent = "Checking…";
      line.append(title,note);
      $("choices").append(line);
      now.active = {note,log};
      let phase = "read";
      const progress = (stage,n) => {
        if (!live() || !log.add(stage,n)) throw new Error();
        now.reads++;
        note.textContent = checks[n-1];
        tally();
      };
      try {
        const info = sample ? demo(name,progress) :
           await PoolReader.read(name,{signal:now.controller.signal,progress,comparison:true});
        if (!live()) break;
        phase = "check";
        if (info.slug !== name || !info.identity || info.requests!==10) throw new Error();
        const change = PoolRepair.propose(info.readme,info.paths);
        const edits = change.edits.length;
        if (change.before !== info.readme || (edits && !PoolDiff.create(change))) throw new Error();
        const record = {slug:name,issue:info.issue,head:info.head,edits,skipped:change.skipped};
        if (!log.ready(record)) throw new Error();
        const id = name+"#"+info.issue;
        title.textContent = id;
        const lines = new Set(change.edits.map(edit=>edit.line)).size;
        note.textContent = !edits ? "No clear fix" : !sample && excluded(id) ? "Already exported" :
          edits+(edits===1?" link":" links")+" · "+lines+(lines===1?" line":" lines");
        now.candidates.push({...record,lines,createdAt:info.createdAt||null});
        now.identities.set(id,{identity:info.identity,line});
      } catch (err) {
        if (!live()) break;
        const code = phase==="read" && Object.hasOwn(failures,err?.code) ? err.code : "unsafe";
        log.stop(code);
        note.textContent = failures[code];
        if (["limited","timeout","unavailable"].includes(code)) {
          now.active = null;
          now.reports.push(log.report());
          finishedList("List incomplete.", "Stopped at the first connection or rate limit problem. No project was chosen.");
          return;
        }
      }
      now.active = null;
      now.reports.push(log.report());
    }
    if (!live()) {
      if (now===batch && now.busy) {
        stopCurrentListRead(upToDate(now) ? "cancelled" : "stale");
        now.controller.abort();
        finishedList("Check interrupted.", "Run a new check to pick a project.");
      }
      return;
    }
    try {
      const pick = PoolChoose.choose(now.candidates,{trusted,strategy:order,attempted:sample?[]:[...new Set([...tried,...exclusions])]});
      if (pick.selected) {
        const {identity,line} = now.identities.get(pick.selected);
        line.dataset.top = "";
        now.selected = {id:pick.selected,head:pick.head,identity};
      }
      finishedList(pick.selected || "No pick this time.",pick.reason);
    } catch {
      now.selected = null;
      finishedList("Couldn’t compare these projects.","Check the list and try again.");
    }
  }
  function cancelList() {
    if (!batch?.busy) return;
    stopCurrentListRead("cancelled");
    batch.controller.abort();
    batch.selected = null;
    finishedList("Check cancelled.","No project was chosen.");
  }
  function applyPick() {
    checkFreshList();
    if (!validList() || !batch?.selected || batch.busy || batch.order!==$("order").value) return;
    const {selected,sample,trusted} = batch;
    if (!sample && JSON.stringify(trusted)!==JSON.stringify($("projects").value.trim().split(/\r?\n/).map(v=>slug(v)))) {
      clearList();
      return;
    }
    const source = selected.id.split("#")[0];
    if (!trusted.includes(source) || (!sample && (excluded(selected.id) || !acceptedList()))) return;
    clearList();
    mode(false);
    $("repo").value = sample ? "" : source;
    checkInput();
    start(sample, selected);
  }
  function wireList() {
    $("history").onchange = importChecks;
    $("forget").onclick = clearImports;
    clearImports();
    $("single").onclick = () => mode(false);
    $("multi").onclick = () => mode(true);
    $("projects").oninput = () => { invalidateChoice(); clearList(); };
    $("order").oninput = clearList;
    $("accept-list").onchange = event => {
      clearList();
      accepted = event.isTrusted && importedNames && $("accept-list").checked ? $("projects").value : null;
    };
    $("order").onchange = clearList;
    $("choose").onclick = ev => { if (ev.isTrusted) scan(false); };
    $("short-example").onclick = () => scan(true);
    $("review-pick").onclick = ev => { if (ev.isTrusted) applyPick(); };
    $("cancel-list").onclick = cancelList;
    $("save-list").onclick = ev => {
      if (!ev.isTrusted || !validList() || !batch || batch.busy || !batch.reports.length) return;
      checkFreshList();
      if (batch.reads !== batch.reports.reduce((n,entry) => n+entry.events.length,0)) return;
      const data = {version:1, sample:batch.sample, strategy:batch.order, requests:batch.reads,
        selected:batch.selected?.id||null, checks:batch.reports};
      save("openpool-checks.json",JSON.stringify(data,null,2)+"\n","application/json");
    };
  }

  function abandon() {
    const prev = job;
    job = null;
    if (prev) {
      prev.controller.abort();
    }
    clearReview(prev);
    $("review").hidden = true;
    $("intro").hidden = false;
    clearHandoff();
    for (const key of ["events","saved","notice","summary","head","project"]) $(key).replaceChildren();
  }

  async function start(sample, expected = null) {
    if (job || document.hidden) return;
    const name = sample ? (expected?.id.split("#")[0] || "example/field-notes") : slug($("repo").value);
    if (!name) {
      $("invalid").textContent = failures.invalid;
      $("repo").setAttribute("aria-invalid","true");
      $("repo").focus();
      return;
    }
    const current = {
      sample, slug:name, start:Date.now(), tick:performance.now(),
      controller:new AbortController(), log:PoolLog.begin({sample}), bytes:null
    };
    job = current;
    $("intro").hidden = $("help").hidden = $("issue").hidden = true;
    $("review").hidden = $("progress").hidden = false;
    $("kind").textContent = sample ? "Offline example" : "Public project";
    $("kind").classList.toggle("sample",sample);
    $("result").textContent = "Checking project";
    $("result").focus();
    $("trace").open = false;
    trail();
    function progress(stage, count) {
      if (job !== current || current.controller.signal.aborted) throw new Error();
      if (!current.log.add(stage,count)) throw new Error();
      $("summary").textContent = checks[count-1] + " · " + count + " of 10";
      trail();
    }
    let phase = "read";
    try {
      const info = sample ? demo(name,progress) :
        await PoolReader.read(name, {signal:current.controller.signal, progress, comparison:!!expected});
      if (job !== current || current.controller.signal.aborted) return;
      if (!upToDate(current) || document.hidden) return stop("stale");
      if (info.slug !== name || info.requests !== 10) return stop("changed");
      if (expected && (expected.id !== info.slug+"#"+info.issue || expected.head !== info.head ||
          expected.identity !== info.identity)) return stop("changed");
      phase = "check";
      const change = PoolRepair.propose(info.readme, info.paths);
      if (change.before !== info.readme) return stop("unsafe");
      const bytes = change.edits.length ? PoolDiff.create(change) : null;
      if (bytes !== null && (typeof bytes !== "string" || !bytes.length)) return stop("unsafe");
      const verified = {slug:info.slug, head:info.head, issue:info.issue,
                        edits:change.edits.length, skipped:change.skipped};
      if (!current.log.ready(verified)) return stop("unsafe");
      display(info, change);
    } catch (e) {
      if (job !== current || current.controller.signal.aborted) return;
      stop(phase === "read" ? e?.code : "unsafe");
    }
  }

  function checkInput() {
    $("repo").removeAttribute("aria-invalid");
    $("invalid").textContent = "";
    $("run").disabled = !$("repo").value.trim();
  }

  function locationChanged() {
    abandon();
    const fragment = location.hash.slice(1);
    const isList = fragment.startsWith("compare=");
    const supplied = isList && fragment.length<=440 ? fragment.slice(8).split(",") : [];
    const valid = supplied.length>=1 && supplied.length<=3 &&
      supplied.every(s=>s && slug(s)===s) && new Set(supplied).size===supplied.length;
    practice = fragment==="practice";
    importedNames = isList;
    invalidateChoice();
    $("projects").readOnly = practice;
    $("projects").value = practice ? listInfo.slice(0,2).map(v=>v.slug).join("\n") :
      valid ? supplied.join("\n") : "";
    $("project-label").textContent = practice ? "Fictional projects" : isList ? "Check the proposed projects" : "Projects you trust";
    $("confirm-list").hidden = !importedNames;
    $("previous").hidden = $("choose").hidden = $("compare-cost").hidden = practice;
    $("short-example").textContent = practice ? "Pick an example →" : "Try three examples offline →";
    $("short-example").classList.toggle("ghost",!practice);
    $("count-note").textContent = practice ? "This example stays offline. Change the order to see which fix wins." :
      isList ? "Keep two or three names you trust, one per line. Each project is checked afresh." :
      "Enter two or three public GitHub projects, one per line. Only these projects are checked.";
    mode(fragment==="shortlist" || isList || practice);
    if (isList && !valid) $("list-error").textContent = "This comparison link is incomplete. Enter the projects yourself.";
    $("repo").value = slug(fragment);
    checkInput();
    // A URL may open a fictional demo or fill the field. It cannot start a public lookup.
    if (fragment === "example") start(true);
    if (fragment === "shortlist") scan(true);
  }

  function leave() {
    abandon();
    $("repo").focus();
  }
  function expire() {
    checkFreshList();
    if (!job || job.sample || upToDate(job)) return;
    if (job.review) return stop("stale");
    if (!$("on-github").hidden) {
      // A requested download remains part of the activity record.
      clearHandoff();
      $("validity").textContent = "Review expired. Check the project again before continuing.";
    }
  }

  function currentReview(event) {
    expire();
    if (event.isTrusted && !document.hidden && job && !job.sample &&
        !job.controller.signal.aborted && !$("on-github").hidden) return true;
    event.preventDefault();
    return false;
  }
  for (const id of ["checked-readme","on-github"]) {
    for (const type of ["click","auxclick","contextmenu"]) $(id).addEventListener(type, currentReview);
  }
  for (const key of ["title","body"]) {
    $("copy-"+key).onclick = async event => {
      if (!currentReview(event) || $("handoff").hidden || !$("handoff").open) return;
      const task = job, bytes = job.bytes, field = $("pr-"+key);
      let message = key === "title" ? "Title copied." : "Description copied.";
      try {
        await navigator.clipboard.writeText(field.textContent);
      } catch {
        if (job !== task || job.bytes !== bytes || !upToDate(task) || !$("handoff").open) return;
        if (document.activeElement === $("copy-"+key)) getSelection()?.selectAllChildren(field);
        message = "Copy unavailable. Select the text above and copy it manually.";
      }
      if (job === task && job.bytes === bytes && upToDate(task) && !$("handoff").hidden) $("copy-status").textContent = message;
    };
  }

  if (!window.PoolReader || !window.PoolRepair || !window.PoolDiff || !window.PoolLog || !window.PoolChoose) {
    $("invalid").textContent = "Some files are missing. Extract the full folder and try again.";
    $("sample").disabled = true;
    return;
  }
  wireList();
  $("repo").oninput = checkInput;
  $("start").onsubmit = event => {
    event.preventDefault();
    if (event.isTrusted && !$("start").hidden) start(false);
  };
  $("sample").onclick = () => start(true);
  $("cancel").onclick = () => { if (job?.log.report().status === "running") stop("cancelled"); };
  $("back").onclick = $("again").onclick = leave;
  $("patch").onclick = event => {
    if (!event.isTrusted || document.hidden || !job?.bytes || !job.review || $("patch").disabled) return;
    if (!job.sample && !upToDate(job)) return stop("stale");
    // Never download a previous selection if a checkbox changed without an event.
    const choice = subset(job.review);
    try {
      if (!choice.edits.length || PoolDiff.create(choice) !== job.bytes) return refreshReview();
    } catch {
      return stop("unsafe");
    }
    if (!job.log.exported()) return;
    const total = job.review.boxes.length;
    for (const box of job.review.boxes) box.disabled = true;
    job.review = null;
    $("summary").textContent = choice.edits.length === total ?
      "Your patch includes all selected fixes." :
      "Your patch includes " + choice.edits.length + " of " + total + " proposed fixes.";
    if (!job.sample) {
      const record = job.log.report().verified;
      tried.add(record.slug+"#"+record.issue);
    }
    const focusActivity = job.sample && $("patch").matches(":focus-visible");
    save(job.sample ? "openpool-example.patch" : "openpool-readme.patch", job.bytes, "text/plain;charset=utf-8");
    job.bytes = null;
    $("patch").disabled = true;
    $("notice").textContent = "Download requested. No commit or pull request was made.";
    trail();
    if (focusActivity) $("activity-title").focus();
  };
  $("download").onclick = event => {
    if (!event.isTrusted || document.hidden || !job) return;
    expire();
    const data = job.log.report();
    if (data.status === "running") return;
    save(job.sample ? "openpool-example.json" : "openpool-activity.json",
         JSON.stringify(data,null,2) + "\n","application/json");
    $("saved").textContent = "Activity download requested.";
  };
  window.addEventListener("hashchange", locationChanged);
  window.addEventListener("pagehide", () => {
    invalidateChoice();
    cancelList();
    if (job?.log.report().status === "running") stop("cancelled");
  });
  window.addEventListener("pageshow", expire);
  document.addEventListener("visibilitychange", () => { if (document.hidden) cancelList(); expire(); });
  setInterval(expire, 1000);
  locationChanged();
})();

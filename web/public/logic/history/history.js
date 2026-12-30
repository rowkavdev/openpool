(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const data = window.PoolHistoryData;
  if (!data) {
    $("privacy").textContent = "History couldn’t load. Check that both History scripts are present.";
    return;
  }
  const filters = [...document.querySelectorAll("[data-filter]")];
  const number = n => n===null ? "Unknown" : n.toLocaleString("en-US");
  const count = (n,label) => number(n)+" "+label+(n===1 ? "" : "s");
  const date = new Intl.DateTimeFormat("en-GB",{day:"numeric",month:"short",year:"numeric",timeZone:"UTC"});
  const day = at => date.format(new Date(at));
  const issue = row => row.issue ? "#"+row.issue : "Issue unknown";
  let rows=[], records=[], rejected=[], totalFiles=0, revision=0, demo=false, filter="all";
  let attempted = new Set();

  function node(tag,text,cls) {
    const el = document.createElement(tag);
    if (text!==undefined) el.textContent=text;
    if (cls) el.className=cls;
    return el;
  }

  function entry(row) {
    const turn = row.type==="turn";
    const line = node("li"), header = node("div",undefined,"spread");
    const label = node("strong");
    const origin = turn ? "Origin unknown" : row.sample ? "Example" : "Real mode";
    const flag = node("span",origin,"flag"+(turn ? " unknown" : row.sample ? " sample" : ""));
    const action = turn ? (row.source==="codex-app" ? "Codex app" : "Codex CLI") :
      row.status==="exported" ? "Patch requested" : row.status==="stopped" ? "Stopped · "+row.code :
      row.type==="check" ? (row.selected ? "Shortlist pick" : "Shortlist check") :
      row.edits ? "Patch proposed" : "No edits proposed";
    label.append(flag,issue(row)+" · "+action);
    const time = node("time",day(row.at)+" · "+row.at.slice(11,19)+" UTC");
    time.dateTime=row.at;
    header.append(label,time);
    line.append(header);
    if (turn) {
      line.append(node("p",number(row.input)+" in + "+number(row.output)+" out = "+number(row.tokens)+" tokens","facts"),
        node("p","Cached "+number(row.cached)+" · Cache writes "+number(row.writes)+" · Reasoning "+number(row.reasoning)));
    } else {
      if (row.code) line.append(node("p",data.reasons[row.code],"facts"));
      line.append(node("p",count(row.reads,row.sample ? "simulated read" : "read attempt")+
        (row.edits===null ? "" : " · "+count(row.edits,"proposed edit")+" · "+row.skipped+" skipped")+
        " · 0 model tokens"));
      if (row.head) line.append(node("p","Commit "+row.head.slice(0,12)));
      if (row.strategy) line.append(node("p","Preference · "+data.strategies[row.strategy]));
      if (row.strategy===null) line.append(node("p","Saved copies differ on the preference or selection."));
    }
    return line;
  }

  function project(slug,items,expand) {
    const details = node("details");
    const summary = node("summary",undefined,"group");
    const left = node("span"), right = node("span",undefined,"usage");
    const stats = data.summarize(items);
    const tried = [...new Set(items.filter(r=>r.tried).map(issue))];
    const stops = items.filter(r=>r.status==="stopped").length;
    const examples = items.filter(r=>r.sample).length;
    const facts = [];
    if (items.length>stats.turns) facts.push(count(items.length-stats.turns,"check"));
    if (stats.turns) facts.push(count(stats.turns,"receipt"));
    if (examples) facts.push(count(examples,"example"));
    if (stops) facts.push(count(stops,"stop"));
    left.append(node("strong",slug || "Project unknown"),node("small",facts.join(" · ")));
    if (tried.length) left.append(node("small","Tried "+tried.join(", "),"attempt"));
    right.append(node("span",stats.tokens===null ? "No receipts shown" : number(stats.tokens)+" tokens"),
      node("small",day(items[0].at)));
    summary.append(left,right);
    details.append(summary);
    // A large import only needs the expanded projects' individual rows.
    function render() {
      if (!details.open || details.children.length>1) return;
      const list = node("ol");
      for (const item of items) list.append(entry(item));
      details.append(list);
    }
    details.addEventListener("toggle",render);
    details.open=expand;
    if (expand) render();
    return details;
  }

  function refresh() {
    const query = $("search").value.trim().toLowerCase().replaceAll(" ","");
    const shown = records.filter(r=>{
      // A receipt can describe a tried issue, but cannot establish tried status.
      const keep = filter==="all" || (filter==="tried" && !r.sample && r.slug && attempted.has(data.id(r))) ||
        (filter==="turn" && r.type==="turn") || (filter==="sample" && r.sample);
      if (!keep || !query) return !!keep;
      if (!r.slug) return false;
      if (query.startsWith("#")) return query===issue(r);
      return query.includes("#") ? data.id(r)===query : data.id(r).includes(query);
    });
    const groups = data.summarize(shown).projects;
    $("matches").textContent=shown.length ? "Showing "+shown.length+" of "+records.length+
      (records.length===1 ? " entry" : " entries")+(filter==="tried" ? " · Includes related receipts" : " · Newest first") :
      query ? "No matches. Check the project, issue number or filter." :
      filter==="tried" ? "No real-mode patch requests in these files." :
      filter==="turn" ? "No turn receipts. Add openpool-turns.json from My Codex limits." : "No example checks.";
    const list = document.createDocumentFragment();
    for (const [slug,items] of groups) list.append(project(slug,items,groups.size===1));
    $("projects").replaceChildren(list);
    for (const button of filters) button.setAttribute("aria-pressed",String(button.dataset.filter===filter));
  }

  function draw() {
    const merged = data.combine(rows);
    records=merged.records;
    const stats = data.summarize(records);
    attempted=stats.tried;
    const warnings = [];
    if (rejected.length) warnings.push("Skipped file positions "+rejected.join(", ")+
      ". Use original JSON downloads up to 256 KiB each and 1,000 entries in total.");
    if (merged.conflicts) warnings.push(count(merged.conflicts,"conflict")+
      ". Affected entries were excluded. Clear and choose trusted copies to resolve.");
    $("errors").textContent=warnings.join(" ");
    const changes = [demo ? "Example files" : count(totalFiles,"file")+" selected"];
    if (merged.duplicates) changes.push(count(merged.duplicates,"duplicate")+" ignored");
    if (merged.superseded) changes.push(count(merged.superseded,"ready snapshot")+" replaced");
    $("status").textContent=changes.join(" · ");
    $("notice").textContent=demo ?
      "These fictional files show how real-mode requests, examples and receipts are counted separately." :
      "Only real-mode patch requests count as tried. Turn receipts don’t say whether they’re examples.";
    $("results").hidden=!records.length;
    $("tried").textContent=number(stats.tried.size);
    $("turns").textContent=number(stats.turns);
    $("tokens").textContent=number(stats.tokens);
    $("math").textContent=(stats.turns ?
      number(stats.input)+" input + "+number(stats.output)+" output tokens across accepted receipts." :
      "No turn receipts. Add openpool-turns.json to include recorded Codex usage.");
    $("search").value="";
    $("help").open=false;
    filter="all";
    refresh();
    $("add").disabled=false;
    $("title").focus();
  }

  function clear(focus=true) {
    ++revision;
    rows=[]; records=[]; rejected=[]; attempted.clear(); totalFiles=0; demo=false;
    $("files").value=$("search").value="";
    $("session").hidden=$("results").hidden=true;
    $("start").hidden=$("guide").hidden=false;
    $("help").open=false;
    for (const key of ["projects","tried","turns","tokens","math","matches","notice","status","errors"]) {
      $(key).replaceChildren();
    }
    if (focus) {
      $("choose").focus({preventScroll:true});
      window.scrollTo(0,0);
    }
  }
  function begin() {
    $("start").hidden=$("guide").hidden=$("results").hidden=true;
    $("session").hidden=false;
    $("whose").textContent=demo ? "Example" : "Your";
    $("add").textContent=demo ? "Open my files" : "Add files";
    $("errors").replaceChildren();
    $("notice").replaceChildren();
  }

  async function load(files) {
    if (!files.length) return;
    if (demo) clear(false);
    begin();
    if (totalFiles+files.length>50) {
      draw();
      $("errors").textContent="Choose up to 50 files per session. Clear to begin again.";
      return;
    }
    const current=++revision;
    $("add").disabled=true;
    $("status").textContent="Reading files in this tab…";
    const decoder = new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
    for (const file of files) {
      const position = ++totalFiles;
      try {
        if (!file.size || file.size>data.maxBytes) throw new Error();
        const bytes = await file.arrayBuffer();
        if (current!==revision) return;
        const batch = data.decode(decoder.decode(bytes));
        if (rows.length+batch.length>1000) throw new Error();
        rows.push(...batch);
      } catch {
        if (current!==revision) return;
        rejected.push(position);
      }
    }
    draw();
  }

  for (const button of filters) button.addEventListener("click",()=>{
    filter=button.dataset.filter;
    refresh();
  });
  $("search").addEventListener("input",refresh);
  $("clear").addEventListener("click",()=>clear());
  for (const button of [$("choose"),$("add")]) button.addEventListener("click",()=>$("files").click());
  $("files").addEventListener("change",()=>{
    const files=[...$("files").files];
    $("files").value="";
    load(files);
  });
  $("example").addEventListener("click",()=>{
    clear(false);
    demo=true;
    begin();
    rows=data.example();
    draw();
  });
  window.addEventListener("pagehide",()=>clear(false));
  window.addEventListener("pageshow",()=>{ $("files").value=$("search").value=""; });
  for (const type of ["dragover","drop"]) window.addEventListener(type,e=>e.preventDefault());
  $("choose").hidden=$("example").hidden=false;
})();

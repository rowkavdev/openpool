(() => {
  "use strict";
  const root = document.getElementById("choice");
  if (!root) return;
  const $ = id => root.querySelector("#choice-"+id);
  const sizes = ["small","medium","large"];
  const rules = {
    small:"Pick the smallest size (small, medium, large).",
    large:"Pick the biggest size (large, medium, small).",
    need:"Pick the highest need score.",
    impact:"Pick the highest impact score."
  };
  const sample = [
    ["example/core#3","medium",2,2], ["example/core#4","medium",5,3],
    ["example/core#5","small",1,1], ["example/core#6","medium",3,5],
    ["example/tools#2","large",4,4]
  ];
  let rows = [], demo = false, running = false, revision = 0, ticket, preview, timer;

  function reset() {
    revision++;
    ticket = preview = null;
    clearInterval(timer);
    $("exchange").hidden = $("confirm").hidden = $("again").hidden = true;
    $("make").hidden = false;
    $("request").value = $("reply").value = "";
    for (const id of ["time","copied","notice","suggestion","done","hint"]) $(id).textContent = "";
    document.dispatchEvent(new Event("pool-choice-clear"));
  }

  function pause(reason) {
    running = false;
    $("fields").disabled = true;
    $("state").textContent = typeof reason === "string" && reason ? reason : "Check your Codex window again.";
    reset();
  }

  function ready() {
    if (!running || document.hidden) return false;
    const before = revision;
    try {
      if (window.PoolWindowReady() === true) return running && before === revision;
    } catch { /* Missing or unreadable window. */ }
    if (running) pause();
    return false;
  }

  function parse(text) {
    if (text.length > 4096) return null;
    const ids = new Set(), projects = new Set();
    for (const line of text.split(/\r?\n/)) {
      const url = line.replace(/^[ \t]+|[ \t]+$/g,"");
      if (!url) continue;
      if (!/^[ -~]+$/.test(url)) return null;
      const raw = url.toLowerCase();
      const m = /^https:\/\/github\.com\/([a-z0-9-]{1,39})\/([a-z0-9_.-]{1,100})\/issues\/([1-9][0-9]{0,9})\/?$/.exec(raw) ||
        /^([a-z0-9-]{1,39})\/([a-z0-9_.-]{1,100})#([1-9][0-9]{0,9})$/.exec(raw);
      if (!m || /^-|-$|--/.test(m[1]) || /^\.{1,2}$|\.git$/.test(m[2]) ||
          m.slice(1,3).some(part => /^(?:sk-|gh[pousr]_|github_pat_|xoxb-)/.test(part))) return null;
      const project = m[1]+"/"+m[2], id = project+"#"+m[3];
      if (ids.has(id) || projects.add(project).size > 5 || ids.add(id).size > 10) return null;
    }
    return ids.size ? [...ids] : null;
  }

  function dropdown(name,options,value) {
    const select = document.createElement("select");
    select.autocomplete = "off";
    select.setAttribute("aria-label",name);
    for (const [text,key] of options) select.add(new Option(text,key));
    select.value = value;
    return select;
  }

  function board(items) {
    $("list").replaceChildren();
    rows = items.map(([id,effort="medium",need="",impact=""],index) => {
      const li = document.createElement("li"), label = document.createElement("label");
      const box = document.createElement("input"), alias = "ABCDEFGHIJ"[index];
      box.type = "checkbox";
      box.autocomplete = "off";
      label.append(box,alias+" · "+id);
      const size = dropdown("Size for "+id,sizes.map(s=>[s[0].toUpperCase()+s.slice(1),s]),effort);
      const score = (name,n) => dropdown(name+" for "+id,[["Rate",""],...[1,2,3,4,5].map(i=>[i+"/5",i])],n);
      const fields = {id,alias,box,size,need:score("Need",need),impact:score("Impact",impact)};
      li.append(label,size,fields.need,fields.impact);
      $("list").append(li);
      return fields;
    });
    $("count").textContent = (demo ? "Fictional sample · " : "")+rows.length+(rows.length===1?" issue":" issues");
    $("trust").textContent = demo ?
      "Tick the examples you want to compare. In a real list, check the link, project trust and open status first." :
      "Tick only issues you’ve checked are public, open and unassigned in projects you trust. This doesn’t claim work or grant permission.";
    $("edit").hidden = demo;
    $("entry").hidden = !!rows.length;
    $("board").hidden = !rows.length;
    $("error").textContent = "";
    refresh();
  }

  function view() {
    const goal = $("goal").value, mode = $("mode").value;
    if (!Object.hasOwn(rules,goal) || !["manual","chat"].includes(mode)) return null;
    const all = rows.map(r=>[r.id,r.box.checked,r.size.value,r.need.value,r.impact.value]);
    const selected = rows.filter(r=>r.box.checked);
    const score = r => goal==="small" ? -sizes.indexOf(r.size.value) :
      goal==="large" ? sizes.indexOf(r.size.value) : Number(r[goal].value);
    if (!selected.length || selected.some(r=>!sizes.includes(r.size.value) ||
        (r[goal] && !/^[1-5]$/.test(r[goal].value)))) return null;
    const best = Math.max(...selected.map(score));
    return {goal,mode,selected,winners:selected.filter(r=>score(r)===best),
      snapshot:JSON.stringify([goal,mode,all])};
  }

  function refresh() {
    reset();
    $("pick").replaceChildren();
    const goal = $("goal").value, chat = $("mode").value === "chat";
    const rated = goal==="impact" || goal==="need";
    for (const row of rows) {
      row.need.hidden = goal!=="need";
      row.impact.hidden = goal!=="impact";
    }
    $("scale").textContent = (demo ? "Sample sizes and scores are editable." : "Size starts at Medium. Adjust it for each issue.")+
      (rated ? " Rate "+goal+" from 1 (low) to 5 (high)." : "");
    $("chat").hidden = !chat;
    $("manual").hidden = chat;
    $("share").textContent = "Share letters, "+(rated?goal+" scores":"sizes")+" and a one-use reference. No links or account details.";
    $("make").disabled = true;
    if (!running || !rows.length) return;
    const state = view();
    if (!state) {
      $("hint").textContent = rows.some(r=>r.box.checked) ? "Rate each checked issue first." : "Check an issue to include it.";
      return;
    }
    if (!ready()) return;
    $("make").disabled = false;
    if (chat) return;
    for (const row of state.selected) $("pick").add(new Option(row.alias+" · "+row.id,row.alias));
    $("pick").value = state.winners[0].alias;
    manual(state);
  }

  function suggest(row,state) {
    preview = {row,snapshot:state.snapshot};
    const ranked = {small:"Smallest change",large:"Biggest change",need:"Highest need",impact:"Highest impact"};
    let why = "Your override";
    if (state.winners.includes(row)) {
      why = ranked[state.goal];
      if (state.goal === "need" || state.goal === "impact") why += " (" + row[state.goal].value + "/5)";
      if (state.winners.length > 1) why += " · " + state.winners.length + " tied";
      else if (state.selected.length === 1) why = "Only checked issue";
    }
    $("suggestion").textContent = row.id + " · " + row.size.value + " · " + why;
    $("confirm").hidden = false;
  }

  function manual(state) {
    const row = state?.selected.find(r=>r.alias===$("pick").value);
    if (state?.mode==="manual" && row && ready()) suggest(row,state);
  }

  function valid() {
    if (!ticket || !ready()) return false;
    const wall = Date.now()-ticket.wall, elapsed = performance.now()-ticket.start;
    const left = 120000-Math.max(wall,elapsed);
    if (wall<0 || elapsed<0 || !(left>0) || view()?.snapshot!==ticket.snapshot) {
      reset();
      $("notice").textContent = "Request expired or changed. Create a fresh one.";
      return false;
    }
    $("time").textContent = Math.ceil(left/1000)+" seconds left to check and accept.";
    return true;
  }

  $("make").onclick = () => {
    if (!ready()) return;
    const state = view();
    if (state?.mode!=="chat" || ticket) return;
    const {goal,selected,snapshot} = state;
    let offer;
    try {
      offer = Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join("");
    } catch {
      $("notice").textContent = "Cannot create a fresh reference. Choose manually.";
      return;
    }
    const instruction = rules[goal]+" Any tied option is fine. For discussion only. No tools, claims or work. "+
      "Return only JSON with exactly v, offer and id. Copy v and offer unchanged. Set id to one listed letter.";
    const options = selected.map(r=>goal==="need" || goal==="impact" ?
      {id:r.alias,[goal]:Number(r[goal].value)} : {id:r.alias,size:r.size.value});
    const request = JSON.stringify({v:1,offer,instruction,options});
    ticket = {offer,snapshot,request,wall:Date.now(),start:performance.now()};
    $("notice").textContent = "";
    $("request").value = request;
    $("make").hidden = true;
    $("exchange").hidden = false;
    $("copy").disabled = false;
    $("copy").focus();
    timer = setInterval(valid,1000);
    valid();
  };

  $("copy").onclick = async () => {
    if (!valid() || ticket.used) return;
    const pending = ticket;
    $("copy").disabled = true;
    try {
      await navigator.clipboard.writeText(pending.request);
      if (pending===ticket && valid() && !pending.used) $("copied").textContent = "Copied";
    } catch {
      if (pending===ticket && valid() && !pending.used) {
        $("request").select();
        $("copied").textContent = "Copy the selected text manually.";
      }
    } finally {
      if (pending===ticket) $("copy").disabled = false;
    }
  };

  function answer(text) {
    if (text.length>512 || /[\\\u0080-\uffff]/.test(text)) return;
    try {
      const data = JSON.parse(text);
      const compact = text.replace(/"[^"]*"|[ \r\n\t]+/g,s=>s[0]==='"'?s:"");
      if (JSON.stringify(data)===compact && data.v===1 && data.offer===ticket.offer &&
          Object.keys(data).length===3 && typeof data.id==="string" && /^[A-J]$/.test(data.id)) return data.id;
    } catch { /* Never echo the reply. */ }
  }

  $("check").onclick = () => {
    if (!valid() || ticket.used) return;
    ticket.used = true;
    const state = view(), id = answer($("reply").value);
    const row = state.winners.find(r=>r.alias===id);
    if (!row) {
      reset();
      $("notice").textContent = "Reply didn’t match this request and preference. Create a fresh request.";
      $("make").focus();
      return;
    }
    $("reply").value = $("request").value = "";
    $("exchange").hidden = true;
    suggest(row,state);
    $("accept").focus();
  };

  $("accept").onclick = event => {
    if (!event.isTrusted || !preview || !ready()) return;
    const state = view(), {row,snapshot} = preview;
    if (state?.snapshot!==snapshot || (state.mode==="manual" && row.alias!==$("pick").value)) return refresh();
    if (state.mode==="chat" && (!valid() || !ticket.used)) return;
    const detail = {id:row.id,effort:row.size.value};
    clearInterval(timer);
    preview = ticket = null;
    $("confirm").hidden = $("chat").hidden = true;
    $("time").textContent = "";
    $("done").textContent = "Selected "+detail.id+".";
    $("again").hidden = false;
    document.dispatchEvent(new CustomEvent("pool-choice",{detail}));
  };

  $("load").onclick = () => {
    const ids = parse($("links").value);
    if (!ids) {
      $("error").textContent = "Use 1–10 distinct GitHub issue links or owner/repo#123 across at most 5 projects.";
      return;
    }
    board(ids.map(id=>[id]));
    rows[0].box.focus();
  };
  $("edit").onclick = () => { board([]); $("links").focus(); };
  $("again").onclick = () => { refresh(); $("goal").focus(); };
  $("links").oninput = () => { $("error").textContent = ""; reset(); };
  $("pick").oninput = () => { reset(); manual(view()); };
  for (const id of ["list","goal","mode"]) $(id).oninput = refresh;

  function clear() {
    demo = running = false;
    $("links").value = "";
    $("goal").value = "small";
    $("mode").value = "manual";
    $("fields").disabled = true;
    $("state").textContent = "Check your Codex window first.";
    board([]);
  }

  function start(sampleMode) {
    if (sampleMode || demo) {
      $("links").value = "";
      $("goal").value = sampleMode ? "impact" : "small";
      $("mode").value = "manual";
    }
    demo = sampleMode===true;
    running = true;
    $("fields").disabled = false;
    $("state").textContent = "";
    if (demo) board(sample);
    else if ($("edit").hidden || !rows.length) board([]);
    else {
      for (const row of rows) row.box.checked = false;
      refresh();
    }
  }

  window.addEventListener("pagehide",clear);
  document.addEventListener("visibilitychange",()=>{ if (ticket && !document.hidden) valid(); });
  window.PoolChoice = {start,pause,clear};
})();

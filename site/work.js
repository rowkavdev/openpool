"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const el = (tag, value, cls) => {
    const item = document.createElement(tag);
    if (value !== undefined) item.textContent = value;
    if (cls) item.className = cls;
    return item;
  };
  const text = (id, value) => { $(id).textContent = value; };
  const show = (id, yes) => { $(id).hidden = !yes; };
  const fmt = n => n == null ? "Unknown" : n.toLocaleString("en-US");
  const num = (n, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(n) && n >= 0 && n <= max;
  const number = id => $(id).value !== "" && $(id).validity.valid ? $(id).valueAsNumber : null;
  const request = {credentials:"omit", cache:"no-store", redirect:"error", referrerPolicy:"no-referrer"};
  const isRepo = slug => typeof slug === "string" && /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9._-]{1,100}$/.test(slug) &&
    !slug.split("/")[0].includes("--") && ![".", ".."].includes(slug.split("/")[1]) && !slug.endsWith(".git");
  const names = {docs:"Documentation", tests:"Tests", code:"Code", maintenance:"Maintenance", design:"Design"};
  const sampleRows = [
    [3,"docs","medium",2000,2,2], [4,"tests","medium",2000,5,3],
    [5,"docs","small",1000,1,1], [6,"code","medium",3000,3,5]
  ];
  const reviews = new Map();
  let originMode, source, editing, sequence = 0, previewId = 0, policy, expiry, loading = false;
  let report, example = true, fileRevision = 0, balance, linked = false;

  function invalidate() {
    ++previewId;
    clearTimeout(expiry);
    policy = null;
    show("downloads",false);
    $("result").replaceChildren();
    $("preview").disabled = loading || !source || !reviews.size || number("remaining") == null ||
      (source.claimed === null && !$("unknown").checked);
  }

  function renderRows() {
    const selected = $("manual").value;
    const available = number("remaining");
    const oldFocus = document.activeElement?.dataset?.review;
    $("manual").replaceChildren();
    $("rows").replaceChildren();
    text("tally", source ? reviews.size + " of " + source.issues.length + " reviewed" : "");
    for (const n of source?.issues || []) {
      const li = el("li");
      const id = el(originMode === "fixture" ? "span" : "a","#"+n,"number");
      if (id.tagName === "A") {
        id.href = "https://github.com/" + source.slug + "/issues/" + n;
        id.target = "_blank";
        id.rel = "noreferrer noopener";
        id.setAttribute("aria-label","Read issue "+n+" on GitHub");
      }
      const row = reviews.get(n);
      const desc = el("div",undefined,"summary");
      if (row) {
        desc.append(el("strong",names[row.scope] + " · " + row.effort));
        const over = available !== null && row.cost > available;
        desc.append(el("p",fmt(row.cost)+" tokens"+(over ? " · Over balance" : "")+
          " · Need "+(row.need ?? "–")+" · Impact "+(row.impact ?? "–"),over ? "over" : ""));
        $("manual").add(new Option("#"+n+" · "+names[row.scope],String(n)));
      } else {
        desc.append(el("p","Not reviewed"));
      }
      const btn = el("button",row ? "Edit" : "Review");
      btn.dataset.review = String(n);
      btn.type = "button";
      btn.setAttribute("aria-label",btn.textContent+" issue "+n);
      btn.disabled = !row && reviews.size >= 20;
      btn.onclick = () => edit(n);
      li.append(id,desc,btn);
      $("rows").append(li);
    }
    if (reviews.has(Number(selected))) $("manual").value = selected;
    if (oldFocus) $("rows").querySelector('[data-review="'+oldFocus+'"]')?.focus({preventScroll:true});
    invalidate();
  }

  function edit(n) {
    if (!source || !source.issues.includes(n)) return;
    editing = n;
    const info = reviews.get(n);
    text("editorTitle", source.slug+"#"+n);
    text("editorHelp",originMode === "fixture" ? "Fictional issue. Set your own sample ratings." :
      "Review the scope on GitHub first. Only include work you trust and have verified.");
    for (const key of ["scope","effort","cost","need","impact"]) $(key).value = info?.[key] ?? "";
    $("consent").checked = false;
    show("remove",Boolean(info));
    $("editor").showModal();
  }

  $("reviewForm").onsubmit = event => {
    event.preventDefault();
    if (!source || !source.issues.includes(editing) || !$("consent").checked) return;
    reviews.set(editing, {number:editing, scope:$("scope").value, effort:$("effort").value,
                          cost:number("cost"), need:number("need"), impact:number("impact")});
    $("editor").close();
    renderRows();
  };
  $("remove").onclick = () => { reviews.delete(editing); $("editor").close(); renderRows(); };
  $("cancel").onclick = () => $("editor").close();
  $("remaining").oninput = () => { linked=false; renderRows(); };
  $("jump").onclick = () => { $("remaining").focus(); $("controls").scrollIntoView({block:"start"}); };
  function unlink() {
    if (!linked) return;
    linked=false;
    $("remaining").value="";
    renderRows();
    text("result","Usage changed. Apply the new balance or enter a new estimate.");
  }
  $("picker").onchange = () => {
    const mode = $("picker").value;
    show("autoBox",mode === "auto");
    show("manualBox",mode === "manual");
    text("preview", mode === "agent" ? "Preview shortlist" : "Check choice");
    invalidate();
  };
  for (const id of ["strategy","manual","unknown"]) $(id).onchange = invalidate;

  function reset() {
    source = null;
    reviews.clear();
    $("unknown").checked = false;
    show("unknownWrap",false);
    if ($("editor").open) $("editor").close();
    renderRows();
    text("reviewHelp","Load a project already checked in Cards.");
  }

  $("slug").oninput = () => { ++sequence; loading = false; reset(); text("sourceNote",""); };
  $("lookup").onsubmit = event => { event.preventDefault(); load($("slug").value.trim().toLowerCase()); };

  async function load(slug) {
    const revision = ++sequence;
    loading = true;
    reset();
    $("slug").value = slug;
    $("sourceNote").className = "";
    text("sourceNote","Reading the local directory…");
    try {
      if (!isRepo(slug)) throw Error("invalid");
      const response = await fetch("/v1/repos/"+slug+"/candidates",request);
      if (!response.ok) throw Error("missing");
      const data = await response.json();
      if (revision !== sequence) return;
      if (data.slug !== slug || data.schema !== 1 || data.discovery !== originMode ||
          !(data.claimed === null || num(data.claimed)) || !num(data.validFor,3600) || data.validFor === 0 ||
          typeof data.asOf !== "string" || data.asOf.length !== 20) throw Error("missing");
      if (data.issues === null) throw Error("incomplete");
      if (!Array.isArray(data.issues) || data.issues.length > 200 ||
          !data.issues.every((n,i,a) => num(n,9999999999) && n > (a[i-1] || 0))) throw Error("missing");
      const {issues,asOf,claimed,discovery} = data;
      source = {slug,issues,asOf,claimed,discovery};
      const sample = originMode === "fixture";
      if (sample && slug === "example/core") {
        for (const [number,scope,effort,cost,need,impact] of sampleRows) {
          if (issues.includes(number)) reviews.set(number,{number,scope,effort,cost,need,impact});
        }
      }
      text("sourceNote",(sample ? "Fictional directory. " : "Directory snapshot "+asOf.replace("T"," ").replace("Z"," UTC")+". ")+
        (claimed === null ? "Claim status unknown." : fmt(claimed)+" claimed issues excluded."));
      show("unknownWrap",claimed === null && issues.length > 0);
      text("reviewHelp", !issues.length ? "No candidate issues. Recheck the repository in Cards after a maintainer labels work." :
        (sample ? (reviews.size ? "Four sample reviews are included. Edit one or add another." : "Set your own ratings on these sample issues.") :
        "Read each issue on GitHub before including it. Review up to 20 issues. Ratings are yours."));
    } catch (error) {
      if (revision !== sequence) return;
      $("sourceNote").className = "warn";
      text("sourceNote",error.message === "invalid" ? "Enter a repository as owner/name." :
        error.message === "incomplete" ? "Issue coverage is incomplete. Recheck it in Cards." :
        "No current listing. Check the repository URL in Cards first.");
    } finally {
      if (revision === sequence) { loading = false; renderRows(); }
    }
  }

  const reasons = {
    low_budget:"No tokens remain after your reserve.",
    no_eligible_issue:"No reviewed issue fits this balance and rule.",
    not_offered:"That issue is outside the current allowance or review.",
    changed:"The listing changed or expired. Load the issues again.",
    failed:"The preview could not be verified. Check the listing and values."
  };
  async function preview() {
    invalidate();
    if ($("preview").disabled) return;
    const revision = previewId, mode = $("picker").value;
    const payload = {source, reviewed:[...reviews.values()], allowUnknownHolds:$("unknown").checked,
      remaining:number("remaining"), mode, strategy:mode==="auto" ? $("strategy").value : null,
      choice:mode==="manual" ? Number($("manual").value) : null};
    $("preview").disabled = true;
    text("result","Rechecking candidates…");
    const start = Date.now();
    try {
      const response = await fetch("/studio/preview",{...request,method:"POST",
        headers:{"Content-Type":"application/json"}, body:JSON.stringify(payload)});
      const data = await response.json();
      if (revision !== previewId) return;
      if (response.status === 409) { reset(); text("result",reasons.changed); return; }
      const left = data.validFor * 1000 - (Date.now()-start);
      if (!response.ok || data.authorized !== false || !num(data.validFor,120) || left <= 0) throw Error();
      expiry = setTimeout(() => { invalidate(); text("result","Preview expired. Check again."); },left);
      if (data.status === "held") { text("result",reasons[data.reason] || reasons.failed); return; }
      if (!["suggested","shortlist"].includes(data.status) || !Array.isArray(data.shortlist) ||
          !data.shortlist.length || !data.policy || data.policy.fixture !== (originMode==="fixture")) throw Error();
      const selected = data.selected;
      const title = selected || data.shortlist.length + (data.more ? " of the eligible issues" : data.shortlist.length === 1 ? " choice for your agent" : " choices for your agent");
      $("result").replaceChildren(el("strong",title));
      if (!selected) {
        const list = el("ol");
        for (const row of data.shortlist) list.append(el("li",row.id+" · "+row.scope+" · "+row.effort));
        $("result").append(list);
      }
      $("result").append(el("p",source.claimed===null ? "Unknown claims. Confirm availability." :
        mode==="agent" ? "Your host rechecks the returned ID." :
        mode==="auto" ? "Ranked by "+$("strategy").selectedOptions[0].text.toLowerCase()+"." : "Your choice fits the estimate."));
      policy = {value:data.policy, expires:start+data.validFor*1000};
      text("download",data.policy.fixture ? "Save sample policy" : "Save private policy");
      text("saveNote","Includes all "+reviews.size+" reviewed issues. "+(data.policy.fixture ?
        "Fictional clock. Cannot be used on a public listing." : "Valid for one hour. Choose a private folder."));
      show("downloads",true);
    } catch {
      if (revision === previewId) text("result",reasons.failed);
    } finally {
      if (revision === previewId) $("preview").disabled = false;
    }
  }

  $("preview").onclick = preview;
  $("download").onclick = async () => {
    if (!policy || policy.expires <= Date.now()) { invalidate(); text("result","Preview expired. Check again."); return; }
    await preview();
    if (!policy || policy.expires <= Date.now()) return;
    downloadJson(policy.value,policy.value.fixture ? "example-approvals.json" : "approvals.json");
  };
  function downloadJson(value,filename) {
    const uri = URL.createObjectURL(new Blob([JSON.stringify(value,null,2)+"\n"],{type:"application/json"}));
    const a = el("a");
    a.href = uri;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(uri),3000);
  }
  document.addEventListener("visibilitychange",() => { if (document.hidden) invalidate(); });
  window.addEventListener("pagehide",() => { invalidate(); });


  // A report is an aggregate. Its counters may be incomplete. No receipt import lives here.
  function failUnless(value) { if (!value) throw Error("invalid_report"); }
  const countFields = ["input","output","total","cached","cache_write","reasoning"];
  const groupFields = ["runs","first","last","counts","known","coverage"];
  function shape(obj,fields) {
    failUnless(obj && typeof obj==="object" && !Array.isArray(obj) &&
      Object.keys(obj).length === fields.length && fields.every(k => Object.hasOwn(obj,k)));
  }
  function counts(row) {
    const {runs,first,last,known,coverage} = row;
    const date = v => typeof v === "string" && v.length===20 && new Date(v).toISOString().replace(".000","")===v;
    failUnless(num(runs) && (runs ? date(first) && date(last) && first <= last : first === null && last === null));
    for (const group of [row.counts,known,coverage]) shape(group,countFields);
    for (const key of countFields) {
      failUnless(num(known[key]) && num(coverage[key],runs) && (coverage[key] || !known[key]));
      failUnless(row.counts[key] === (coverage[key] === runs ? known[key] : null));
    }
    failUnless(["input","output","total"].every(k => coverage[k]===runs));
    failUnless(known.input+known.output===known.total && known.reasoning<=known.output &&
      known.cached<=known.input && known.cache_write<=known.input);
  }
  function validate(raw) {
    failUnless(raw.length <= 131072);
    let keys=0;
    const data = JSON.parse(raw.replace(/^\uFEFF/,""),(key,value) => {
      if (value && typeof value==="object" && !Array.isArray(value)) keys+=Object.keys(value).length;
      return value;
    });
    const tokens = raw.match(/"(?:[^"\\]|\\.)*"\s*:?/g) || [];
    failUnless(tokens.filter(t=>t.endsWith(":")).length===keys);
    shape(data,[...groupFields,"schema","advisory","whole_ledger","budget","reserved","remaining","over_by","by_model"]);
    failUnless(data.schema===1 && data.advisory===true && typeof data.whole_ledger==="boolean" && Array.isArray(data.by_model) && data.by_model.length<=250);
    counts(data);
    failUnless(num(data.reserved));
    if (data.budget===null) {
      failUnless(!data.reserved && data.remaining===null && data.over_by===null);
    } else {
      const left=data.budget-data.reserved-data.known.total;
      failUnless(num(data.budget) && num(data.remaining) && num(data.over_by) &&
        data.remaining===Math.max(0,left) && data.over_by===Math.max(0,-left));
    }
    const providers = {"codex-cli":"codex","codex-app":"codex","openai-responses":"openai","anthropic-messages":"anthropic"};
    const seen = new Set();
    for (const row of data.by_model) {
      shape(row,[...groupFields,"model","source","provider","effort"]);
      failUnless(typeof row.source==="string" && Object.hasOwn(providers,row.source) && row.provider===providers[row.source]);
      failUnless(typeof row.model==="string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/.test(row.model));
      failUnless([null,"none","minimal","low","medium","high","xhigh","max","auto"].includes(row.effort));
      const key=JSON.stringify([row.source,row.model,row.effort]);
      failUnless(!seen.has(key) && row.runs>0);
      seen.add(key);
      counts(row);
    }
    const sum=fn=>data.by_model.reduce((n,row)=>n+fn(row),0);
    failUnless(sum(r=>r.runs)===data.runs);
    if(data.runs) {
      failUnless(data.by_model.map(r=>r.first).sort()[0]===data.first && data.by_model.map(r=>r.last).sort().at(-1)===data.last);
    }
    for (const group of ["coverage","known"]) for(const key of countFields) {
      failUnless(sum(row=>row[group][key])===data[group][key]);
    }
    return data;
  }

  function calculate() {
    if (!report) return;
    const total = report.known.total, amount = number("budget"), reserve = number("reserve");
    const valid = amount!==null && reserve!==null;
    const left = valid ? amount-reserve-total : 0;
    balance = valid ? Math.max(0,left) : null;
    text("balance", balance===null ? "—" : fmt(balance));
    text("balanceNote",!valid ? "Set a budget and reserve for this period." :
      left<0 ? fmt(-left)+" tokens over the budget including reserve." :
      fmt(total)+" of "+fmt(amount)+" tokens reported for this period.");
    const used = valid ? Math.min(100,100*total/amount) : 0;
    const held = valid ? Math.min(100-used,100*reserve/amount) : 0;
    $("spendBar").setAttribute("width",String(used));
    $("heldBar").setAttribute("x",String(used));
    $("heldBar").setAttribute("width",String(held));
    text("spent",fmt(total)); text("saved",fmt(reserve)); text("free",fmt(balance));
    $("applyBudget").disabled = !valid || !report.whole_ledger || !originMode || (example && originMode!=="fixture");
    text("applyNote",!report.whole_ledger ? "This report is filtered. Open a full ledger summary to use its balance." :
      example && originMode!=="fixture" ? "Example totals cannot be used with public projects." :
      "Local estimate. Only use a complete period.");
  }
  function display(data,sample) {
    report=data;
    example=sample;
    show("usageBody",true);
    text("fileNote","");
    text("origin",(example ? "Fictional example" : "Local summary")+(data.runs ?
      " · "+data.first.slice(0,10)+" to "+data.last.slice(0,10)+" UTC" : " · No reported activity"));
    $("budget").value = data.budget ?? "";
    $("reserve").value = data.reserved;
    calculate();
    clearLimits(sample);
    $("metrics").replaceChildren();
    for (const [key,label] of [["input","Input"],["output","Output"],["cached","Cache reads"],["reasoning","Reasoning"]]) {
      const box=el("div");
      const complete=data.coverage[key]===data.runs;
      box.append(el("dt",label),el("dd",data.coverage[key]||complete ? fmt(data.known[key]) : "Unknown"),
        el("small", complete ? "All records" : "Known from "+data.coverage[key]+" of "+data.runs));
      $("metrics").append(box);
    }
    text("runs",fmt(data.runs)+(data.runs===1?" record":" records"));
    const labels=["Model / source","Effort","Input","Output","Total"];
    const header=el("div",undefined,"model");
    for (const label of labels) header.append(el("span",label));
    $("groups").replaceChildren(header);
    for(const row of [...data.by_model].sort((a,b)=>b.counts.total-a.counts.total)) {
      const line=el("div",undefined,"model"), model=el("strong",row.model);
      model.append(el("small",row.source));
      line.append(model);
      const values=[row.effort??"Unknown",fmt(row.counts.input),fmt(row.counts.output),fmt(row.counts.total)];
      values.forEach((value,i)=>{
        const cell=el("span",value);
        cell.dataset.label=labels[i+1];
        line.append(cell);
      });
      $("groups").append(line);
    }
  }
  function clearReport() {
    report=null;
    balance=null;
    clearLimits();
    $("metrics").replaceChildren();
    $("groups").replaceChildren();
    text("origin","No summary loaded");
    show("usageBody",false);
    text("fileNote","");
  }
  async function openReport(file) {
    const revision=++fileRevision;
    unlink();
    clearReport();
    try {
      let raw;
      if (file) {
        failUnless(file.size<=131072 && file.size>0);
        raw=await file.text();
      } else {
        const r=await fetch("/work-sample.json",request);
        failUnless(r.ok);
        raw=await r.text();
      }
      if (revision!==fileRevision) return;
      display(validate(raw),!file);
    } catch {
      if (revision===fileRevision) {
        clearReport();
        text("fileNote",file ? "Could not verify this summary. Choose a UTF-8 ledger summary with model groups (up to 128 KiB)." :
          "The example is unavailable.");
      }
    }
  }

  $("sample").onclick = () => openReport();
  $("openFile").onclick = () => $("summaryFile").click();
  $("summaryFile").onchange = () => {
    const file=$("summaryFile").files[0];
    $("summaryFile").value="";
    if (file) openReport(file);
  };
  for (const key of ["budget","reserve"]) $(key).oninput = () => { unlink(); calculate(); limitsChanged(); };
  $("applyBudget").onclick = () => {
    if ($("applyBudget").disabled || !report?.whole_ledger || !num(balance,10000000)) return;
    linked=true;
    $("remaining").value=balance;
    renderRows();
    location.hash="work";
    requestAnimationFrame(() => { $("remaining").focus(); $("controls").scrollIntoView({block:"nearest"}); });
  };

  // Private calculator. The model gets neither the configured ceilings nor the readings.
  const windows = ["weekly", "session"];
  let limitTimer;
  for (const name of windows) {
    const row = $("limitFields").content.firstElementChild.cloneNode(true);
    row.id = name+"Row";
    row.querySelector("legend").textContent = name==="weekly" ? "Weekly" : "Session";
    const labels = row.querySelectorAll("label");
    row.querySelectorAll("input").forEach((input,i) => {
      input.id = name+["Used","Ceiling","Reset"][i];
      labels[i].htmlFor = input.id;
    });
    $("windowRows").append(row);
  }
  function clearLimits(sample = false) {
    $("windows").value = sample ? "both" : "weekly";
    for (const name of windows) {
      const weekly = name==="weekly";
      $(name+"Used").value = sample ? (weekly ? 61 : 48) : "";
      $(name+"Ceiling").value = sample ? (weekly ? 65 : 55) : "";
      $(name+"Reset").value = sample ?
        new Date(Date.now()+(weekly ? 42 : 97)*60000).toISOString().slice(0,19) : "";
    }
    limitsChanged();
  }
  function limitsChanged() {
    $("allowCheck").checked = false;
    text("limitSaved","");
    renderLimits();
  }
  function renderLimits() {
    clearTimeout(limitTimer);
    const now = Math.floor(Date.now()/1000);
    const limits = {}, rows = $("limitSummary");
    let firstReset = Infinity, missing = false, over = "", expired = false;
    rows.replaceChildren();
    for (const name of windows) {
      const row = $(name+"Row"), label = row.querySelector("legend").textContent;
      row.hidden = row.disabled = !["both",name].includes($("windows").value);
      if (row.hidden) continue;
      const used = number(name+"Used"), ceiling = number(name+"Ceiling");
      const seconds = number(name+"Reset");
      const reset = seconds===null ? null : seconds/1000;
      const room = used===null || ceiling===null ? null : Math.max(0,ceiling-used);
      const isPast = reset!==null && reset<=now;
      if (isPast) expired = true;
      if (room===0 && !over) over = label;
      if (room===null || !Number.isSafeInteger(reset)) missing = true;
      if (reset!==null) firstReset = Math.min(firstReset,reset);
      limits[name] = {ceiling,resetsAt:reset};
      row.querySelector(".used").setAttribute("width",String(used??0));
      row.querySelector(".room").setAttribute("x",String(used??0));
      row.querySelector(".room").setAttribute("width",String(room??0));
      const detail = row.querySelector(".difference");
      detail.classList.toggle("warn",isPast || room===0);
      detail.textContent = isPast ? "Reset time has passed. Check the new period." :
        room===null ? "Choose an absolute stop percentage." :
        room===0 ? "Already at or above your limit." :
        room+" percentage "+(room===1?"point":"points")+" until your limit · "+(100-ceiling)+"% kept in reserve";
      const line = el("div");
      line.append(el("span",label),el("strong",room===null ? "—" : used+"% used · "+ceiling+"% limit"));
      rows.append(line);
    }
    const full = report?.whole_ledger && num(balance,10000000);
    const reason = over ? over+" usage has reached your chosen limit." :
      expired ? "Update the reset time and confirm current usage." :
      missing ? "Enter the current usage, ceiling and reset time for every limit." :
      !full ? "Open a complete usage summary and set a token budget in Usage." :
      !balance ? "There are no tokens left after your reserve." : "";
    const ready = !reason && !example && originMode && originMode!=="fixture";
    text("limitsMode",example && report ? "Fictional example" : "Account limits");
    text("limitTokens",full ? fmt(balance)+" left" : "Unknown");
    text("limitStatus",over || expired || (full && !balance) ? "Pause suggestions" :
      reason ? "Check your limits" : "Within your limits");
    text("limitReason",reason || "There is room under your token budget and account limits. A single turn could still go over.");
    text("limitHelp",example || !report ? "Example only. To save private settings, open your own complete summary in public mode." :
      originMode==="fixture" ? "Saving is only available in public mode." :
      "The file sets the ceilings. Your host also needs a fresh reading before each check.");
    show("confirmLimits",Boolean(ready));
    if (!ready) $("allowCheck").checked = false;
    $("saveLimits").disabled = !ready || !$("allowCheck").checked;
    if (firstReset>now && firstReset!==Infinity && !$("limitsPane").hidden)
      limitTimer=setTimeout(renderLimits,Math.min(2147483647,firstReset*1000-Date.now()+50));
    if (ready && $("allowCheck").checked) {
      return {allowed:true,limit:number("budget"),reserved:number("reserve"),
              expiresAt:Math.min(now+3600,firstReset),windows:limits};
    }
  }
  $("ceilings").onsubmit = event => event.preventDefault();
  $("ceilings").oninput = limitsChanged;
  $("allowCheck").onchange = renderLimits;
  $("clearLimits").onclick = () => clearLimits();
  $("saveLimits").onclick = () => {
    const value = renderLimits();
    if (!value || document.hidden) return;
    downloadJson(value,"allowance.json");
    limitsChanged();
    text("limitSaved","Keep allowance.json private. You still need a current reading.json from your trusted host.");
  };
  document.addEventListener("visibilitychange",() => {
    if (!$("limitsPane").hidden) limitsChanged();
  });
  window.addEventListener("pagehide",() => clearLimits());

  function view() {
    const area = location.hash==="#usage" ? "usage" : location.hash==="#limits" ? "limits" : "work";
    for (const name of ["work","usage","limits"]) {
      show(name==="work" ? "planPane" : name+"Pane",area===name);
      if (area===name) $(name+"Nav").setAttribute("aria-current","page");
      else $(name+"Nav").removeAttribute("aria-current");
    }
    document.title = ({work:"Choose work",usage:"Token usage",limits:"Plan around a reset"})[area]+" · OpenPool";
    if (area!=="work" && !fileRevision) openReport();
    if (area!=="work") invalidate();
    limitsChanged();
    if (area!=="work" || !linked || !$("remaining").matches(":focus")) window.scrollTo(0,0);
  }
  async function init() {
    view();
    try {
      const head=await fetch("/work.html",{...request,method:"HEAD"});
      const mode=head.headers.get("X-OpenPool-Discovery");
      if (!head.ok || !["fixture","limited","unconfigured"].includes(mode)) throw Error();
      originMode=mode;
      const sample=mode==="fixture";
      text("mode",sample?"Sample data":"Public projects");
      if (report) { calculate(); limitsChanged(); }
      $("picker").onchange();
      if (sample && !$("remaining").value) $("remaining").value=4000;
      const slug=location.hash.startsWith("#repo/") ? location.hash.slice(6) : sample ? "example/core" : "";
      if (slug && !sequence) load(slug);
    } catch { text("mode","Directory unavailable"); }
  }
  window.addEventListener("hashchange",view);
  init();
})();

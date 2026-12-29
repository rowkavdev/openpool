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
  let lastEstimate;
  let originMode, source, editing, sequence = 0, previewId = 0, policy, expiry, loading = false;
  let report, example = true, fileRevision = 0, balance, linked = false;

  // Queue entries are committed snapshots. Edits replace review objects in the
  // current draft only, even while editing a project already in the queue.
  const queue = [];
  const stale = new Set();
  const queued = () => $("useQueue").checked;
  const indexOf = slug => queue.findIndex(g => g.source.slug === slug);
  const count = groups => groups.reduce((n,g) => n + g.reviewed.length, 0);
  const draft = () => ({source, reviewed:[...reviews.values()],
                        allowUnknownHolds:source.claimed === null && $("unknown").checked});
  const groups = () => queued() ? queue : source ? [draft()] : [];
  let original, readTask, checkTask;
  const changed = () => source && queue.length && JSON.stringify(draft()) !== JSON.stringify(original);

  const chat = createChatChoice({
    begin: () => invalidate(true),
    check: (ticket,id) => preview("reply",ticket,id),
    stop: message => {
      invalidate();
      text("result",message);
      if (!document.hidden) $("result").focus();
    }
  });
  function invalidate(away=false) {
    const paused = renderGuard();
    const fitting = $("fits").open;
    if (fitting) $("fits").close();
    clearFits();
    chat.reset(away===true && !paused);
    ++previewId;
    if ($("comparison").open) $("comparison").close();
    $("ruleRows").replaceChildren();
    text("comparisonContext","");
    text("comparisonHelp","");
    checkTask?.abort();
    clearTimeout(expiry);
    policy = null;
    show("downloads",false);
    $("result").replaceChildren();
    const list = groups();
    const unknown = list.filter(g => g.source.claimed === null);
    const mixed = unknown.length && unknown.length !== list.length;
    const total = count(list);
    const blocked = !total || loading || (queued() && (changed() || stale.size)) ||
      unknown.some(g => !g.allowUnknownHolds);
    const summary = queued() ? queue.length+(queue.length===1?" project":" projects in trust order") : source?.slug;
    const message = loading ? "Reading the directory…" :
      queued() && changed() ? "Update the queue or discard your edits first." :
      queued() && stale.size ? "Open each flagged project to review it again, or remove it." :
      queued() && !total ? "Add a reviewed project first." :
      !total && source ? (source.issues.length ? "Review an issue to start your shortlist." : "No issues to review.") :
      !total ? "Load a project and review an issue." :
      mixed ? reasons.mixed_coverage :
      blocked ? reasons.unknown_holds :
      summary+" · "+total+(total===1?" review":" reviews")+
      (queued() && source && reviews.size && indexOf(source.slug)<0 ? ". "+source.slug+" is outside this queue." : "");
    const balance = number("remaining");
    const over = balance===null ? 0 : list.flatMap(g=>g.reviewed).filter(r=>r.cost>balance).length;
    const hint = blocked || mixed ? "" : balance===null ? " · Enter your token balance." :
      over ? " · "+over+" over balance" : "";
    text("included",message+hint);
    $("included").classList.toggle("warn",Boolean(mixed || (queued() && (changed() || stale.size))));
    $("compare").disabled = Boolean(paused || blocked || balance===null);
    $("preview").disabled = Boolean($("compare").disabled ||
      ($("picker").value==="manual" && !$("manual").value));
    if (fitting && !document.hidden && !$("planPane").hidden)
      $(paused ? "checkLink" : "preview").focus();
  }

  function fillChoices() {
    const select = $("manual"), previous = select.value;
    select.replaceChildren();
    for (const group of groups()) {
      for (const row of group.reviewed) {
        const id = (queued() ? group.source.slug : "")+"#"+row.number;
        select.add(new Option(id+" · "+names[row.scope],queued() ? id : String(row.number)));
      }
    }
    if (queued()) select.add(new Option("Choose a reviewed issue","",true,true),0);
    if ([...select.options].some(option => option.value === previous)) select.value = previous;
  }

  function updateQueue(message="") {
    const dirty = Boolean(changed());
    const pos = indexOf(source?.slug);
    const total = count(queue);
    const limit = pos<0 && queue.length>=5 ? "Five projects maximum. Remove one to add another." :
      total + reviews.size - (queue[pos]?.reviewed.length || 0) > 20 ? "Up to 20 reviews across the queue. Remove reviews or projects first." : "";
    const ready = source && reviews.size && (source.claimed!==null || $("unknown").checked);
    text("addProject",pos<0 ? "Add to queue" : dirty || stale.has(source.slug) ? "Update queue" : "In queue");
    if (originMode) $("openPrevious").disabled = !isLocalStudio() || loading;
    $("addProject").disabled = !ready || !!limit || (pos>=0 && !dirty && !stale.has(source.slug));
    show("discardDraft",dirty);
    show("sampleProject",originMode==="fixture" && queue.length>0 && !dirty && !loading &&
      source?.slug!=="example/tools" && indexOf("example/tools")<0);
    $("slug").readOnly = dirty;
    $("lookup").querySelector("button").disabled = dirty;
    text("queueNotice",limit || (dirty ? "Save these changes to the queue or discard them before switching projects." : message));
    text("queueLabel","Queue ("+queue.length+")");
    show("queue",queue.length>0);
    text("queueCount",total+(total===1?" review":" reviews")+" · This tab only");
    const list = $("projects");
    list.replaceChildren();
    queue.forEach((group,i)=>{
      const slug = group.source.slug;
      const li = el("li");
      const main = el("div");
      const controls = el("div");
      const button = (parent,label,title,fn,disabled=false) => {
        const b = el("button",label);
        b.type = "button";
        b.setAttribute("aria-label",title+" "+slug);
        b.title = title+" "+slug;
        b.disabled = disabled;
        b.onclick = fn;
        parent.append(b);
      };
      button(main,slug,"Open and recheck",()=>load(slug,true),dirty);
      if (i===pos) main.firstChild.setAttribute("aria-current","true");
      const info = stale.has(slug) ? "Review again" : i===pos && dirty ? "Unapplied edits" :
        group.reviewed.map(r=>"#"+r.number).join(", ")+(group.allowUnknownHolds ? " · Claims unknown" : "");
      main.append(el("p",info,stale.has(slug) || (i===pos && dirty) ? "warn" : ""));
      function move(step) {
        queue.splice(i,1);
        queue.splice(i+step,0,group);
        renderRows();
        text("queueNotice",slug+" moved to position "+(i+step+1)+".");
        const buttons = list.children[i+step].lastElementChild.children;
        const target = buttons[step===1 ? 1 : 0];
        (target.disabled ? list.children[i+step].querySelector("button") : target).focus();
      }
      button(controls,"↑","Move up",()=>move(-1),!i || dirty);
      button(controls,"↓","Move down",()=>move(1),i===queue.length-1 || dirty);
      button(controls,"Remove","Remove",()=>{
        queue.splice(i,1); stale.delete(slug);
        renderRows();
        text("queueNotice",slug+" removed from queue.");
        (list.children[Math.min(i,queue.length-1)]?.querySelector("button:enabled") || $("slug")).focus();
      },loading);
      li.append(main,controls);
      list.append(li);
    });
    fillChoices();
  }

  function restore(group) {
    lastEstimate = null;
    reviews.clear();
    for (const r of group.reviewed) reviews.set(r.number,r);
    $("unknown").checked = group.allowUnknownHolds;
    original = group;
  }
  $("selectionSet").onchange = () => { updateQueue(); invalidate(); };
  $("unknown").onchange = () => { updateQueue(); invalidate(); };
  $("addProject").onclick = () => {
    if (!source || $("addProject").disabled) return;
    const i = indexOf(source.slug);
    original = draft();
    if (i<0) queue.push(original);
    else queue[i] = original;
    stale.delete(source.slug);
    updateQueue(source.slug+(i<0?" added.":" updated.")+(queued()?"":" Select Queue to include all projects."));
    invalidate();
    ($("sampleProject").hidden ? $("selectionSet").querySelector(":checked") : $("sampleProject")).focus();
  };
  $("discardDraft").onclick = () => {
    if (!source || !original) return;
    restore(original);
    renderRows();
    text("queueNotice","Edits discarded.");
    $("slug").focus({preventScroll:true});
  };
  $("clearQueue").onclick = () => {
    if (loading) {
      ++sequence;
      readTask?.abort();
      loading = false;
      text("sourceNote","");
    }
    queue.length = 0;
    stale.clear();
    renderRows();
    text("queueNotice","Queue cleared. The current project is separate.");
    $("slug").focus();
  };
  $("sampleProject").onclick = () => load("example/tools",true);



  function issueLink(slug,n,fromDraft=false) {
    const link=el("a",fromDraft ? "Read on GitHub ↗" : "#"+n);
    link.href="https://github.com/"+slug+"/issues/"+n;
    link.target="_blank";
    link.rel="noreferrer noopener";
    link.setAttribute("aria-label",fromDraft ? "Read "+slug+"#"+n+" on GitHub (new tab)" : "Read issue "+n+" on GitHub");
    return link;
  }

  function renderRows() {
    const available = number("remaining");
    const oldFocus = document.activeElement?.dataset?.review;
    $("rows").replaceChildren();
    text("tally", source ? reviews.size + " of " + source.issues.length + " reviewed" : "");
    text("reviewCap",reviews.size>=20 && source.issues.length>reviews.size ?
      "20 reviews reached. Remove a review to consider another issue." : "");
    for (const n of source?.issues || []) {
      const li = el("li");
      const id = originMode==="fixture" ? el("span","#"+n) : issueLink(source.slug,n);
      id.className="number";
      const row = reviews.get(n);
      const desc = el("div",undefined,"summary");
      if (row) {
        desc.append(el("strong",names[row.scope] + " · " + row.effort));
        const over = available !== null && row.cost > available;
        desc.append(el("p",fmt(row.cost)+" tokens"+(over ? " · Over balance" : "")+
          " · Need "+(row.need ?? "–")+" · Impact "+(row.impact ?? "–"),over ? "over" : ""));
      } else {
        desc.append(el("p",reviews.size>=20 ? "Review limit reached" : "Not reviewed"));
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
    updateQueue();
    if (oldFocus) $("rows").querySelector('[data-review="'+oldFocus+'"]')?.focus({preventScroll:true});
    invalidate();
  }

  // A policy is untrusted input, including the publisher and all timestamps.
  // Keep only ordered rating hints. The ordinary queue remains untouched until Add.
  const isLocalStudio = () => ["localhost","127.0.0.1","[::1]"].includes(location.hostname) &&
    ["http:","https:"].includes(location.protocol);
  let previous, ratingTarget, previousRead, previousTick, previousRun=0;
  function previousDraft(raw) {
    const p=parseComparison(raw); // bounded JSON, no repeated keys or rounded decimal numbers
    const fields=["schema","fixture","reviewedAt","expiresAt","trusted","scopes","efforts","issues"];
    if (p && Object.hasOwn(p,"allowUnknownHolds")) {
      failUnless(p.allowUnknownHolds===true);
      fields.push("allowUnknownHolds");
    }
    shape(p,fields);
    failUnless(p.schema===1 && typeof p.fixture==="boolean" && num(p.reviewedAt) && p.reviewedAt>0 &&
      num(p.expiresAt,253402300799) && p.expiresAt===p.reviewedAt+3600);
    failUnless(Array.isArray(p.trusted) && p.trusted.length>=1 && p.trusted.length<=5 &&
      new Set(p.trusted).size===p.trusted.length && p.trusted.every(isRepo));
    failUnless(Array.isArray(p.issues) && p.issues.length>=1 && p.issues.length<=20);
    const items=p.trusted.map(slug=>({slug,rows:[],confirmed:new Set()}));
    const seen=new Set();
    let position=0;
    for (const row of p.issues) {
      shape(row,["id","scope","effort","cost","need","impact","optIn"]);
      failUnless(typeof row.id==="string" && !seen.has(row.id) && row.optIn===true);
      const [slug,digits]=row.id.split("#");
      const at=p.trusted.indexOf(slug);
      failUnless(at>=position && /^[1-9][0-9]{0,9}$/.test(digits) && row.id===slug+"#"+Number(digits));
      position=at;
      seen.add(row.id);
      const {scope,effort,cost,need,impact}=row;
      failUnless(typeof scope==="string" && Object.hasOwn(names,scope) && ["small","medium","large"].includes(effort) &&
        num(cost,10000000) && cost>0 && [need,impact].every(v=>v===null || (num(v,5) && v>0)));
      items[at].rows.push({number:Number(digits),scope,effort,cost,need,impact});
    }
    failUnless(items.every(g=>g.rows.length));
    for (const field of ["scope","effort"]) {
      const distinct=[...new Set(p.issues.map(row=>row[field]))].sort();
      failUnless(JSON.stringify(distinct)===JSON.stringify(p[field+"s"]));
    }
    if (p.fixture!==(originMode==="fixture")) throw Error("wrong-mode");
    return {items,expires:p.expiresAt,total:p.issues.length};
  }

  function queueConflict() {
    if (loading || changed()) return "Save or discard the current edits first.";
    if (source && indexOf(source.slug)<0 && reviews.size &&
        (originMode!=="fixture" || JSON.stringify(original)!==JSON.stringify(draft()))) {
      return "Add the current reviews to the queue first. Nothing will be replaced.";
    }
    const clash=previous.items.find(g=>indexOf(g.slug)>=0);
    if (clash) return clash.slug+" is already in the queue. Remove it yourself before reopening this file.";
    return "";
  }

  function fresh(g) {
    return g.current && !document.hidden && age(g.clock)<g.ttl;
  }

  function proposedGroups() {
    return previous.items.filter(g=>g.confirmed.size).map(g=>({
      source:g.current, reviewed:g.rows.filter(r=>g.confirmed.has(r.number)),
      allowUnknownHolds:g.current?.claimed===null && g.exception===true
    }));
  }

  function decision() {
    const plan=proposedGroups(), n=count(plan);
    const skipped=previous.total-n;
    const outdated=previous.items.some(g=>g.confirmed.size && !fresh(g));
    const all=queue.concat(plan);
    const unknown=all.filter(g=>g.source?.claimed===null);
    const clash=queueConflict();
    const mixed=unknown.length && unknown.length!==all.length;
    const over=all.length>5 || count(all)>20;
    const exception=unknown.some(g=>!g.allowUnknownHolds);
    const reason=clash || previous.message ||
      (outdated ? "Check local listings again before adding." :
       over ? "This would exceed five projects or 20 reviews. Remove a selection." :
       mixed ? reasons.mixed_coverage :
       exception ? reasons.unknown_holds :
       n ? "Your choices will follow the file order. You’ll need to enter a new balance." :
       "No reviews selected. Nothing has been added.");
    text("previousStatus",reason);
    text("previousCount",n+" of "+previous.total+" confirmed");
    text("omitText","Leave out "+skipped+" unconfirmed "+(skipped===1?"issue":"issues")+".");
    show("omitWrap",!!n && !!skipped);
    $("previousCheck").disabled=!!previous.busy || !!clash;
    $("previousAdd").disabled=!!(previous.busy || !n || clash || outdated ||
      (skipped && !$("omit").checked) || over || mixed || exception);
  }

  function readIssue(g,n) {
    const link=issueLink(g.current.slug,n,true);
    link.onclick=link.onauxclick=link.oncontextmenu=event=>{
      if (!event.isTrusted || !link.isConnected || !previous) return event.preventDefault();
      if (!fresh(g)) {
        event.preventDefault();
        return suspendPrevious();
      }
      if (event.type==="auxclick" && event.button!==1) return;
      previous.resume=g.slug+"#"+n;
      // In a background tab the browser may never dispatch visibilitychange.
      // Let native link activation complete before removing the checked targets.
      const run=previousRun;
      if (event.type!=="contextmenu") setTimeout(()=>{
        if (previous && run===previousRun) suspendPrevious();
      },0);
    };
    return link;
  }

  function paintPrevious() {
    clearTimeout(previousTick);
    const {items,total,expires}=previous;
    const now=Date.now();
    text("previousTotal",total+(total===1?" rating":" ratings")+" · "+items.length+(items.length===1?" project":" projects"));
    const date=expires*1000<=now ? "Expired · draft only" :
      expires*1000>now+3600000 ? "Future date · draft only" : "Draft only";
    text("previousDate",date);
    $("previousDate").classList.toggle("late",date!=="Draft only");
    let next=expires*1000-now;
    if (next<=0 || next>3600000) next=Infinity;
    const list=$("previousGroups");
    list.replaceChildren();
    for (const g of items) {
      const live=fresh(g);
      if (live) next=Math.min(next,g.ttl-age(g.clock));
      const block=el("section"), heading=el("h3",g.slug);
      block.append(heading);
      const note=g.problem || (live ?
        (originMode==="fixture" ? "Sample · " : g.current.asOf.replace("T"," ").replace("Z"," UTC")+" · ")+
        (g.changed ? "Listing changed. Check every issue again. " : "")+
        (g.current.claimed===null ? "Claims unknown." : fmt(g.current.claimed)+" claimed issues excluded.") :
        previous.busy ? "Checking…" : "Not checked");
      block.append(el("p",note,g.problem || g.changed || (live && g.current.claimed===null) ? "warn" : ""));
      for (const r of g.rows) {
        const n=r.number, confirmed=g.confirmed.has(n);
        const valid=live && g.current.issues.includes(n);
        const line=el("div",undefined,"previousRow"), info=el("div");
        line.dataset.issue=g.slug+"#"+n;
        const state=!live ? (confirmed?"Recheck needed":"Unchecked") : !valid ? "Missing from current list" : confirmed ? "Confirmed" :
          g.changed ? "Changed listing" : g.current.claimed===null ? "Claims unknown" : "Check issue";
        const badge=el("span",state,"reviewState");
        if (!valid) {
          line.tabIndex=-1;
          line.setAttribute("aria-label",line.dataset.issue+" · "+(g.problem || state));
        }
        if (confirmed && valid) badge.classList.add("ready");
        if (!valid || g.changed && !confirmed || !confirmed && g.current?.claimed===null) badge.classList.add("hold");
        info.append(el("strong","#"+n+" · "+names[r.scope]+" · "+r.effort),badge);
        info.append(el("p",fmt(r.cost)+" tokens · Need "+(r.need??"unknown")+" · Impact "+(r.impact??"unknown")));
        if (valid && originMode!=="fixture") info.append(readIssue(g,n));
        line.append(info);
        if (valid) {
          const btn=el("button",confirmed?"Undo":"Review","secondary");
          btn.type="button";
          btn.setAttribute("aria-label",(confirmed?"Undo confirmation for ":"Review ")+g.slug+"#"+n);
          btn.dataset.revisit=line.dataset.issue;
          btn.onclick=()=>{
            if (!fresh(g)) return suspendPrevious();
            if (confirmed) {
              g.confirmed.delete(n);
              if (!g.confirmed.size) g.exception=false;
              $("omit").checked=false;
              paintPrevious();
              focusRating(g,n);
            } else {
              ratingTarget={group:g,row:r};
              ratingForm(n,r);
            }
          };
          line.append(btn);
        }
        block.append(line);
      }
      if (live && g.current.claimed===null && g.rows.some(r=>g.current.issues.includes(r.number))) {
        const label=el("label",undefined,"inline"), box=el("input");
        box.type="checkbox"; box.checked=!!g.exception; box.autocomplete="off";
        box.onchange=()=>{g.exception=box.checked;decision();};
        label.append(box,"Include "+g.slug+" despite unknown claims. I checked availability separately.");
        block.append(label);
      }
      list.append(block);
    }
    decision();
    if (Number.isFinite(next)) previousTick=setTimeout(()=>{
      if (!previous) return;
      if (previous.items.some(g=>g.current && !fresh(g))) suspendPrevious();
      else paintPrevious();
    },Math.max(1,next+1));
  }

  function focusRating(g,n) {
    const id=g.slug+"#"+n;
    [...$("previousGroups").querySelectorAll("button")].find(b=>b.dataset.revisit===id)?.focus();
  }

  function keepRating() {
    const {group,row}=ratingTarget;
    if (!previous || !fresh(group) || !$("ownership").checked || !group.current.issues.includes(row.number)) return;
    Object.assign(row,{scope:$("scope").value,effort:$("effort").value,cost:number("cost"),
      need:number("need"),impact:number("impact")});
    group.confirmed.add(row.number);
    $("omit").checked=false;
    $("editor").close();
    ratingTarget=null;
    paintPrevious();
    focusRating(group,row.number);
  }

  function stopPreviousChecks() {
    ++previousRun;
    previousRead?.abort();
    clearTimeout(previousTick);
    if (ratingTarget) {
      $("editor").close();
      ratingTarget=null;
    }
    $("omit").checked=false;
    for (const g of previous?.items || []) {
      g.current=null;
      g.exception=false;
      g.problem="";
    }
  }
  function suspendPrevious() {
    if (!previous) return;
    stopPreviousChecks();
    previous.busy=false;
    previous.message=previous.resume ? "Recheck local listings to return to "+previous.resume+"." :
      "Check local listings again. Only unchanged listings keep your new confirmations.";
    paintPrevious();
    $("previousBody").scrollTop=0;
    if (previous.resume) $("previousCheck").focus();
  }

  async function checkPrevious() {
    if (!previous || previous.busy || document.hidden || queueConflict() || !isLocalStudio()) return;
    stopPreviousChecks();
    const id=previousRun;
    previous.busy=true;
    previous.message="Checking only this studio’s local directory…";
    paintPrevious();
    const task=previousRead=new AbortController();
    const timer=setTimeout(()=>task.abort(),10000);
    const clock={wall:Date.now(),start:performance.now()};
    try {
      const records=await Promise.all(previous.items.map(async g=>{
        try {
          const response=await fetch("/v1/repos/"+g.slug+"/candidates",{...request,signal:task.signal});
          if (!response.ok) return {problem:"No current listing for this project."};
          const data=parseComparison(await response.text());
          shape(data,["schema","slug","issues","asOf","claimed","validFor","discovery"]);
          if (data.slug!==g.slug || data.discovery!==originMode) return {problem:"Wrong project or directory. Nothing matched."};
          failUnless(data.schema===1 && (data.claimed===null || num(data.claimed)) &&
            num(data.validFor,data.claimed===null?3600:120) && data.validFor>0 &&
            typeof data.asOf==="string" && data.asOf.length===20 &&
            new Date(data.asOf).toISOString().replace(".000","")===data.asOf);
          if (data.issues===null) return {problem:"Issue coverage is unknown."};
          failUnless(Array.isArray(data.issues) && data.issues.length<=200 &&
            data.issues.every((n,i,a)=>num(n,9999999999) && n>(a[i-1]||0)));
          const {slug,issues,asOf,claimed,discovery}=data;
          const observed=Date.parse(asOf);
          const lag=originMode==="fixture"?0:clock.wall-observed;
          const ttl=Math.min(120000,data.validFor*1000,3600000-lag);
          failUnless(observed>0 && lag>=0 && ttl>age(clock));
          return {current:{slug,issues,asOf,claimed,discovery},ttl,clock};
        } catch {
          return {problem:"Local listing unavailable, expired or invalid."};
        }
      }));
      if (id!==previousRun || !previous || document.hidden) return;
      previous.items.forEach((g,i)=>{
        const r=records[i];
        if (task.signal.aborted || !r.current || age(clock)>=r.ttl) {
          g.problem=r.problem || "Listing expired. Check again.";
          g.confirmed.clear();
          return;
        }
        const proof=JSON.stringify(r.current);
        if (g.proof && g.proof!==proof) {
          g.changed=true;
          g.confirmed.clear();
        }
        Object.assign(g,r,{proof});
      });
      previous.busy=false;
      previous.message="";
      paintPrevious();
      const waiting=[document.body,$("previous"),$("previousCheck")].includes(document.activeElement);
      if (previous.resume) {
        const row=[...$("previousGroups").querySelectorAll(".previousRow")].find(r=>r.dataset.issue===previous.resume);
        previous.resume=null;
        if (row && waiting) {
          row.scrollIntoView({block:"center"});
          (row.querySelector("button") || row).focus();
        }
      } else if (waiting) $("previousCheck").focus();
    } finally {
      clearTimeout(timer);
    }
  }

  function finishPrevious() {
    stopPreviousChecks();
    previous=null;
    $("previousFile").value="";
    $("previousGroups").replaceChildren();
    $("previous").close();
  }

  $("openPrevious").onclick=()=>{
    if (!originMode || loading || !isLocalStudio() || $("previous").open) return;
    invalidate();
    show("previousStart",true);
    show("previousInfo",false);
    show("previousDecision",false);
    $("choosePrevious").disabled=false;
    text("previousStatus","");
    text("previousKind",originMode==="fixture"?"Sample policies only":"Public project policies only");
    $("previous").showModal();
    $("choosePrevious").focus();
  };
  $("choosePrevious").onclick=()=>$("previousFile").click();
  $("previousFile").onchange=async()=>{
    const [file]=$("previousFile").files;
    $("previousFile").value="";
    if (!$("previous").open || previous || !file) return;
    const revision=++previousRun;
    $("choosePrevious").disabled=true;
    try {
      failUnless(file.size>0 && file.size<=16384);
      const raw=new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer());
      if (revision!==previousRun || !$("previous").open) return;
      previous=previousDraft(raw);
    } catch (e) {
      if (revision!==previousRun) return;
      text("previousStatus",e.message==="wrong-mode" ? "Sample and public policies cannot be mixed. Open a policy for this studio." :
        "Choose an unmodified schema 1 studio export, up to 16 KiB, five projects and 20 ratings.");
      return;
    } finally {
      if (revision===previousRun) $("choosePrevious").disabled=false;
    }
    show("previousStart",false);
    show("previousInfo",true);
    show("previousDecision",true);
    text("previousSteps",originMode==="fixture" ? "Practice reviewing fictional issues. Local lists can’t verify authorship, ownership or changes to issue text." :
      "Read each issue on GitHub, then recheck here to return to it. Verify the owner, permission and issue text yourself.");
    paintPrevious();
    ($("previousCheck").disabled ? $("previousCancel") : $("previousCheck")).focus();
  };
  $("previousCheck").onclick=checkPrevious;
  $("omit").onchange=decision;
  $("previousCancel").onclick=finishPrevious;
  $("previous").oncancel=e=>{e.preventDefault();finishPrevious();};
  $("previousAdd").onclick=()=>{
    if (!previous || !$("previous").open || document.hidden || ratingTarget) return;
    decision();
    if ($("previousAdd").disabled) return;
    const plan=proposedGroups();
    for (const g of previous.items) {
      if (g.confirmed.size && (!fresh(g) || [...g.confirmed].some(n=>!g.current.issues.includes(n))))
        return suspendPrevious();
    }
    finishPrevious();
    queue.push(...plan);
    source=plan[0].source;
    restore(plan[0]);
    $("slug").value=source.slug;
    $("sourceNote").className="";
    text("sourceNote",originMode==="fixture"?"Sample directory. Fictional issues only.":"Local listing · "+source.asOf);
    text("reviewHelp","Only individually confirmed ratings were added. Check the selection again before saving.");
    show("unknownWrap",source.claimed===null);
    $("useQueue").checked=true;
    linked=false;
    $("remaining").value="";
    $("manual").value="";
    renderRows();
    text("queueNotice",count(plan)+" confirmed. Check project order and enter a new balance.");
    $("remaining").focus();
  };
  document.addEventListener("visibilitychange",()=>{if (document.hidden) suspendPrevious();});
  window.addEventListener("pagehide",()=>{if ($("previous").open) finishPrevious();});

  function edit(n) {
    if (!source || !source.issues.includes(n)) return;
    invalidate();
    ratingForm(n,reviews.get(n));
  }

  function showGap() {
    const balance = number("remaining"), cost = number("cost");
    text("costGap",!ratingTarget && balance!==null && cost>balance ?
      fmt(cost-balance)+" tokens over balance. A saved policy can still include this review." : "");
  }

  // Only a new, individually saved review from this listing can seed a blank
  // form. Never use imported ratings, saved queue snapshots or sample defaults.
  const reuse = $("reuseEstimate");
  const estimateFields = ["scope","effort","cost"];
  function canReuse() {
    return !ratingTarget && lastEstimate && reviews.get(lastEstimate.number)===lastEstimate &&
      !reviews.has(editing) && source?.issues.includes(editing) && reviews.size<20;
  }
  reuse.onclick = () => {
    if (!$("editor").open || document.hidden || !canReuse() || reuse.disabled ||
        estimateFields.some(id=>$(id).value)) return;
    for (const id of estimateFields) $(id).value = lastEstimate[id];
    reuse.disabled = true;
    text("estimateFrom","Copied from #"+lastEstimate.number+" · Check below");
    showGap();
    $("consent").checked = false;
    $("consent").focus();
  };
  $("reviewForm").oninput = event => {
    if (ratingTarget) return;
    if (estimateFields.includes(event.target.id)) {
      reuse.disabled = true;
      if (!reuse.hidden) text("estimateFrom","Previous estimate · #"+lastEstimate.number);
      showGap();
    }
    if (event.target!==$("consent")) $("consent").checked = false;
  };

  function ratingForm(n,info) {
    editing = n;
    const previous = ratingTarget;
    show("ownershipLine",!!previous);
    $("ownership").required = !!previous;
    $("ownership").checked = false;
    text("editorTitle", (previous?.group || source).slug+"#"+n);
    text("editorHelp",originMode === "fixture" ? "Fictional issue. Set your own sample ratings." :
      "Review the scope on GitHub first. Only include work you trust and have verified.");
    for (const key of ["scope","effort","cost","need","impact"]) $(key).value = info?.[key] ?? "";
    showGap();
    text("consentIssue","#"+n);
    reuse.hidden = reuse.disabled = Boolean(info || !canReuse());
    text("estimateFrom",reuse.hidden ? "" : "Reuse estimate from #"+lastEstimate.number);
    text("estimateValues",reuse.hidden ? "" : names[lastEstimate.scope]+" · "+lastEstimate.effort+
      " · "+fmt(lastEstimate.cost)+" tokens");
    $("consent").checked = false;
    show("remove",Boolean(info) && !previous);
    if (previous) {
      text("editorHelp",originMode==="fixture" ? "Practice only. Check the fictional issue and adjust the old ratings." :
        "Read this issue on GitHub separately. Check the current owner, scope and availability. The local list contains numbers only.");
      text("ownershipText",originMode==="fixture" ? "I checked the sample owner and permission." :
        "I verified the current owner and permission to work on this issue.");
    }
    $("editor").showModal();
    if (!reuse.hidden) reuse.focus();
  }

  $("reviewForm").onsubmit = event => {
    event.preventDefault();
    if (!$("editor").open || !$("consent").checked) return;
    if (ratingTarget) return keepRating();
    const isNew = !reviews.has(editing);
    if (!source || !source.issues.includes(editing) || (isNew && reviews.size>=20)) return;
    reviews.set(editing, {number:editing, scope:$("scope").value, effort:$("effort").value,
                          cost:number("cost"), need:number("need"), impact:number("impact")});
    if (isNew) lastEstimate = reviews.get(editing);
    else if (lastEstimate?.number===editing) lastEstimate = null;
    $("editor").close();
    renderRows();
  };
  $("remove").onclick = () => {
    if (ratingTarget) return;
    if (lastEstimate?.number===editing) lastEstimate = null;
    reviews.delete(editing);
    $("editor").close();
    renderRows();
  };
  $("cancel").onclick = () => $("editor").close();
  $("editor").onclose = () => {
    if (!$("editor").open) ratingTarget = null;
  };
  $("remaining").oninput = () => { linked=false; renderRows(); };
  $("jump").onclick = () => {
    (queue.length ? $("selectionSet").querySelector(":checked") : $("remaining")).focus();
    $("controls").scrollIntoView({block:"start"});
  };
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
  for (const id of ["strategy","manual"]) $(id).onchange = invalidate;

  function reset() {
    source = original = null;
    lastEstimate = null;
    reviews.clear();
    $("unknown").checked = false;
    show("unknownWrap",false);
    if ($("editor").open) $("editor").close();
    renderRows();
    text("reviewHelp","Load a project already checked in Explore.");
  }

  $("slug").oninput = () => { ++sequence; readTask?.abort(); loading = false; reset(); text("sourceNote",""); };
  $("lookup").onsubmit = event => { event.preventDefault(); load($("slug").value.trim().toLowerCase()); };

  async function load(slug,focus=false) {
    if (changed()) return;
    const revision = ++sequence;
    readTask?.abort();
    const task = readTask = new AbortController();
    const timer = setTimeout(()=>task.abort(),10000);
    const saved = queue[indexOf(slug)];
    loading = true;
    reset();
    $("slug").value = slug;
    $("sourceNote").className = "";
    text("sourceNote","Reading the local directory…");
    try {
      if (!isRepo(slug)) throw Error("invalid");
      const response = await fetch("/v1/repos/"+slug+"/candidates",{...request,signal:task.signal});
      if (!response.ok) throw Error("missing");
      const data = await response.json();
      if (revision !== sequence) return;
      if (data.slug !== slug || data.schema !== 1 || data.discovery !== originMode ||
          !(data.claimed === null || num(data.claimed)) || !num(data.validFor,3600) || data.validFor === 0 ||
          typeof data.asOf !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(data.asOf) ||
          !Number.isFinite(Date.parse(data.asOf)) || task.signal.aborted) throw Error("missing");
      if (data.issues === null) throw Error("incomplete");
      if (!Array.isArray(data.issues) || data.issues.length > 200 ||
          !data.issues.every((n,i,a) => num(n,9999999999) && n > (a[i-1] || 0))) throw Error("missing");
      const {issues,asOf,claimed,discovery} = data;
      source = {slug,issues,asOf,claimed,discovery};
      const sample = originMode === "fixture";
      if (saved && JSON.stringify(saved.source)!==JSON.stringify(source)) stale.add(slug);
      if (saved && !stale.has(slug)) {
        restore(saved);
      } else if (!saved && sample && slug === "example/tools" && issues.includes(2)) {
        reviews.set(2,{number:2,scope:"tests",effort:"large",cost:4000,need:4,impact:4});
      } else if (!saved && sample && slug === "example/core") {
        for (const [number,scope,effort,cost,need,impact] of sampleRows) {
          if (issues.includes(number)) reviews.set(number,{number,scope,effort,cost,need,impact});
        }
      }
      original = draft();
      text("sourceNote",(sample ? "Fictional directory. " : "Directory snapshot "+asOf.replace("T"," ").replace("Z"," UTC")+". ")+
        (claimed === null ? "Claim status unknown." : fmt(claimed)+" claimed issues excluded."));
      show("unknownWrap",claimed === null && issues.length > 0);
      text("reviewHelp", !issues.length ? "No candidate issues. Recheck the repository in Explore after a maintainer labels work." :
        stale.has(slug) ? "Check this listing and update its queue entry. Old reviews are no longer used." :
        (sample ? "Use the fictional reviews or set your own ratings." :
        "Read each issue on GitHub before including it. Review up to 20 issues. Ratings are yours."));
    } catch (error) {
      if (revision !== sequence) return;
      if (saved) stale.add(slug);
      $("sourceNote").className = "warn";
      text("sourceNote",task.signal.aborted ? "Directory timed out. Load the project again." : error.message === "invalid" ? "Enter a repository as owner/name." :
        error.message === "incomplete" ? "Issue coverage is incomplete. Recheck it in Explore." :
        "No current listing. Check the repository URL in Explore first.");
    } finally {
      clearTimeout(timer);
      if (revision === sequence) {
        loading = false;
        renderRows();
        if (focus) (source && !$("addProject").disabled ? $("addProject") : $("slug")).focus();
      }
    }
  }

  const reasons = {
    low_budget:"No tokens remain after your reserve.",
    no_eligible_issue:"No reviewed issue fits this balance and rule.",
    not_offered:"That issue is outside the current allowance or review.",
    unknown_holds:"Confirm unknown claim status separately for each project.",
    mixed_coverage:"Keep projects with unknown claims in a separate queue. One policy would extend that consent to every project.",
    changed:"A listing changed or expired. Load the affected reviews again.",
    oversize:"The combined listings exceed 16 KiB. Remove a project or check it separately.",
    timeout:"The local check timed out. No policy saved. Try again.",
    invalid:"The studio rejected these reviews. Check the entries and queue support.",
    failed:"The preview could not be verified. Check the listing and values."
  };

  // Only export an exact policy for this request. No extra fields, ignored
  // reviews, substituted issue IDs or broader consent can enter a download.
  function checkedResult(data,list,payload) {
    const exact = (obj,keys) => obj && Object.keys(obj).length===keys.length && keys.every(k=>Object.hasOwn(obj,k));
    const same = (a,b) => Array.isArray(a) && a.length===b.length && a.every((v,i)=>v===b[i]);
    const p = data.policy;
    const keys = ["schema","fixture","reviewedAt","expiresAt","trusted","scopes","efforts","issues"];
    if (p && Object.hasOwn(p,"allowUnknownHolds")) keys.push("allowUnknownHolds");
    const unknown = list.every(g=>g.source.claimed===null && g.allowUnknownHolds);
    const rows = new Map(list.flatMap(g=>g.reviewed.map(r=>[g.source.slug+"#"+r.number,r])));
    const values = k => [...new Set([...rows.values()].map(r=>r[k]))].sort();
    const fields = ["scope","effort","need","impact"];
    const matches = (row,more) => exact(row,["id",...fields,...more]) && rows.has(row.id) &&
      fields.every(k=>row[k]===rows.get(row.id)[k]);
    const unique = a => Array.isArray(a) && new Set(a.map(r=>r.id)).size===a.length;
    const agent = payload.mode==="agent";
    return exact(p,keys) && p.schema===1 && p.fixture===(originMode==="fixture") &&
      num(p.reviewedAt) && p.reviewedAt>0 && p.expiresAt===p.reviewedAt+3600 &&
      (p.fixture || (p.reviewedAt<=Date.now()/1000+120 && p.expiresAt>Date.now()/1000)) &&
      (Object.hasOwn(p,"allowUnknownHolds") ? p.allowUnknownHolds===unknown : !unknown) &&
      same(p.trusted,list.map(g=>g.source.slug)) && same(p.scopes,values("scope")) && same(p.efforts,values("effort")) &&
      unique(p.issues) && p.issues.length===rows.size && p.issues.every(r=>
        matches(r,["cost","optIn"]) && r.optIn===true && r.cost===rows.get(r.id).cost) &&
      data.status===(agent?"shortlist":"suggested") && typeof data.more==="boolean" &&
      unique(data.shortlist) && data.shortlist.length>0 && data.shortlist.length<=10 &&
      data.shortlist.every(r=>matches(r,["holdCoverage"]) && rows.get(r.id).cost<=payload.remaining &&
        r.holdCoverage===(unknown?"unknown":"known")) &&
      (agent ? data.selected===null : data.shortlist.some(r=>r.id===data.selected)) &&
      (payload.mode!=="manual" || data.selected===(payload.projects ? payload.choice : payload.source.slug+"#"+payload.choice));
  }
  // Only show estimates after matching the returned policy to the user's reviews.
  function describeChoice(data,remaining) {
    const row = data.policy.issues.find(r=>r.id===data.selected);
    const summary = el("p",names[row.scope]+" · "+row.effort+" · "+fmt(row.cost)+" estimated tokens");
    summary.className = "choiceSummary";
    $("result").append(summary,el("p",fmt(remaining-row.cost)+" tokens left if the estimate holds."));
    if (originMode!=="fixture") {
      const [slug,n] = row.id.split("#");
      $("result").append(issueLink(slug,n,true));
    }
  }
  const age = task => Math.max(Date.now()-task.wall, performance.now()-task.start);
  // Verify the five explanations against the same reviewed inputs, including
  // all qualifying rows beyond the ten returned in an ordinary shortlist.
  const ruleIds = ["trusted-first","greatest-need","smallest-first","biggest-impact","large-only"];
  function checkedRules(data,list,remaining) {
    shape(data,["status","authorized","validFor","rules"]);
    failUnless(data.status==="comparison" && data.authorized===false && num(data.validFor,120) &&
      data.validFor>0 && Array.isArray(data.rules) && data.rules.length===ruleIds.length);
    const reviewed = list.flatMap((project,i)=>project.reviewed.map(row=>({
      ...row, id:project.source.slug+"#"+row.number, priority:i+1
    })));
    const total = reviewed.length;
    failUnless(total>0 && total<=20 && new Set(reviewed.map(r=>r.id)).size===total);
    const sizes = ["small","medium","large"];
    return data.rules.map((rule,i)=>{
      shape(rule,["strategy","selected","cost","left","fits","excluded"]);
      const {strategy,selected,cost,left,fits,excluded} = rule;
      failUnless(strategy===ruleIds[i] && num(fits,total));
      const rating = strategy==="greatest-need" ? "need" : strategy==="biggest-impact" ? "impact" : null;
      const expected = {};
      const eligible = [];
      for (const row of reviewed) {
        const why = row.cost>remaining ? "low_budget" :
          strategy==="large-only" && row.effort!=="large" ? "not_large" :
          rating && row[rating]===null ? "missing_rating" : null;
        if (why) expected[why]=(expected[why]||0)+1;
        else eligible.push(row);
      }
      shape(excluded,Object.keys(expected));
      failUnless(fits===eligible.length && Object.keys(expected).every(k=>excluded[k]===expected[k]));
      const score = row=>rating ? -row[rating] : strategy==="smallest-first" ? sizes.indexOf(row.effort) : 0;
      const pick = eligible.sort((a,b)=>score(a)-score(b) || a.priority-b.priority || a.number-b.number)[0];
      failUnless(pick ? selected===pick.id && cost===pick.cost && left===remaining-cost :
        selected===null && cost===null && left===null);
      return {...rule,pick,label:$("strategy").options[i].text};
    });
  }

  function ruleReason({strategy,pick,excluded},projects) {
    if (!pick) {
      if (excluded.missing_rating) return "No "+(strategy==="greatest-need"?"need":"impact")+" rating within budget";
      if (excluded.not_large) return "No large task within budget";
      return "No estimate within budget";
    }
    switch (strategy) {
      case "greatest-need": return "Highest need · "+pick.need+" of 5";
      case "biggest-impact": return "Highest impact · "+pick.impact+" of 5";
      case "smallest-first": return "Smallest size · "+pick.effort;
      case "large-only": return "Rated large · priority "+pick.priority;
      default: return projects===1 ? "Lowest eligible issue number" : "Project priority "+pick.priority+" of "+projects;
    }
  }

  function showRules(data,list,remaining,revision,clock) {
    const rules = checkedRules(data,list,remaining);
    const total = count(list), deadline = data.validFor*1000;
    const dialog = $("comparison");
    const expire = () => {
      if (revision!==previewId) return;
      dismissComparison();
      text("result","Comparison expired. Compare again for current choices.");
    };
    text("comparisonContext",fmt(remaining)+" tokens available · "+total+(total===1?" review":" reviews")+
      " across "+list.length+(list.length===1?" project":" projects"));
    const any = rules.some(rule=>rule.pick);
    show("ruleResults",any);
    let help = "Use a rule to set the ranking. Check the choice separately before saving a policy.";
    if (!any) {
      const lowest = Math.min(...list.flatMap(group=>group.reviewed.map(row=>row.cost)));
      const gap = lowest-remaining;
      help = (remaining ? "Nothing fits under any of the five rules." : "No tokens remain after reserve.")+
        " The lowest estimate is "+fmt(lowest)+(lowest===1?" token":" tokens")+
        ", "+fmt(gap)+" above your balance. Review the estimates or wait for more allowance.";
    }
    text("comparisonHelp",help+(list[0].source.claimed===null?" Claim status is unknown. Confirm availability.":""));
    const rows = document.createDocumentFragment();
    for (const rule of any ? rules : []) {
      const item = el("li",undefined,"ruleGrid");
      const title = el("div");
      title.append(el("strong",rule.label),el("small",rule.fits+" of "+total+" fit"));
      const choice = el("div");
      choice.append(el("strong",rule.selected ?? "No match"),el("small",ruleReason(rule,list.length)));
      item.append(title,choice);
      if (rule.pick) {
        choice.id="pick-"+rule.strategy;
        const tokens = el("div",undefined,"ruleCost");
        tokens.id="cost-"+rule.strategy;
        const labels = el("div");
        labels.append(el("strong",fmt(rule.cost)+" est."),el("span",fmt(rule.left)+" left"));
        const meter = el("meter");
        meter.max=remaining;
        meter.value=rule.cost;
        meter.setAttribute("aria-label","Estimated tokens out of available balance");
        tokens.append(labels,meter);
        const apply = el("button","Use this rule","secondary");
        apply.type="button";
        apply.setAttribute("aria-label","Use this rule · "+rule.label);
        apply.setAttribute("aria-describedby",choice.id+" "+tokens.id);
        apply.onclick = () => {
          if (!dialog.open || revision!==previewId || pauseWork()) return;
          if (document.hidden || $("planPane").hidden || age(clock)>=deadline ||
              number("remaining")!==remaining) { expire(); return; }
          $("picker").value="auto";
          $("strategy").value=rule.strategy;
          $("picker").onchange();
          text("result","Ranking set. Check the choice to see a fresh preview.");
          $("preview").focus();
        };
        item.append(tokens,apply);
      } else {
        item.classList.add("noMatch");
        const reasons = rule.excluded, notes = [];
        if (reasons.low_budget) notes.push(reasons.low_budget+" over budget");
        if (reasons.not_large) notes.push(reasons.not_large+" below large size");
        if (reasons.missing_rating) notes.push(reasons.missing_rating+" missing a rating");
        item.append(el("span",notes.join(" · "),"ruleExclusions"));
      }
      rows.append(item);
    }
    const left = deadline-age(clock);
    if (left<=0) { expire(); return; }
    $("ruleRows").replaceChildren(rows);
    text("result","");
    dialog.showModal();
    dialog.scrollTop=0;
    expiry=setTimeout(expire,left);
  }

  function dismissComparison() {
    invalidate();
    $("compare").focus();
  }
  $("closeComparison").onclick = dismissComparison;
  $("comparison").oncancel = event => { event.preventDefault(); dismissComparison(); };

  function parseComparison(raw) {
    // Reject duplicate keys and values that only round to integers in JS.
    failUnless(raw.length<=16384);
    let keys=0;
    const data=JSON.parse(raw,(_,value)=>{
      if (value && typeof value==="object" && !Array.isArray(value)) keys+=Object.keys(value).length;
      return value;
    });
    const syntax=raw.replace(/"(?:[^"\\]|\\.)*"/g," ");
    failUnless(syntax.split(":").length===keys+1 && !/\d[.eE]/.test(syntax));
    return data;
  }

  // At most ten verified choices. A missing rating makes that total unknown.
  function fitTotals(rows) {
    const sum = field => rows.reduce((n,row)=>n+row[field],0);
    const points = field => rows.length && rows.every(r=>r[field]!==null) ? sum(field) : null;
    return {rows,cost:sum("cost"),count:rows.length,impact:points("impact"),need:points("need")};
  }

  function fitPlans(rows,budget) {
    const best = {count:null,impact:null,need:null,large:null};
    function visit(i,chosen,cost) {
      if (cost>budget) return;
      if (i<rows.length) {
        // Include earlier issues first. Equal scores and costs keep trust order.
        visit(i+1,chosen.concat(rows[i]),cost+rows[i].cost);
        visit(i+1,chosen,cost);
        return;
      }
      if (!chosen.length) return;
      const plan = fitTotals(chosen);
      for (const key of ["count","impact","need"]) {
        const prev = best[key];
        if (plan[key]!==null && (!prev || plan[key]>prev[key] ||
            (plan[key]===prev[key] && cost<prev.cost))) best[key]=plan;
      }
      if (chosen.length===1 && chosen[0].effort==="large" &&
          (!best.large || cost<best.large.cost)) best.large=plan;
    }
    if (rows.length<=10) visit(0,[],0);
    return best;
  }

  function clearFits() {
    for (const id of ["fitOptions","fitTotals","fitRows","fitScope","fitClaims"]) $(id).replaceChildren();
  }
  $("fits").onclose = () => { if (!$("fits").open) clearFits(); };
  $("closeFits").onclick = () => $("fits").close();

  function offerFits(data,list,budget,fresh) {
    const local = new Map(list.flatMap(g=>g.reviewed.map(r=>[g.source.slug+"#"+r.number,r])));
    const rows = data.shortlist.map(({id})=>({...local.get(id),id}));
    const dialog = $("fits"), open = el("button","Compare combinations →");
    open.id="showFits";
    open.type="button";
    open.setAttribute("aria-haspopup","dialog");
    open.setAttribute("aria-controls","fits");
    $("result").append(open);
    const unknown = data.shortlist.some(r=>r.holdCoverage==="unknown");
    const goals = {count:"Most issues",impact:"Top impact",need:"Top need",large:"One large"};

    // Every interaction rechecks the original snapshot, even with throttled timers.
    function valid() {
      if (!open.isConnected) return false;
      if (!document.hidden && !$("planPane").hidden && fresh() && !pauseWork()) return true;
      if (open.isConnected) {
        invalidate();
        text("result","Shortlist changed or expired. Preview again.");
      }
      return false;
    }
    open.onclick = () => {
      if (!valid()) return;
      const best = fitPlans(rows,budget);
      text("fitScope",fmt(budget)+" tokens · "+(data.more ?
        "Only the first 10 of "+(count(list)-(data.excluded.low_budget||0))+" eligible issues" :
        rows.length+" shortlisted issues"));
      text("fitClaims",unknown ? "Claims unknown. Confirm availability separately." : "");
      const controls = new Map(), entries = [];
      function paint(key) {
        const plan = key ? best[key] : fitTotals(entries.filter(e=>e.box.checked).map(e=>e.row));
        const left = budget-plan.cost;
        for (const [goal,button] of controls) button.setAttribute("aria-pressed",String(goal===key));
        for (const {row,box,pick} of entries) {
          box.checked = plan.rows.includes(row);
          pick.disabled = !box.checked || left<0;
        }
        // Bring a preset into view, but never move a checkbox during manual edits.
        if (key) {
          const ordered = entries.slice().sort((a,b)=>Number(b.box.checked)-Number(a.box.checked));
          $("fitRows").replaceChildren(...ordered.map(e=>e.li));
        }
        const stats = el("div"), meter = el("progress");
        for (const [n,label] of [[plan.count,plan.count===1?"issue":"issues"],[plan.cost,"estimated"],
                                  [Math.abs(left),left<0?"over":"left"]]) {
          const cell = el("div");
          cell.append(el("strong",fmt(n))," ",el("span",label));
          stats.append(cell);
        }
        meter.max = budget;
        meter.value = Math.min(budget,plan.cost);
        meter.setAttribute("aria-hidden","true");
        $("fitTotals").classList.toggle("over",left<0);
        $("fitTotals").replaceChildren(stats,meter,el("p",
          (key ? goals[key] : "Your mix")+" · Impact "+(plan.impact??"unknown")+" · Need "+(plan.need??"unknown")));
      }
      $("fitOptions").replaceChildren();
      for (const [key,label] of Object.entries(goals)) {
        const plan = best[key], button = el("button",label);
        button.type="button";
        button.disabled=!plan;
        const value = !plan ? (key==="large" ? "None shown" : "No ratings") :
          (key==="large" ? "" : plan[key]+(key==="count" ? "" : " pts")+" · ")+fmt(budget-plan.cost)+" left";
        button.append(" ",el("span",value));
        button.onclick=()=>{ if (valid()) paint(key); };
        controls.set(key,button);
        $("fitOptions").append(button);
      }
      for (const row of rows) {
        const li = el("li"), label = el("label"), box = el("input"), info = el("span");
        box.type="checkbox";
        box.autocomplete="off";
        box.onchange=()=>{ if (valid()) paint(); };
        const detail = el("small",names[row.scope]+" · "+row.effort+" · "+fmt(row.cost)+" tokens");
        detail.append(el("span","Impact "+(row.impact??"–")+" · Need "+(row.need??"–")));
        info.append(el("strong",row.id),detail);
        label.append(box,info);
        const pick = el("button","Pick");
        pick.type="button";
        pick.setAttribute("aria-label","Pick "+row.id+" for a fresh check");
        pick.onclick = () => {
          if (!dialog.open || !valid() || pick.disabled) return;
          // Stage one choice only. The user must still press Check choice.
          const value = queued() ? row.id : String(row.number);
          $("manual").value=value;
          if ($("manual").value!==value) return invalidate();
          $("picker").value="manual";
          $("picker").onchange();
          text("result",row.id+" · Use Check choice for a fresh preview."+(unknown ? " Claims unknown." : ""));
          $("preview").focus();
        };
        entries.push({row,box,pick,li});
        li.append(label,pick);
      }
      paint("count");
      dialog.showModal();
      dialog.scrollTop=0;
    };
  }

  async function preview(action="preview",ticket=null,id=null) {
    const comparing = action==="compare", saving = action==="save", replying = action==="reply";
    const before = policy;
    invalidate();
    if ($("previous").open || $(comparing?"compare":"preview").disabled || document.hidden || $("planPane").hidden) return;
    const revision = previewId, mode = comparing ? "compare" : replying ? "manual" : $("picker").value;
    const list = groups().slice();
    // Only the matched local ID goes back to the studio for a full manual check.
    const current = () => JSON.stringify({...(queued() ? {projects:groups()} : groups()[0]),
      remaining:number("remaining"), mode:$("picker").value, strategy:null, choice:null});
    if (replying && (current()!==ticket.body || ticket.left()<=0)) {
      text("result","The offer changed or expired. Preview again.");
      return;
    }
    const payload = {...(queued() ? {projects:list} : list[0]),
      remaining:number("remaining"), mode, strategy:mode==="auto" ? $("strategy").value : null,
      choice:replying ? (queued() ? id : Number(id.split("#")[1])) :
        mode==="manual" ? (queued() ? $("manual").value : Number($("manual").value)) : null};
    const body = JSON.stringify(payload);
    if (new TextEncoder().encode(body).length>16384) { text("result",reasons.oversize); return; }
    $("preview").disabled = true;
    if (comparing) $("compare").disabled = true;
    text("result",comparing ? "Comparing five rules…" : "Rechecking candidates…");
    if (replying) {
      const cancel = el("button","Cancel check");
      cancel.type="button";
      cancel.onclick=()=>{ invalidate(); $("preview").focus(); };
      $("result").append(el("br"),cancel);
      cancel.focus();
    }
    const task = checkTask = new AbortController();
    const timer = setTimeout(()=>task.abort(),10000);
    const clock = {wall:Date.now(),start:performance.now()};
    try {
      const response = await fetch("/studio/preview",{...request,method:"POST",signal:task.signal,
        headers:{"Content-Type":"application/json"}, body});
      if (revision!==previewId || pauseWork()) return;
      if (response.status===409) {
        for (const g of list) if (indexOf(g.source.slug)>=0) stale.add(g.source.slug);
        if (list.some(g=>g.source.slug===source?.slug)) reset();
        else { updateQueue(); invalidate(); }
        text("result",reasons.changed);
        return;
      }
      if (response.status===413 || response.status===400) {
        text("result",response.status===413 ? reasons.oversize : reasons.invalid);
        return;
      }
      const data = comparing || mode==="agent" || replying ? parseComparison(await response.text()) : await response.json();
      if (revision!==previewId || pauseWork() || document.hidden || $("planPane").hidden) return;
      if (!response.ok || data.authorized!==false || task.signal.aborted || age(clock)>=10000) throw Error();
      if (comparing) {
        failUnless(response.status===200 && number("remaining")===payload.remaining);
        if (data.status==="held") {
          shape(data,["status","authorized","reason"]);
          failUnless(["mixed_coverage","unknown_holds"].includes(data.reason));
          text("result",reasons[data.reason]);
        } else if (list.some(g=>g.source.claimed===null) && list.some(g=>g.source.claimed!==null)) {
          text("result",reasons.mixed_coverage);
        } else showRules(data,list,payload.remaining,revision,clock);
        return;
      }
      if (list.some(g=>g.source.claimed===null) && list.some(g=>g.source.claimed!==null)) {
        text("result",reasons.mixed_coverage);
        return;
      }
      if (data.status==="held") {
        text("result",Object.hasOwn(reasons,data.reason) ? reasons[data.reason] : reasons.failed);
        return;
      }
      const left = data.validFor*1000-age(clock);
      if (!num(data.validFor,120) || left<=0 || !checkedResult(data,list,payload)) throw Error();
      if (replying || mode==="agent") {
        failUnless(response.status===200 && current()===(replying ? ticket.body : body));
        const evidence = chatEvidence(data,list,payload.remaining,replying);
        if (replying) {
          const remaining = Math.min(left,ticket.left());
          if (data.selected!==id || evidence!==ticket.evidence || remaining<=0 ||
              data.policy.reviewedAt<ticket.reviewedAt) {
            text("result","The offer changed or expired. Preview again.");
            return;
          }
          $("result").replaceChildren(el("strong","Chat suggestion · "+id));
          describeChoice(data,payload.remaining);
          if (list[0].source.claimed===null) $("result").append(el("p","Claim status unknown. Confirm availability."));
          $("result").append(el("p","Rechecked locally. Review it yourself. No permission granted or work started."));
          $("result").focus();
          const expire = () => {
            if (revision!==previewId) return;
            const ms = Math.min(ticket.left(),data.validFor*1000-age(clock));
            if (ms>0) expiry=setTimeout(expire,Math.min(ms,1000));
            else {invalidate(); text("result","Suggestion expired. Preview again.");}
          };
          expire();
          return;
        }
        if (!saving) chat.offer({body,evidence,reviewedAt:data.policy.reviewedAt,left:()=>Date.now()<clock.wall ? 0 :
          Math.min(data.validFor*1000-age(clock),guardLeft())},data.shortlist);
      }
      const signature = JSON.stringify([body,data.selected,data.shortlist.map(r=>r.id),data.more]);
      if (saving && (!before || before.signature!==signature || age(before)>=before.ttl)) {
        text("result","The preview changed or expired. Preview again before saving.");
        return;
      }
      expiry = setTimeout(() => { invalidate(); text("result","Preview expired. Check again."); },left);
      const selected = data.selected;
      const title = selected || data.shortlist.length + (data.more ? " of the eligible issues" : data.shortlist.length === 1 ? " choice for your agent" : " choices for your agent");
      $("result").replaceChildren(el("strong",title));
      if (selected) describeChoice(data,payload.remaining);
      else {
        if (mode==="agent" && data.shortlist.length>1)
          offerFits(data,list,payload.remaining,()=>revision===previewId && current()===body &&
            Date.now()>=clock.wall && age(clock)<data.validFor*1000);
        const options = el("ol");
        for (const row of data.shortlist) options.append(el("li",row.id+" · "+row.scope+" · "+row.effort));
        $("result").append(options);
      }
      $("result").append(el("p",list[0].source.claimed===null ? "Unknown claims. Confirm availability." :
        mode==="agent" ? "Choose with a chat or save the policy for your host." :
        mode==="auto" ? "Ranked by "+$("strategy").selectedOptions[0].text.toLowerCase()+"." : "You chose this issue. No work started."));
      policy = {...clock,signature,ttl:data.validFor*1000};
      text("download",data.policy.fixture ? "Save sample policy" : "Save private policy");
      const total = count(list);
      text("saveNote",(total===1 ? "Includes one review. " : "Includes all "+total+" reviews"+
        (selected || data.shortlist.length<total ? ", even those outside this choice. " : ". "))+(data.policy.fixture ?
        "Fictional clock. Cannot be used on a public listing." : "Valid for one hour. Choose a private folder."));
      show("downloads",true);
      if (saving && !pauseWork()) downloadJson(data.policy,data.policy.fixture ? "example-approvals.json" : "approvals.json");
    } catch {
      if (revision===previewId) text("result",task.signal.aborted ? reasons.timeout : reasons.failed);
    } finally {
      clearTimeout(timer);
      if (revision===previewId && !pauseWork()) {
        $("compare").disabled = false;
        $("preview").disabled = $("picker").value==="manual" && !$("manual").value;
      }
    }
  }
  $("compare").onclick = () => preview("compare");
  $("preview").onclick = () => preview();
  $("download").onclick = () => {
    if (!policy || age(policy)>=policy.ttl) { invalidate(); text("result","Preview expired. Check again."); return; }
    preview("save");
  };


  function downloadJson(value,filename) {
    const uri = URL.createObjectURL(new Blob([JSON.stringify(value,null,2)+"\n"],{type:"application/json"}));
    const a = el("a");
    a.href = uri;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(uri),3000);
  }
  document.addEventListener("visibilitychange",() => { if (document.hidden) invalidate(true); });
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
    const {runs,first,last} = row;
    const date = v => typeof v === "string" && v.length===20 && new Date(v).toISOString().replace(".000","")===v;
    failUnless(num(runs) && (runs ? date(first) && date(last) && first <= last : first === null && last === null));
    shape(row.counts,countFields);
    checkCounters(row,true);
  }
  function checkCounters({runs,known,coverage,counts},hasTotals) {
    for (const group of [known,coverage]) shape(group,countFields);
    for (const key of countFields) {
      failUnless(num(known[key]) && num(coverage[key],runs) && (coverage[key] || !known[key]));
      if (hasTotals) failUnless(counts[key] === (coverage[key] === runs ? known[key] : null));
    }
    failUnless(["input","output","total"].every(k => coverage[k]===runs));
    failUnless(known.input+known.output===known.total && known.reasoning<=known.output &&
      known.cached+known.cache_write<=known.input);
  }
  function validateAttribution(data) {
    failUnless(data.whole_ledger && Array.isArray(data.by_issue) && data.by_issue.length<=250);
    const partitions = data.by_model.map(()=>new Map());
    for (const part of data.by_issue) {
      shape(part,["issue","group","runs","known","coverage"]);
      failUnless(num(part.group,data.by_model.length-1) && num(part.runs) && part.runs>0);
      if (part.issue!==null) {
        failUnless(typeof part.issue==="string" && part.issue.length<=151);
        const pair = part.issue.split("#");
        failUnless(pair.length===2 && isRepo(pair[0]) && /^[1-9][0-9]{0,9}$/.test(pair[1]));
      }
      const parts = partitions[part.group];
      failUnless(!parts.has(part.issue));
      checkCounters(part,false);
      parts.set(part.issue,part);
    }
    // Reconcile each model group separately. Matching the grand total alone can hide a swap.
    partitions.forEach((parts,i)=>{
      const group = data.by_model[i];
      const rows = [...parts.values()];
      const sum = fn=>rows.reduce((n,row)=>n+fn(row),0);
      failUnless(sum(r=>r.runs)===group.runs);
      for (const property of ["known","coverage"]) for (const key of countFields) {
        failUnless(sum(r=>r[property][key])===group[property][key]);
      }
    });
  }
  function validate(raw) {
    failUnless(raw.length <= 131072);
    let keys=0;
    const data = JSON.parse(raw.replace(/^\uFEFF/,""),(key,value) => {
      if (value && typeof value==="object" && !Array.isArray(value)) keys+=Object.keys(value).length;
      return value;
    });
    // Compare the original key count with the parsed one to catch duplicates.
    // Report numbers are integers. Decimal or exponent spellings can round to
    // integers in JavaScript even when the ledger would reject them.
    const outside = raw.replace(/"(?:[^"\\]|\\.)*"/g," ");
    failUnless(outside.split(":").length===keys+1 && !/\d[.eE]/.test(outside));
    const attributed = Object.hasOwn(data,"by_issue");
    shape(data,[...groupFields,"schema","advisory","whole_ledger","budget","reserved","remaining","over_by","by_model",
      ...(attributed?["by_issue"]:[])]);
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
    if (attributed) validateAttribution(data);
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
  // View only. Never change the imported groups, the balance or the set of covered records.
  const usageSources = {"codex-cli":"Codex CLI","codex-app":"Codex app",
    "openai-responses":"OpenAI Responses","anthropic-messages":"Anthropic Messages"};
  const usageNames = {model:"Model",source:"Source",effort:"Effort",project:"Project",issue:"Issue"};
  const recordCount = n => fmt(n)+(n===1?" record":" records");
  function usageName(row, key) {
    if (key==="source") return usageSources[row.source];
    if (key==="model") return row.model;
    if (key==="project") return row.project;
    if (key==="issue") return "#"+row.issue;
    return row.effort ? row.effort[0].toUpperCase()+row.effort.slice(1) : "Unknown";
  }

  function measured(row, key) {
    const covered = row.coverage[key], all = row.runs;
    if (!all) return ["0","No records"];
    if (covered===all) return [fmt(row.known[key]),all===1 ? "1 of 1 record" : "All "+recordCount(all)];
    return [covered ? fmt(row.known[key])+" known" : "Unknown",
      fmt(covered)+" of "+recordCount(all)+(covered?" · total unknown":"")];
  }

  function usageGroups(rows, key) {
    const groups = new Map();
    for (const row of rows) {
      const title = usageName(row,key);
      if (!groups.has(title)) groups.set(title,{title,rows:[],runs:0,known:{},coverage:{}});
      const group = groups.get(title);
      group.rows.push(row);
      group.runs+=row.runs;
      for (const field of countFields) for (const property of ["known","coverage"]) {
        group[property][field]=(group[property][field]??0)+row[property][field];
      }
    }
    return [...groups.values()].sort((a,b)=>b.known.total-a.known.total ||
      (a.title<b.title ? -1 : a.title>b.title ? 1 : 0));
  }

  function usageShare(total, used) {
    const percent = used ? 100*total/used : 0;
    const label = !used ? "No share" : !total ? "0%" : total===used ? "100%" :
      percent<0.1 ? "<0.1%" : percent>99.9 ? ">99.9%" : fmt(Math.round(percent*10)/10)+"%";
    const cell = el("span",undefined,"usageShare");
    const bar = document.createElementNS("http://www.w3.org/2000/svg","svg");
    const fill = document.createElementNS(bar.namespaceURI,"rect");
    bar.setAttribute("viewBox","0 0 100 1");
    bar.setAttribute("preserveAspectRatio","none");
    bar.setAttribute("aria-hidden","true");
    fill.setAttribute("width",String(percent));
    fill.setAttribute("height","1");
    bar.append(fill);
    cell.append(bar,el("span",label));
    return cell;
  }

  let projectView = null;

  function openProject(group) {
    projectView = {title:group.title, filter:$("usageFilter").value};
    resetUsageFilter();
    $("allProjects").focus();
  }

  $("allProjects").onclick = () => {
    const {title,filter} = projectView;
    projectView=null;
    $("usageFilter").value=filter;
    renderUsage();
    const buttons = $("groups").querySelectorAll(".usageProject");
    [...buttons].find(btn=>btn.querySelector("strong").textContent===title)?.focus();
  };

  function projectRows() {
    return report.by_issue.map(part=>{
      const {model,source,effort} = report.by_model[part.group];
      const [project,issue] = part.issue===null ? ["Unattributed",null] : part.issue.split("#");
      return {...part,project,issue,model,source,effort};
    });
  }

  function projectButton(group,line,identity) {
    const issues = usageGroups(group.rows,"issue");
    const top = issues[0];
    const leaders = issues.filter(g=>g.known.total===top.known.total);
    const count = issues.length+(issues.length===1?" issue":" issues");
    const note = leaders.length>1 ? leaders.length+" tied for first" : "Top "+top.title+" · "+fmt(top.known.total)+" tokens";
    identity.lastChild.textContent = (issues.length===1 ? "Issue "+top.title : count)+" · "+recordCount(group.runs);
    if (issues.length>1 && top.known.total) identity.append(el("small",note,"usageTop"));
    line.type="button";
    line.classList.add("usageProject");
    const description = issues.length===1 ? "View issue "+top.title : "View "+count+(top.known.total?". "+note:"");
    line.setAttribute("aria-label",line.getAttribute("aria-label")+". "+description);
    line.onclick=()=>openProject(group);
    return line;
  }

  function usageRow(group, rank, used, key) {
    const project = key==="project" && group.title!=="Unattributed";
    const row = el("details",undefined,"usageRow");
    const line = el(project ? "button" : "summary",undefined,"usageLine");
    const identity = el("span",undefined,"usageName");
    identity.append(el("strong",group.title),el("small",recordCount(group.runs)));
    const {total,input,output} = group.known;
    const share = usageShare(total,used);
    line.setAttribute("aria-label",rank+". "+group.title+", "+recordCount(group.runs)+", "+
      fmt(total)+" tokens, "+(used ? share.textContent+" of tokens used" : "no tokens used")+
      ", "+fmt(input)+" input, "+fmt(output)+" output");
    line.append(el("span",fmt(rank)),identity,share,el("span",fmt(input),"usageIO"),
      el("span",fmt(output),"usageIO"),el("strong",fmt(total)));
    if (project) return projectButton(group,line,identity);
    row.append(line);
    const panel = el("div",undefined,"usageDetail");
    for (const [key,label] of [["cached","Cache reads"],["cache_write","Cache writes"],["reasoning","Reasoning"]]) {
      const [value,coverage] = measured(group,key);
      const detail = el("div");
      detail.append(el("strong",label+" · "+value),el("small",coverage));
      panel.append(detail);
    }
    const list = el("ul");
    for (const item of group.rows.sort((a,b)=>b.known.total-a.known.total)) {
      const entry = el("li");
      entry.append(el("span",item.model+" · "+usageName(item,"source")+" · Effort "+usageName(item,"effort").toLowerCase()),el("span",fmt(item.known.input)+" in + "+
        fmt(item.known.output)+" out = "+fmt(item.known.total)+" tokens"));
      list.append(entry);
    }
    panel.append(list);
    row.append(panel);
    return row;
  }

  function renderUsage() {
    if (!report) return;
    const key = projectView ? "issue" : $("usageBy").querySelector(":checked").value;
    const privateView = key==="project" || key==="issue";
    show("usageExample",!!report.by_issue && example && !privateView);
    const selected = privateView ? projectRows() : report.by_model;
    const items = projectView ? selected.filter(row=>row.project===projectView.title) : selected;
    show("projectPath",!!projectView);
    text("projectName",projectView?.title ?? "");
    text("projectTotal",projectView ? fmt(items.reduce((n,row)=>n+row.known.total,0))+" tokens · "+
      recordCount(items.reduce((n,row)=>n+row.runs,0)) : "");
    const filter = $("usageFilter"), term = filter.value.trim().toLowerCase();
    const label = usageNames[key], plural = key==="effort"?"effort levels":key+"s";
    filter.maxLength = key==="project" ? 140 : 96;
    filter.placeholder = "Filter "+plural;
    filter.setAttribute("aria-label",filter.placeholder);
    show("usageClear",!!filter.value);
    const groups = usageGroups(items,key);
    const rows = document.createDocumentFragment();
    let shown = 0;
    groups.forEach((group,index)=>{
      if (!group.title.toLowerCase().includes(term)) return;
      rows.append(usageRow(group,index+1,report.known.total,key));
      shown++;
    });
    show("usageTools",!!report.runs);
    show("usageHint",!!shown);
    let message;
    if (!report.runs) message = "No records in this report.";
    else if (!shown) message = "No matching "+plural+". Clear the filter to see all groups.";
    else if (term) message = "Showing "+shown+" of "+groups.length+". Ranks, shares and balance still use the full report.";
    else if (!report.known.total) message = "These records reported zero tokens. There is no share to compare.";
    else if (key==="project") {
      const unassigned=groups.find(g=>g.title==="Unattributed");
      const n=groups.length-Number(!!unassigned);
      message=(n===0 ? "No project attribution." : n+(n===1?" project.":" projects."))+
        (unassigned ? " "+fmt(unassigned.known.total)+" tokens without an issue." : " All records have an issue.")+
        (n ? " Select a project to see its issues." : "");
    }
    else if (key==="issue") message=groups.length+(groups.length===1?" issue":" issues")+" · Open an issue for model and effort details.";
    else if (key==="effort") message = "Effort is the configured setting. Unknown means no setting was reported.";
    else if (groups.length===1) message = "All reported tokens came from one "+key+".";
    else {
      const [first,next] = groups;
      const difference = first.known.total-next.known.total;
      message = difference ? first.title+" used "+fmt(difference)+(difference===1?" more token than ":" more tokens than ")+next.title+"." :
        "The top "+plural+" are tied at "+fmt(first.known.total)+" tokens each.";
    }
    text("usageStatus",message);
    const header = el("div",undefined,"usageLine usageColumns");
    header.setAttribute("aria-hidden","true");
    for (const title of ["#",label,"Share of use","Input","Output","Tokens ↓"]) {
      header.append(el("span",title,["Input","Output"].includes(title)?"usageIO":""));
    }
    $("groups").replaceChildren();
    if (shown) $("groups").append(header,rows);
  }

  function resetUsageFilter() {
    $("usageFilter").value="";
    renderUsage();
  }
  $("usageBy").onchange = () => { projectView=null; resetUsageFilter(); };
  $("usageFilter").oninput = renderUsage;
  $("usageClear").onclick = () => { resetUsageFilter(); $("usageFilter").focus(); };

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
      const [value,coverage] = measured(data,key);
      box.append(el("dt",label),el("dd",value),el("small",coverage));
      $("metrics").append(box);
    }
    show("projectOption",!!data.by_issue);
    $("projectOption").querySelector("input").disabled=!data.by_issue;
    show("usagePrivate",!!data.by_issue && !example);
    text("runs",recordCount(data.runs)+" · "+fmt(data.known.total)+" tokens");
    renderUsage();
  }
  function clearReport() {
    report=null;
    balance=null;
    clearLimits();
    $("metrics").replaceChildren();
    $("groups").replaceChildren();
    $("usageBy").querySelector('[value="model"]').checked=true;
    projectView=null;
    show("projectPath",false);
    show("projectOption",false);
    $("projectOption").querySelector("input").disabled=true;
    show("usagePrivate",false);
    show("usageExample",false);
    text("projectName","");
    text("projectTotal","");
    $("usageFilter").value="";
    $("applyBudget").disabled=true;
    for (const id of ["runs","usageStatus","balance","balanceNote","spent","saved","free"]) text(id,"");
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
        raw=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer());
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
  for (const key of ["budget","reserve"]) $(key).oninput = () => { unlink(); calculate(); limitsEdited(); };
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
  // Readings stay local. Changing a ceiling, navigating or confirming again
  // must never make an old reading new. Neither clock can extend its life.
  const readings = new Map();
  let guarding = false, confirmed, guardTimer;
  function checkLimits() {
    const now = Date.now(), scope = $("windows").value;
    const signature = [fileRevision,number("budget"),number("reserve"),scope];
    let left = Infinity, stop = "", refresh = "";
    for (const name of windows) {
      if (scope!=="both" && scope!==name) continue;
      const label = $(name+"Row").querySelector("legend").textContent;
      const used = number(name+"Used"), ceiling = number(name+"Ceiling"), reset = number(name+"Reset");
      signature.push(used,ceiling,reset);
      if (used===null || ceiling===null || reset===null || !Number.isSafeInteger(reset/1000))
        stop ||= "Complete the "+name+" limit.";
      else if (reset<=now) stop ||= label+" reset passed.";
      else if (used>=ceiling) stop ||= label+" limit reached.";
      const reading = readings.get(name);
      const ms = reading && now>=reading.wall && reading.used===used && reading.reset===reset ?
        Math.min(reset-now,Math.min(120000,reset-reading.wall)-age(reading)) : 0;
      if (reading && (now<reading.wall || (reading.reset!==null && ms<=0))) readings.delete(name);
      if (ms<=0) refresh ||= "Re-enter "+name+" usage.";
      left = Math.min(left,ms);
    }
    if (!Number.isFinite(left)) stop = "Select a limit.";
    const issue = !originMode || !report?.whole_ledger || !num(balance,10000000) ||
      (example && originMode!=="fixture") ? "Open a complete summary and set a budget in Usage." :
      !balance ? "No tokens left after reserve." : stop || refresh;
    return {signature:JSON.stringify(signature),issue,left,stop};
  }
  function hold(state) {
    if (state.issue) return state.issue;
    if (confirmed!==state.signature) return "Confirm changes in Limits.";
    if (number("remaining")>balance) return "Above the Usage balance.";
    return "";
  }
  function guardLeft() {
    if (!guarding) return Infinity;
    const state = checkLimits();
    return hold(state) ? 0 : state.left;
  }
  function pauseWork() {
    if (guardLeft()>0) return false;
    const modal = $("comparison").open || $("chat").open;
    invalidate();
    if (modal && !document.hidden && !$("planPane").hidden) $("checkLink").focus();
    return true;
  }
  function renderGuard() {
    clearTimeout(guardTimer);
    const state = checkLimits();
    const reason = guarding && hold(state);
    if (state.issue || state.signature!==confirmed) confirmed = null;
    const warning = !guarding && report && (originMode==="fixture" || !example) && state.stop;
    const status = !guarding ? "" : reason ? "Paused · "+reason :
      (example ? "Sample" : "Manual")+" check expires "+
      new Date(Date.now()+state.left).toISOString().slice(11,19)+" UTC";
    text("checkStatus",guarding ? status : "Tokens only · Limits off"+(warning ? ". "+warning : ""));
    $("checkStatus").classList.toggle("warn",Boolean(reason || warning));
    text("checkLink",guarding ? "Review limits →" : "Check limits →");
    text("guardNote",status);
    $("guardNote").classList.toggle("warn",Boolean(reason));
    show("useLimits",guarding);
    $("useLimits").disabled = Boolean(state.issue);
    if (guarding && !state.issue) guardTimer = setTimeout(() => {
      if (!pauseWork()) renderGuard();
      if (!$("limitsPane").hidden) renderLimits();
    },Math.ceil(state.left));
    return Boolean(reason);
  }
  function limitsEdited() {
    confirmed = null;
    limitsChanged();
    invalidate();
  }
  $("guardWork").onchange = () => {
    guarding = $("guardWork").checked;
    confirmed = guarding ? checkLimits().signature : null;
    invalidate();
    renderLimits();
  };
  $("useLimits").onclick = () => {
    const state = checkLimits();
    if (!guarding || state.issue || document.hidden) return invalidate();
    confirmed = state.signature;
    $("applyBudget").click();
  };
  function record(name) {
    readings.set(name,{wall:Date.now(),start:performance.now(),
      used:number(name+"Used"),reset:number(name+"Reset")});
  }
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
    readings.clear();
    $("windows").value = sample ? "both" : "weekly";
    for (const name of windows) {
      const weekly = name==="weekly";
      $(name+"Used").value = sample ? (weekly ? 61 : 48) : "";
      $(name+"Ceiling").value = sample ? (weekly ? 65 : 55) : "";
      $(name+"Reset").value = sample ?
        new Date(Date.now()+(weekly ? 42 : 97)*60000).toISOString().slice(0,19) : "";
      if (sample) record(name);
    }
    limitsEdited();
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
    const paused = guarding && hold(checkLimits());
    text("limitStatus",over || expired || (full && !balance) ? "Pause suggestions" :
      reason ? "Check your limits" : paused ? "Work paused" : "Within your limits");
    text("limitReason",reason || (paused ? "Review your limits before previewing again." :
      "There is room under your token budget and account limits. A single turn could still go over."));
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
  $("ceilings").oninput = event => {
    for (const name of windows) {
      if (event.target===$(name+"Used")) record(name);
      const reading = readings.get(name);
      if (event.target===$(name+"Reset") && reading && reading.reset===null)
        reading.reset = number(name+"Reset");
    }
    limitsEdited();
  };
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
    if (!document.hidden) pauseWork();
    if (!$("limitsPane").hidden) limitsChanged();
  });
  window.addEventListener("pageshow",pauseWork);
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
    if (area!=="work" && $("previous").open) finishPrevious();
    invalidate();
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
      $("openPrevious").disabled = !isLocalStudio();
      $("mode").dataset.mode=mode;
      const sample=mode==="fixture";
      text("mode",sample?"Sample data":"Public projects");
      if (report) { calculate(); limitsChanged(); invalidate(); }
      $("picker").onchange();
      if (sample && !$("remaining").value) $("remaining").value=4000;
      const slug=location.hash.startsWith("#repo/") ? location.hash.slice(6) : sample ? "example/core" : "";
      if (slug && !sequence) load(slug);
    } catch { text("mode","Directory unavailable"); }
  }
  window.addEventListener("hashchange",view);
  init();
})();

"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const show = (id, visible) => { $(id).hidden = !visible };
  const text = (id, value) => { $(id).textContent = value };
  const fileMode = location.protocol==="file:";
  const fields = ["available", "claimed", "merged", "contributors", "projects"];
  const size = { badge: [256,40], compact: [420,156], wide: [720,168], poster: [640,360] };
  const types = {svg:"image/svg+xml", png:"image/png"};
  const query = $("query");
  const placeholder = query.placeholder;
  const checked = id => $(id).querySelector(":checked").value;
  const same = (a,b) => a && b && a.kind === b.kind && a.slug.toLowerCase() === b.slug.toLowerCase();
  const ownOrigin = !location.hostname.includes(".") || /^(localhost|127\..*|0\.0\.0\.0|\[::1\]|.*\.(?:localhost|local))$/i.test(location.hostname) || location.protocol !== "https:";
  const errors = {
    invalid_url:"Use a public repository URL such as https://github.com/owner/repo.",
    not_found:"No public repository found. Check the owner and name.",
    no_config:"No .github/openpool.json found. The owner can add it on the default branch.",
    disabled:"This repository has opted out. No card is available.",
    invalid_config:"The opt-in file is invalid. Ask the owner to check .github/openpool.json.",
    not_eligible:"This repository isn’t eligible for the public index.",
    rate_limited:"Too many requests. Please wait a little before trying again.",
    unavailable:"The directory is unavailable. Try again shortly.",
    missing:"This entry is no longer listed. Search again or check the repository.",
    malformed:"The service returned incomplete data. Please try again.",
    render:"No usable card was returned. Retry or choose another format.",
    timeout:"That took too long. Please try again."
  };
  let mode, rows=[], selected=null, preview=null, expanded=false;
  let debounce, toastTimer, revision=0, codeVersion=0;
  const jobs = new Map();
  function cancel(type) {
    const previous = jobs.get(type);
    jobs.delete(type);
    if (previous) { clearTimeout(previous.timer); previous.abort() }
  }
  // A superseded request can never own the UI, including its error handler.
  function run(type, work, failure, timeout=12000) {
    cancel(type);
    const task = new AbortController();
    jobs.set(type, task);
    const active = () => jobs.get(type) === task;
    task.timer = setTimeout(() => {
      if (active()) { cancel(type); failure("timeout") }
    }, timeout);
    work(task.signal, active).catch(error => {
      if (active()) failure(error.message);
    }).finally(() => {
      clearTimeout(task.timer);
      if (active()) jobs.delete(type);
    });
  }
  const options = {credentials:"omit", redirect:"error", cache:"no-store", referrerPolicy:"no-referrer"};
  async function json(path, signal, body, expectedMode) {
    const res = await fetch(path, {
      ...options, signal,
      ...(body ? {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(body)} : {})
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      if (data?.error==="no_config" && (path!=="/v1/check" || res.status!==404 ||
          res.headers.get("X-OpenPool-Discovery")!==expectedMode || Object.keys(data).length!==1))
        throw Error("malformed");
      if (!body && res.status === 404) throw Error("missing");
      throw Error(typeof data?.error === "string" && Object.hasOwn(errors,data.error)
        ? data.error : res.status === 429 ? "rate_limited" : "unavailable");
    }
    if (expectedMode && res.headers.get("X-OpenPool-Discovery")!==expectedMode) throw Error("malformed");
    return data;
  }
  const login = s => typeof s === "string" && /^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i.test(s);
  function repo(s) {
    if (typeof s !== "string") return false;
    const a=s.split("/");
    return a.length===2 && login(a[0]) && /^[a-z\d._-]{1,100}$/i.test(a[1]) && !/^\.\.?$/.test(a[1]);
  }
  function metric(m) {
    if (!m || Object.keys(m).length!==9 || m.schema!==1 ||
        !(m.kind==="repo" ? repo(m.slug) && m.projects===null :
          m.kind==="contributor" && login(m.slug) && [m.available,m.claimed,m.contributors].every(x=>x===null)) ||
        m.slug.split("/")[0].includes("--") || m.slug.toLowerCase().endsWith(".git") ||
        !fields.every(key=>m[key]===null || (Number.isSafeInteger(m[key]) && m[key]>=0)) ||
        typeof m.asOf!=="string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(m.asOf) ||
        !Number.isFinite(Date.parse(m.asOf)) || new Date(m.asOf).toISOString()!==m.asOf.replace("Z",".000Z")) throw Error("malformed");
    return m;
  }
  async function detail(item,signal) {
    const fresh = metric(await json("/v1/"+(item.kind==="repo"?"repos/":"contributors/")+item.slug, signal,null,mode));
    if (!same(fresh,item)) throw Error("malformed");
    return fresh;
  }
  function parse(input=query) {
    const raw=input.value.trim();
    if (raw.startsWith("@")) {
      const handle=raw.slice(1);
      return login(handle) && !handle.includes("--") ? {q:raw,handle} : null;
    }
    const full=/^(?:https:\/\/)?github\.com\/([^/]+\/[^/]+)\/?$/i.exec(raw);
    const value=full ? full[1] : raw;
    if (repo(value)) return {q:value, candidate:value};
    // Never forward a pasted host, path, query string or credentials to search.
    if (full || raw.length>140 || /github\.com\//i.test(raw) ||
        !/^[a-z\d._-]*(?:\/[a-z\d._-]*)?$/i.test(raw) || raw.startsWith("/") || raw==="." || raw==="..") return null;
    return {q:value};
  }
  function discovery(value) {
    const changed=mode!==value;
    if (changed) closeOwner();
    mode=value;
    show("owner-toggle",canFind());
    $("mode").dataset.mode=mode;
    const fake=mode==="fixture", off=mode==="unconfigured";
    text("mode",fake?"Sample data":"Public projects");
    text("coverage",fake?"Fictional projects. No GitHub requests.":off?
      "Automatic discovery off. Check a link directly.":
      "Public projects. Discovery is partial.");
    if (changed && $("appearance").open) explainDirectory();
    setupHint();
  }
  const panel=$("appearance"), direct=$("direct-name");
  let statusFailed=false;
  function progress(title,summary="",limits="") {
    text("scan-state",title); text("scan-progress",summary);
    text("scan-limits",limits);
  }
  function explainDirectory() {
    cancel("progress");
    if (!panel.open) return;
    statusFailed=false;
    $("direct-check").disabled=!mode;
    const sample=mode==="fixture";
    text("scan-help",sample ? "Try a local check to add a fictional project here." :
      "Missing yours? Check the public repo directly. OpenPool looks for .github/openpool.json on the default branch.");
    if (!mode) return progress("Directory status unavailable","Refresh the directory to reconnect.");
    if (sample) return progress("Sample only · Discovery off");
    if (mode==="unconfigured") return progress("Discovery is off");
    progress("Reading local progress…");
    run("progress",async(signal,active)=>{
      const data=await json("/studio/discovery",signal);
      if (!active() || !panel.open) return;
      if (data?.discovery==="unconfigured") return progress("Discovery is off","Use a direct check to add a project.");
      if (data?.discovery!=="limited" || !["none","older","recent"].includes(data.lastPage) ||
          !["capped","interrupted","backlog"].every(k=>typeof data[k]==="boolean")) throw Error("malformed");
      const page={none:"No successful search recorded yet.",older:"Last successful search was at least an hour ago.",
        recent:"A search succeeded in the last hour."};
      const limits=[];
      if (data.capped) limits.push("Result limit reached");
      if (data.interrupted) limits.push("Incomplete search");
      if (data.backlog) limits.push("Checks backed up");
      progress("Discovery on · Partial coverage",page[data.lastPage],limits.join(" · "));
    },()=>{
      statusFailed=true;
      progress("Progress unavailable","Automatic search can miss projects.");
    });
  }
  function prepareCheck(slug) {
    clearProject();
    closeOwner(); panel.open=true; direct.value=slug;
    directHint("Check verifies "+slug+" again and lists it locally if eligible. Up to 55 more GitHub reads.");
    $("direct-check").disabled=false;
    $("direct-check").focus();
  }
  function directHint(message="",bad=false) {
    text("direct-note",message);
    direct.setAttribute("aria-invalid",String(bad));
  }
  const owner=$("owner-name"), kind=$("owner-kind"), toggle=$("owner-toggle"), find=$("owner-find");
  const canFind=()=>location.protocol==="http:" && location.hostname==="127.0.0.1" &&
    (mode==="limited" || mode==="unconfigured");
  const stops={
    partial:"", check_limit:"Reached the two-check limit.", budget:"Low quota. The next step needs room for 12 spare reads.",
    not_found:"Owner not found. Check the owner type.", not_eligible:"Owner unavailable or moved.",
    unavailable:"GitHub lookup interrupted.", rate_limited:"GitHub rate limit reached. Try later."
  };
  let expiry;
  function clearOwner(message="") {
    cancel("owner"); clearTimeout(expiry);
    find.disabled=false; find.textContent="Find projects";
    $("owner-results").replaceChildren();
    text("owner-note",message);
  }
  function closeOwner() {
    clearOwner();
    show("owner-form",false);
    toggle.setAttribute("aria-expanded","false");
  }
  toggle.onclick=()=>{
    if (!$("owner-form").hidden) return closeOwner();
    panel.open=false;
    const term=parse();
    if (login(term?.q) && !term.q.includes("--")) owner.value=term.q;
    show("owner-form",true); toggle.setAttribute("aria-expanded","true");
    owner.focus(); owner.select();
  };
  owner.oninput=kind.onchange=()=>clearOwner();
  $("owner-form").onkeydown=e=>{
    if (e.key==="Escape") { closeOwner(); toggle.focus() }
  };
  window.addEventListener("pagehide",closeOwner);
  function checkedLookup(data,request,start) {
    const {matches,checked,probed,reads,stop}=data;
    const within=(v,min,max)=>Number.isInteger(v) && v>=min && v<=max;
    const validMatch=m=>Object.keys(m).length===2 && repo(m.slug) && m.slug.startsWith(request.owner+"/") &&
      m.slug===m.slug.toLowerCase() && !m.slug.endsWith(".git") && typeof m.checked==="string" &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(m.checked) && within(Date.parse(m.checked),start-999,Date.now());
    // One owner page, one probe per repo and eight reads for each completed verification.
    if (Object.keys(data).length!==7 || data.kind!==request.kind || data.owner!==request.owner ||
        typeof stop!=="string" || !Object.hasOwn(stops,stop) || !within(probed,0,8) ||
        !within(checked,0,Math.min(2,probed)) || !Array.isArray(matches) || matches.length>checked ||
        !within(reads,1+probed+8*matches.length,1+probed+8*checked) ||
        (matches.length && ["not_found","not_eligible"].includes(stop)) ||
        !matches.every(validMatch) || new Set(matches.map(m=>m.slug)).size!==matches.length) throw Error("malformed");
    return data;
  }
  $("owner-form").onsubmit=e=>{
    e.preventDefault();
    if (!canFind() || toggle.hidden || $("owner-form").hidden || find.disabled) return;
    if ($("check").disabled) return clearOwner("Wait for the current project check to finish.");
    const name=owner.value.trim();
    if (!login(name) || name.includes("--")) {
      clearOwner("Enter just the owner name, such as example."); owner.focus(); return;
    }
    const request={kind:kind.value,owner:name.toLowerCase()}, start=Date.now();
    const current=()=>!toggle.hidden && !$("owner-form").hidden && owner.value.trim()===name && kind.value===request.kind;
    clearOwner("Checking public opt-in files…"); find.disabled=true;
    run("owner",async(signal,active)=>{
      const res=await fetch("/studio/find",{...options,signal,method:"POST",
        headers:{"Content-Type":"application/json"},body:JSON.stringify(request)});
      const data=await res.json();
      if (!active() || !current()) return;
      if (res.headers.get("X-OpenPool-Discovery")!==mode) throw Error("malformed");
      if (res.status===429) throw Error(data?.error);
      if (!res.ok) throw Error("unavailable");
      const {matches,checked,probed,reads,stop}=checkedLookup(data,request,start);
      find.disabled=matches.length>0;
      if (find.disabled) find.textContent="Lookup complete";
      const hint=matches.length?"Select a verified project to fill the Check form.":"No opt-ins verified in this lookup.";
      const counts="Reads "+reads+"/25 · Files tried "+probed+"/8 · Checks "+checked+"/2.";
      text("owner-note",[stops[stop],counts,hint].filter(Boolean).join(" "));
      const expire=()=>clearOwner("Results expired. Look up the owner again or check a known repo.");
      if (matches.length) expiry=setTimeout(expire,60000-(Date.now()-start));
      for (const {slug} of matches) {
        const btn=document.createElement("button"), label=document.createElement("span");
        btn.className="btn tint"; btn.type="button";
        label.textContent=slug; btn.append(label,glyph("arrow"));
        btn.onclick=()=>{
          if (!current() || !btn.isConnected) return;
          if (Date.now()-start>=60000) return expire();
          prepareCheck(slug);
        };
        $("owner-results").append(btn);
      }
    },code=>{
      const limits={busy:"Another check is running. Try again shortly.",cooldown:"Wait a minute between lookups.",
        hourly:"Two lookups this hour. Try later or check a known repo.",rate_limited:stops.rate_limited};
      clearOwner(Object.hasOwn(limits,code)?limits[code]:"Lookup unavailable. Check a known repo or try later.");
    },24000);
  };
  panel.ontoggle=()=>{
    if (panel.open) closeOwner();
    explainDirectory();
    if (!panel.open) { direct.value=""; directHint(); return; }
    if (!direct.value && document.activeElement!==direct)
      direct.value=parse()?.candidate || (mode==="fixture"?"example/docs":"");
  };
  panel.onkeydown=event=>{
    if (event.key==="Escape" && panel.open) {
      panel.open=false;
      panel.querySelector("summary").focus();
    }
  };
  $("help").onclick=()=>{
    const name=parse()?.q;
    const bare=name && /^[a-z\d._-]{1,100}$/i.test(name) && !name.toLowerCase().endsWith(".git");
    direct.value=bare ? "/"+name : "";
    directHint(bare ? "Add the owner before the slash, or paste the full URL." : "");
    panel.open=true;
    direct.focus(); direct.setSelectionRange(0,0);
  };
  direct.oninput=()=>{ clearProject(); directHint() };
  $("direct").onsubmit=event=>{
    event.preventDefault();
    const slug=parse(direct)?.candidate;
    if (!slug || slug.split("/")[0].includes("--") || slug.toLowerCase().endsWith(".git")) {
      directHint(errors.invalid_url,true); direct.focus(); return;
    }
    if (!mode || $("check").disabled) return directHint("Wait for the directory to finish checking.");
    query.value=slug; query.placeholder=placeholder;
    rows=[]; list(); action(); show("clear",true); show("profile-help",false);
    panel.open=false; query.focus();
    checkRepo();
  };
  function note(value,bad=false) {
    $("message").classList.toggle("error",bad);
    text("message",value);
  }
  function glyph(key) {
    const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    const use=document.createElementNS(svg.namespaceURI,"use");
    use.setAttribute("href","#i-"+key); svg.setAttribute("class","ico");
    svg.setAttribute("aria-hidden","true"); svg.append(use);
    return svg;
  }
  const fmt = value => value===null?"Unknown":value.toLocaleString("en-US");
  function resultRow(item) {
    const btn=document.createElement("button");
    const label=document.createElement("span"), sub=document.createElement("small");
    const project=item.kind==="repo";
    btn.className="result"; btn.type="button";
    btn.setAttribute("aria-pressed",String(!!same(item,selected)));
    btn.setAttribute("aria-label",(project?"Repository ":"Contributor ")+item.slug);
    label.className="meta"; label.append(item.slug);
    sub.textContent=(project?"Repo":"Contributor")+" · "+(item.merged===null?"Merges unknown":fmt(item.merged)+" merged");
    label.append(sub); btn.append(label,glyph("right"));
    btn.addEventListener("click",()=>pick(item,true));
    return btn;
  }
  function list() {
    const items=expanded?rows:rows.slice(0,6);
    $("results").replaceChildren(...items.map(resultRow));
    $("more").hidden=rows.length<=6;
    text("more",expanded?"Show fewer":"Show "+(rows.length-6)+" more");
  }
  function action() {
    const term=parse();
    const trial=mode==="fixture" && term?.q==="" && !rows.some(r=>r.slug==="example/docs");
    const known=rows.some(item=>item.slug.toLowerCase()===term?.candidate?.toLowerCase());
    show("check",!!term?.candidate||trial);
    $("check").querySelector("span").textContent=trial?"Check example/docs":(known?"Recheck ":"Check ")+(term?.candidate||"repository");
    show("help",!!term?.q && !term.handle && !term.candidate && rows.length===0);
  }
  function remove(item) {
    rows=rows.filter(r=>!same(r,item)); list(); action();
  }
  let requested=null;
  function search(delay=0,keep=null,reveal=false) {
    clearProject();
    closeOwner(); show("owner-toggle",false);
    requested=keep;
    clearTimeout(debounce); cancel("directory");
    $("check").disabled=false;
    rows=[]; expanded=false; selected=null; list();
    show("clear",!!query.value);
    const term=parse();
    show("profile-help",false); setupHint();
    note(""); action();
    if (!term) {
      if (query.value.trim().startsWith("@")) {
        note("Use @ followed by a GitHub login, such as @sampledev.",true);
        blank("Enter a valid contributor handle.");
        return;
      }
      note(errors.invalid_url,true); show("help",true);
      blank("Enter a name or a public GitHub repository URL.");
      return;
    }
    blank("Searching the directory…",true);
    debounce=setTimeout(()=>run("directory",async(signal,active)=>{
      const data=await json("/v1/search"+(term.q?"?q="+encodeURIComponent(term.q):""),signal);
      if (!active()) return;
      if (!Array.isArray(data?.items) || typeof data.more!=="boolean" ||
          !["fixture","limited","unconfigured"].includes(data.discovery)) throw Error("malformed");
      const items=data.items.map(metric);
      discovery(data.discovery);
      rows=term.handle?items.filter(r=>r.kind==="contributor"):items;
      action();
      // A bounded directory is for browsing. Only the exact detail GET can
      // establish whether the linked subject is still listed.
      if (keep) {
        expanded=rows.findIndex(r=>same(r,keep))>=6;
        list(); pick(keep);
        if (reveal && location.hash.startsWith("#preview/") && document.activeElement===document.body &&
            $("studio").getBoundingClientRect().top>innerHeight*.4)
          $("studio").scrollIntoView({block:"start"});
        return;
      }
      if (!rows.length) {
        show("profile-help",!!term.handle);
        note(term.handle?"No listed contributors match this handle.":term.candidate?"Not in the index. Check the default branch now.":term.q?
          "No matches. Try another name or paste a public GitHub URL.":"No listings yet. Paste a public repository URL to check it.");
        const first = mode!=="fixture" && !term.q;
        if (first) note("");
        blank(first ? "Paste a public GitHub URL, then choose Check to verify the project’s opt-in file."
          : "Choose a repository or contributor to preview a card.");
        if (first) text("name","Check a public project");
        show("try-public",first);
        return;
      }
      if (data.more) note("More matches available. Narrow the search to see them.");
      const exact=rows.find(r=>r.slug.toLowerCase()===(term.handle||term.q).toLowerCase());
      const item=exact || (mode==="fixture" && rows.find(r=>r.slug==="example/core")) || rows[0];
      if (rows.indexOf(item)>=6) expanded=true;
      list(); pick(item);
    },err=>{
      if (!mode) text("mode","Index unavailable");
      if (panel.open) {
        cancel("progress");
        statusFailed=true;
        progress("Directory unavailable","Refresh the directory to try again.");
      }
      note(errors[err]||errors.unavailable,true);
      blank("The directory could not load.",false,()=>search(0,keep));
    }),delay);
  }
  function checkRepo() {
    const term=parse();
    const value=term?.candidate || (term?.q==="" && mode==="fixture"?"example/docs":null);
    if (!value || $("check").disabled) return;
    clearProject();
    const version=projectVersion;
    closeOwner();
    clearTimeout(debounce); cancel("directory"); selected=requested=null;
    blank("Checking the default branch…",true);
    rows=rows.filter(r=>r.slug.toLowerCase()!==value.toLowerCase()); list();
    $("check").disabled=true;
    note(mode==="fixture"?"Checking the sample directory…":"Checking the public opt-in file…");
    run("directory",async(signal,active)=>{
      if (!mode) {
        const index=await json("/v1/search",signal);
        if (!active()) return;
        if (!["fixture","limited","unconfigured"].includes(index?.discovery)) throw Error("malformed");
        discovery(index.discovery);
      }
      const item=metric(await json("/v1/check",signal,{url:"https://github.com/"+value},mode));
      if (!active()) return;
      if (item.kind!=="repo"||item.slug.toLowerCase()!==value.toLowerCase()) throw Error("malformed");
      $("check").disabled=false;
      rows.unshift(item); list(); action();
      note(mode==="fixture"?"Found in the local sample. No GitHub changes.":"Listed in OpenPool. No GitHub changes.");
      pick(item,true);
    },err=>{
      $("check").disabled=false;
      const unsupported=mode==="fixture" && !/^example\/(core|tools|web|docs|missing|disabled|broken)$/i.test(value);
      note(unsupported?"This is a local sample. Try example/docs or choose a listed example.":errors[err]||errors.unavailable,true);
      blank("No card available for this repository.");
      if (err==="no_config" && version===projectVersion && canFind() && value===parse()?.candidate &&
          !value.split("/")[0].includes("--") && !value.toLowerCase().endsWith(".git") &&
          !imported && checked("setup")==="project") {
        missingProject=value;
        show("new-project",true);
      }
    });
  }

  const dims = layout => size[layout].join(" × ");
  function cardURL(v) {
    return "/openpool/"+v.item.kind+"/"+v.item.slug+"."+v.format+"?layout="+v.layout+"&theme="+v.theme;
  }
  const fileName = v => ["openpool",v.item.slug.replace("/","-"),v.layout,v.theme].join("-")+"."+v.format;
  // A verified directory record supplies the entire identity. Never use the page URL,
  // a pasted manifest, the image source or the search field as a destination.
  const destination=m=>["limited","unconfigured"].includes(mode)?"https://github.com/"+m.slug:"";
  const alt=m=>destination(m)?
    "GitHub "+(m.kind==="repo"?"repository ":"profile @")+m.slug+". OpenPool stats":
    "OpenPool sample for "+m.slug;
  function description(m,live=false) {
    const labels={available:"Candidate issues",claimed:"claimed issues",merged:m.kind==="repo"?"merged PRs":"Merged PRs"};
    return alt(m)+(live?".":". "+metrics(m).map(k=>(labels[k]||k)+" "+(m[k]??"unknown")).join(", ")+
      ". Snapshot "+m.asOf+".");
  }
  function cardMarkup(m,markup,picture) {
    const href=destination(m);
    if (!href) return markup;
    return picture?'<a href="'+href+'">\n'+markup+'\n</a>':"["+markup+"]("+href+")";
  }
  const metrics = m => m.kind==="repo"?fields.slice(0,4):["merged","projects"];
  const issues=$("candidates");
  let issueTimer;
  function clearIssues() {
    cancel("issues"); clearTimeout(issueTimer);
    $("issue-list").replaceChildren();
    text("issue-api",""); show("issue-api",false); show("issue-work",false); $("issue-work").removeAttribute("href"); show("issue-refresh",false);
    text("issue-note",""); text("issue-repo","");
  }
  function dismissIssues() { clearIssues(); issues.close() }
  issues.oncancel=clearIssues;
  issues.onclose=()=>{ if (!issues.open) clearIssues() };
  $("issue-close").onclick=dismissIssues;
  $("issue-refresh").onclick=()=>{ dismissIssues(); render(); $("name").focus() };
  window.addEventListener("pagehide",dismissIssues);
  document.addEventListener("visibilitychange",()=>{ if (document.hidden) dismissIssues() });

  function inspectIssues(item) {
    const path="/v1/repos/"+item.slug+"/candidates", start=performance.now(), wall=Date.now();
    const current=revision;
    clearIssues();
    text("issue-repo",item.slug);
    text("issue-note","Checking the current list…");
    issues.showModal();
    function unavailable() {
      $("issue-list").replaceChildren(); show("issue-api",false); show("issue-work",false); $("issue-work").removeAttribute("href");
      text("issue-note","This list may have changed. Refresh the repository to check again.");
      show("issue-refresh",true);
    }
    run("issues",async(signal,active)=>{
      const data=await json(path,signal);
      if (!active() || !issues.open || current!==revision || !same(item,selected)) return;
      const numbers=data?.issues, life=data?.validFor;
      if (data?.schema!==1 || Object.keys(data).length!==7 || data.slug!==item.slug ||
          data.asOf!==item.asOf || data.claimed!==item.claimed || data.discovery!==mode ||
          !Number.isInteger(life) || life<1 || life>(data.claimed===null?3600:120) ||
          !Array.isArray(numbers) || numbers.length!==item.available || numbers.length>200 ||
          numbers.some((n,i)=>!Number.isSafeInteger(n) || n<1 || (i && numbers[i-1]>=n))) return unavailable();
      // The registry clock has whole-second precision. Include transit and sleep.
      const left=()=>(life-1)*1000-Math.max(performance.now()-start,Date.now()-wall);
      if (left()<=0) return unavailable();
      const sample=mode==="fixture" || item.slug.toLowerCase().startsWith("example/");
      text("issue-note",(sample?"Local sample. Links disabled. ":"View issues on GitHub. ")+
        (data.claimed===null?"Holds are unknown. ":"Known holds excluded. ")+
        "Confirm with the maintainer before starting.");
      for (const n of numbers) {
        const li=document.createElement("li"), entry=document.createElement(sample?"span":"a");
        entry.textContent="#"+n;
        if (!sample) {
          entry.href="https://github.com/"+item.slug+"/issues/"+n;
          entry.target="_blank"; entry.rel="noopener noreferrer";
          entry.setAttribute("aria-label","Issue "+n+" on GitHub, opens in a new tab");
          entry.onclick=event=>{if (left()<=0) { event.preventDefault(); unavailable() }};
        }
        li.append(entry); $("issue-list").append(li);
      }
      text("issue-api","GET "+path); show("issue-api",true);
      if ($("issue-list").children.length) {
        $("issue-work").href="/work.html#repo/"+item.slug.toLowerCase();
        show("issue-work",true);
      }
      issueTimer=setTimeout(unavailable,left());
    },err=>{
      if (!issues.open || current!==revision) return;
      if (err==="missing") { lost(item); $("name").focus() }
      else unavailable();
    });
  }

  // A count cannot tell us which issue labels this repository chose. Match the
  // exact bytes against the Git blob from the same verified listing, locally.
  const guide=$("listing-guide"), localFile=$("listing-file");
  const guideLinks=["listing-issues","listing-labels","listing-config","listing-pulls"];
  let listing, expires, stillCurrent, generation=0;
  function resetListing(message="") {
    generation++; clearTimeout(expires); cancel("listing");
    stillCurrent=null;
    show("listing-live",false);
    guideLinks.forEach(id=>$(id).removeAttribute("href"));
    localFile.value=""; localFile.onchange=null;
    text("listing-rule",""); text("listing-outcome",""); text("listing-status",message);
  }
  async function gitFile(raw) {
    const bytes=new TextEncoder().encode(raw);
    const prefix=new TextEncoder().encode("blob "+bytes.length+"\0");
    const data=new Uint8Array(prefix.length+bytes.length);
    data.set(prefix); data.set(bytes,prefix.length);
    const hash=await crypto.subtle.digest("SHA-1",data);
    return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,"0")).join("");
  }
  function listingLabels(names) {
    const rule=$("listing-rule");
    rule.replaceChildren("On an open, unlocked, unassigned issue, apply ");
    names.forEach((name,index)=>{
      const chip=document.createElement("code");
      chip.textContent=name;
      if (index) rule.append(index===names.length-1?" or ":", ");
      rule.append(chip);
    });
    rule.append(". Then recheck this project.");
    show("listing-match",false);
  }
  const listingChanged="Listing changed or expired. Recheck before using these instructions.";
  function loadListing() {
    if (!listing || guide.hidden || !guide.open || document.hidden) return;
    resetListing("Checking the local listing…");
    const item=listing, token=generation, start=performance.now(), wall=Date.now();
    run("listing",async(signal,active)=>{
      const info=await json("/studio/listing/"+item.slug,signal);
      if (!active()) return;
      const life=info?.validFor;
      if (info?.schema!==1 || Object.keys(info).length!==8 || info.slug!==item.slug || info.discovery!==mode ||
          info.asOf!==item.asOf || info.claimed!==item.claimed || info.available!==item.available ||
          !Number.isInteger(life) || life<1 || life>(item.claimed===null?3600:120) ||
          typeof info.blob!=="string" || !/^[a-f0-9]{40}$/.test(info.blob)) return resetListing(listingChanged);

      const left=()=>(life-1)*1000-Math.max(performance.now()-start,Date.now()-wall);
      const fresh=()=>{
        if (token!==generation || !guide.open || document.hidden || !same(item,selected)) return false;
        if (left()>0) return true;
        resetListing(listingChanged);
        return false;
      };
      // Recognize the minimal opt-in and the current setup output only by
      // exact match. A draft alone never establishes the project's policy.
      const output=$("minimum").textContent;
      const forms=new Set(['{"openpool":1}','{"openpool": 1}',output]);
      let match;
      if (crypto.subtle) {
        for (const raw of forms) {
          if (!raw || tooBig(raw)) continue;
          for (const suffix of ["","\n","\r\n"]) {
            if (await gitFile(raw+suffix)===info.blob) match=readConfig(raw).data;
          }
        }
      }
      if (!active() || !fresh()) return;
      stillCurrent=fresh;
      expires=setTimeout(()=>resetListing(listingChanged),left());
      const root="https://github.com/"+item.slug;
      show("listing-issues",item.available!==null);
      show("listing-labels",item.available!==null);
      if (item.available!==null) {
        $("listing-issues").href=root+"/issues?q=is%3Aissue%20is%3Aopen%20no%3Aassignee";
        $("listing-labels").href=root+"/labels";
      }
      $("listing-config").href=root+"/blob/HEAD/.github/openpool.json";
      $("listing-pulls").href=root+"/pulls?q=is%3Apr%20is%3Amerged";
      text("listing-status",item.available===null?"The issue check was incomplete. Issues may be disabled or the list may be too large to verify.":
        item.available===0 && item.claimed>0?"Issues with known holds are excluded.":"");
      text("listing-outcome","Contributors can open matching issues from Candidates. "+
        (item.claimed===null?"OpenPool can’t confirm whether anyone has claimed them. ":"")+"Ask before starting work.");
      if (item.available===null) {
        text("listing-rule","Check that Issues is enabled, then recheck. Unknown doesn’t mean zero.");
        show("listing-match",false);
      } else if (match && !match.profile && match.enabled!==false) listingLabels(match.labels || defaults);
      else {
        text("listing-rule","Check .github/openpool.json for this project’s labels and restrictions."+
          (crypto.subtle?" Match an exact local copy to see simple labels here. The file stays in this tab.":""));
        show("listing-match",!!crypto.subtle);
        localFile.onchange=async()=>{
          const file=localFile.files[0];
          localFile.value="";
          if (!file || !fresh()) return;
          try {
            if (file.size>maxConfig) throw Error();
            const raw=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer());
            const {data}=readConfig(raw);
            if (data.profile || data.enabled===false || await gitFile(raw)!==info.blob) throw Error();
            if (fresh()) listingLabels(data.labels || defaults);
          } catch {
            if (fresh()) text("listing-rule","No exact simple config match. Check the file and line endings. For advanced policies, follow the project config.");
          }
        };
      }
      show("listing-live",true);
    },error=>resetListing(error==="missing"?"Listing unavailable or expired. Recheck before sharing.":
      "Couldn’t verify this listing. Recheck the project to try again."));
  }
  guide.ontoggle=()=>guide.open?loadListing():resetListing();
  guideLinks.forEach(id=>$(id).onclick=event=>{ if (!stillCurrent?.()) event.preventDefault() });
  $("listing-match").onclick=()=>{ if (stillCurrent?.()) localFile.click() };
  $("listing-recheck").onclick=()=>{
    if (!listing || guide.hidden || !guide.open || $("check").disabled) return;
    query.value=listing.slug; rows=[]; list(); action(); show("clear",true);
    query.focus(); checkRepo();
  };
  document.addEventListener("visibilitychange",()=>{
    if (document.hidden) resetListing();
    else loadListing();
  });

  function facts(item) {
    const labels={available:"Candidates",claimed:"Claimed",merged:"Merged PRs",contributors:"Contributors",projects:"Projects"};
    const counts=$("counts");
    counts.replaceChildren();
    for(const key of metrics(item)) {
      const group=document.createElement("div"), term=document.createElement("dt"), result=document.createElement("dd");
      term.textContent=labels[key]; result.textContent=fmt(item[key]);
      if (key==="available" && item.available>0) {
        const button=document.createElement("button");
        button.type="button"; button.textContent=labels[key];
        button.setAttribute("aria-label","View "+item.available+" candidate issues for "+item.slug);
        button.setAttribute("aria-haspopup","dialog");
        button.onclick=()=>inspectIssues(item);
        group.className="inspect"; term.replaceChildren(button);
      }
      group.append(term,result); counts.append(group);
    }
    const date=new Date(item.asOf).toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric",timeZone:"UTC"});
    text("stamp",(mode==="fixture"?"Sample data":"Metrics")+" · "+date+" · "+item.asOf.slice(11,16)+" UTC");
    text("definitions",(item.kind==="repo"?
      "Candidates are open, unassigned issues with matching labels, excluding pull requests and known holds. Claimed counts known holds. Other holds may exist. Listing grants no permission to work. Merged PRs are verified OpenPool contributions. Contributors are their distinct authors.":
      "Merged PRs are verified OpenPool contributions. Projects counts distinct opted-in public repositories with those contributions.")+
      " Unknown means unverified or incomplete.");
    if (item.kind==="repo" && item.available>0) {
      $("review-project").href="/work.html#repo/"+item.slug.toLowerCase();
      show("review-project",true);
    }
    if (item.kind==="repo" && ["limited","unconfigured"].includes(mode) &&
        !item.slug.toLowerCase().startsWith("example/") && !item.slug.split("/")[0].includes("--") &&
        !item.slug.toLowerCase().endsWith(".git")) {
      listing=item;
      text("listing-title",item.available===0?"List an issue":item.available===null?
        "Why is the candidate count unknown?":"Issue labels and card credit");
      show("listing-guide",true);
      guide.open=item.available===0;
    }
    show("facts",true);
  }
  function hideToast() { clearTimeout(toastTimer); show("toast",false) }
  function toast(value) {
    hideToast(); text("toast",value); show("toast",true);
    toastTimer=setTimeout(hideToast,2500);
  }
  // A public snapshot is at most an hour old. Issue and claim checks have
  // separate, often shorter lifetimes. Opening a tab must never renew either.
  let snapshot, snapshotTimer;
  function expireSnapshot() {
    if (!snapshot) return false;
    const {item,wall,start,life}=snapshot;
    const now=Date.now();
    if (now>=wall && Math.max(now-wall,performance.now()-start)<life) return false;
    const repo=item.kind==="repo", focused=$("studio").contains(document.activeElement) ||
      ["large","candidates","kit-dialog"].some(id=>$(id).open);
    selected=requested=null;
    remove(item);
    blank("Snapshot expired. "+(repo?"Check the project again for current figures.":
      "Recheck the projects that credited this contributor."),false,repo?null:()=>search(0,item));
    note(item.slug+" needs a fresh check.");
    if (repo) {
      show("recheck",true);
      $("recheck").onclick=()=>prepareCheck(item.slug);
    }
    if (focused && !document.hidden) $(repo?"recheck":"retry").focus({preventScroll:true});
    return true;
  }
  function watchSnapshot(item) {
    if (mode==="fixture") return;
    const wall=Date.now(), age=wall-Date.parse(item.asOf);
    const life=age<0?0:3600000-age;
    snapshot={item,wall,start:performance.now(),life};
    const tick=()=>{
      if (snapshot && !expireSnapshot()) snapshotTimer=setTimeout(tick,Math.max(1,life-(Date.now()-wall)));
    };
    tick();
  }
  document.addEventListener("visibilitychange",expireSnapshot,true);
  window.addEventListener("pageshow",expireSnapshot);
  // Browser timers may be throttled while the tab is in the background.
  document.addEventListener("click",event=>{
    if (event.target instanceof Element && event.target.closest("#studio,#large,#candidates,#kit-dialog") &&
        expireSnapshot()) {
      event.preventDefault(); event.stopImmediatePropagation();
    }
  },true);
  function blank(message,busy=false,retry=null) {
    clearTimeout(snapshotTimer); snapshot=null;
    show("recheck",false); $("recheck").onclick=null;
    dismissIssues();
    resetListing(); listing=null; guide.open=false; guide.hidden=true;
    guide.querySelector("details").open=false;
    cancel("art"); cancel("file"); resetKit();
    revision++; codeVersion++;
    preview=null; hideToast();
    show("try-public",false);
    show("review-project",false);
    $("review-project").removeAttribute("href");
    $("large").close(); $("large-frame").replaceChildren();
    $("frame").replaceChildren();
    text("hint",message); text("size","");
    $("stage").setAttribute("aria-busy",String(busy));
    show("blank",true); show("retry",!!retry); $("retry").onclick=retry;
    ["copy","download","zoom","variant"].forEach(id=>$(id).disabled=true);
    $("share").disabled=true;
    $("manual-link").value=""; show("manual-link",false);
    text("name",selected?.schema===1?selected.slug:"Card preview");
    text("feedback",""); show("facts",false); $("counts").replaceChildren();
    show("instructions",false); text("code",busy?"Waiting for preview…":"Choose a result to get your embed code.");
  }
  function pick(item,focus=false) {
    if (jobs.has("directory") && focus && $("check").disabled) return;
    if (focus) requested=null;
    selected=item;
    for (const [i,row] of Array.from($("results").children).entries())
      row.setAttribute("aria-pressed",String(!!same(rows[i],item)));
    render();
    if (focus && $("studio").getBoundingClientRect().top>innerHeight*.5) {
      $("studio").scrollIntoView({block:"start"}); $("name").focus({preventScroll:true});
    }
  }
  function loadImage(v,signal) {
    return new Promise((resolve,reject)=>{
      const img=new Image();
      [img.width,img.height]=size[v.layout];
      img.alt=description(v.item);
      img.referrerPolicy="no-referrer";
      img.onload=()=>resolve(img);
      img.onerror=()=>reject(Error("render"));
      signal.addEventListener("abort",()=>{img.removeAttribute("src");reject(Error("aborted"))},{once:true});
      img.src=cardURL(v);
    });
  }
  function lost(item) {
    requested=item;
    selected=null; remove(item);
    note(errors.missing,true);
    blank(errors.missing,false,()=>search(0,item));
  }
  function render(notice) {
    const layout=checked("layout"), theme=checked("theme"), format=checked("format");
    $("stage").dataset.layout=layout;
    if (!selected) return;
    const subject=selected;
    blank("Loading card…",true);
    run("art",async(signal,active)=>{
      const item=await detail(subject,signal);
      if (!active()) return;
      watchSnapshot(item);
      if (!active()) return;
      facts(item);
      const v={item,layout,theme,format};
      let img;
      try { img=await loadImage(v,signal) }
      catch(error) {
        // An img error hides HTTP status. Recheck once to distinguish withdrawal.
        if (active()) await detail(item,signal);
        throw error;
      }
      if (!active() || expireSnapshot()) return;
      preview=v; selected=item;
      text("name",item.slug);
      text("share",ownOrigin || mode==="fixture"?"Copy local preview link":"Copy preview link");
      $("share").disabled=false;
      const i=rows.findIndex(r=>same(r,item));
      if (i!==-1) {
        rows[i]=item;
        const row=$("results").children[i];
        if (row) row.querySelector("small").textContent=resultRow(item).querySelector("small").textContent;
      }
      $("frame").replaceChildren(img); show("blank",false);
      $("stage").setAttribute("aria-busy","false");
      text("size",dims(layout)+" px");
      ["download","zoom","variant"].forEach(id=>$(id).disabled=false);
      snippet();
      if (typeof notice==="string") text("feedback",notice);
    },err=>{
      if (err==="missing") return lost(subject);
      blank(errors[err]||errors.unavailable,false,render);
    });
  }
  const alternate = v => ({...v,theme:["dark","midnight"].includes(v.theme)?"light":"dark"});
  function snippet() {
    codeVersion++;
    text("feedback",""); hideToast();
    const kind=checked("snippet"), v=preview;
    const local=ownOrigin || mode==="fixture" || !mode;
    $("target").querySelector('[value="host"]').disabled=local;
    if (local) $("target").value="file";
    const linked=kind==="url" || $("target").value==="host";
    show("target",kind!=="url");
    if (!v) return;
    const source=x=>linked?location.origin+cardURL(x):"./"+fileName(x);
    const html=x=>source(x).replaceAll("&","&amp;");
    const other=alternate(v);
    const desc=description(v.item,linked);
    const output=kind==="md"?"!["+desc.replaceAll("_","\\_")+"]("+source(v)+")":kind==="url"?source(v):[
      "<picture>",
      '  <source media="(prefers-color-scheme: '+other.theme+')" srcset="'+html(other)+'">',
      '  <img src="'+html(v)+'" alt="'+desc+'" width="'+size[v.layout][0]+'" style="max-width:100%;height:auto">',
      "</picture>"
    ].join("\n");
    text("code",kind==="url"?output:cardMarkup(v.item,output,kind==="html"));
    $("copy").disabled=false;
    const pair=kind==="html" && !linked;
    let help=pair?"Save both theme files beside README.md. Use Download card above for "+v.theme+".":
      "Download the "+v.format.toUpperCase()+" and put it beside README.md.";
    if (linked) help=local?
      "Local preview only. This link won’t work in a public README until hosted. Choose Markdown or HTML with Static file.":
      "Uses this server’s card URL. The image depends on continued public listing.";
    if (kind!=="url") help+=(destination(v.item)?" The card opens "+v.item.slug+" on GitHub.":" Sample cards have no link.");
    text("use",help); $("use").classList.toggle("warn",linked && local);
    resetKit(); show("kit-options",!linked);
    show("instructions",true); show("variant",pair);
    $("variant").querySelector("span").textContent="Download "+other.theme+" "+v.format.toUpperCase();
  }
  function resetKit() {
    cancel("kit");
    kitBusy(false);
    if ($("kit-dialog").open) closeSavedKit();
  }
  function kitBusy(busy) {
    $("keep-kit").disabled=$("open-kit").disabled=busy;
    $("kit").setAttribute("aria-busy",String(busy));
    $("kit").setAttribute("aria-disabled",String(busy));
    text("kit-label",busy?"Preparing ZIP…":"Download README kit");
  }
  const kitText=new TextEncoder(), kitDecoder=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
  function currentKit(item,since) {
    const age=Date.now()-Date.parse(item.asOf);
    if (!["fixture","limited","unconfigured"].includes(mode) ||
        (mode!=="fixture" && (age<0 || age>=3600000)) || item.asOf<since ||
        item.slug.split("/")[0].includes("--") || item.slug.toLowerCase().endsWith(".git") ||
        metrics(item).every(key=>item[key]===null)) throw Error("staleKit");
  }
  async function hexDigest(bytes) {
    const hash=await crypto.subtle.digest("SHA-256",bytes);
    return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,"0")).join("");
  }
  async function getKit(v,signal,managed) {
    if (managed) currentKit(v.item,v.item.asOf);
    const record=JSON.stringify(v.item,Object.keys(v.item).sort());
    const stamp=await hexDigest(kitText.encode(record));
    const url=cardURL(v).replace("?layout=",".zip?layout=");
    const request="v1."+(managed?"refresh":"snapshot")+"."+mode;
    const res=await fetch(url,{...options,signal,mode:"same-origin",
      headers:{"X-OpenPool-Snapshot":stamp,"X-OpenPool-Kit":request}});
    if (res.status===404) throw Error("missing");
    if (res.status===409) throw Error("changed");
    const length=Number(res.headers.get("Content-Length")), proof=res.headers.get("X-OpenPool-Kit");
    if (res.status!==200 || res.headers.get("Content-Type")!=="application/zip" || res.headers.has("Content-Encoding") ||
        res.headers.get("X-OpenPool-Discovery")!==mode || !proof?.startsWith(request+":") ||
        !Number.isSafeInteger(length) || length<=0 || length>7*1024*1024) throw Error("kitProtocol");
    // Download the exact archive pinned to this preview.
    const blob=await res.blob();
    const data=new Blob([JSON.stringify([request,stamp,url]),blob]);
    if (blob.size!==length || proof!==request+":"+(await hexDigest(await data.arrayBuffer()))) throw Error("kitProtocol");
    if (managed) currentKit(v.item,v.item.asOf);
    return blob;
  }
  const kitProtocol="Could not verify this ZIP. Check that the studio and server are up to date, then try again.";
  function downloadKit() {
    const v=preview;
    if (!v || jobs.has("kit")) return;
    kitBusy(true);
    text("feedback","Preparing your README and theme images…");
    run("kit",async(signal,active)=>{
      const managed=$("keep-kit").checked;
      const blob=await getKit(v,signal,managed);
      if (!active() || v!==preview) return;
      saveFile(blob,fileName(v)+".zip");
      kitBusy(false);
      text("feedback","Put the image folder beside your README and copy a snippet from the included .md file."+
        (managed?" Keep openpool-kit.json inside the folder for updates.":""));
    },err=>{
      kitBusy(false);
      if (err==="missing") return lost(v.item);
      if (err==="changed") return render("Data changed. Check the new preview before downloading.");
      if (err==="kitProtocol") return text("feedback",kitProtocol);
      if (err==="staleKit") return text("feedback","This listing lacks a current snapshot. Refresh the directory first.");
      text("feedback",errors[err]||"Could not prepare the kit. Try again.");
    });
  }
  function saveFile(blob,name) {
    const href=URL.createObjectURL(blob);
    const a=document.createElement("a");
    a.href=href; a.download=name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(href),30000);
  }
  function download(secondary=false) {
    if (!preview) return;
    const v=secondary?alternate(preview):preview;
    const enable=()=>{ $("download").disabled=false; $("variant").disabled=false };
    $("download").disabled=true; $("variant").disabled=true;
    text("feedback","Preparing "+v.format.toUpperCase()+"…");
    run("file",async(signal,active)=>{
      const data=await detail(v.item,signal);
      if (!active()) return;
      if (fields.some(k=>data[k]!==v.item[k])) {
        render("Metrics changed. Review the new card before downloading.");
        return;
      }
      const res=await fetch(cardURL(v),{...options,signal});
      if (res.status===404) throw Error("missing");
      if (!res.ok || res.headers.get("content-type")?.split(";")[0].trim()!==types[v.format]) throw Error("render");
      const blob=await res.blob();
      if (!blob.size) throw Error("render");
      if (!active()) return;
      saveFile(blob,fileName(v)); enable(); text("feedback",""); toast("Download started · "+fileName(v));
    },err=>{
      if (err==="missing") return lost(v.item);
      enable(); text("feedback",errors[err]||"Download failed. Please retry.");
    });
  }
  async function copy(id,msg,status=id==="code"?"feedback":"setup-note") {
    const version=codeVersion, el=$(id), content=el.textContent;
    text(status,"");
    try {
      await navigator.clipboard.writeText(content);
      if (status==="project-note") {
        if (content===el.textContent && $("github-setup").open) text(status,msg);
      } else if (id!=="code" || version===codeVersion) toast(msg);
    } catch {
      if (id==="code" ? version!==codeVersion : content!==el.textContent || !el.getClientRects().length) return;
      el.focus();
      const range=document.createRange(); range.selectNodeContents(el);
      const selection=window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
      text(status,"Clipboard unavailable. Copy the selected text manually.");
    }
  }
  function pasteLink() {
    query.value=""; search(); query.placeholder="https://github.com/owner/repo";
    $("explore").scrollIntoView({block:"start"}); query.focus({preventScroll:true});
  }
  query.addEventListener("input",()=>search(220));
  $("search-form").addEventListener("submit",e=>{
    e.preventDefault();
    const term=parse();
    if (term?.candidate && !$("check").hidden && !rows.some(r=>r.slug.toLowerCase()===term.candidate.toLowerCase())) $("check").focus();
    else if (rows.length) pick(rows[0],true);
    else search();
  });
  $("refresh").onclick=()=>{
    if (statusFailed && panel.open) explainDirectory();
    search(0,requested || selected);
  };
  $("clear").onclick=()=>{query.value=""; query.placeholder=placeholder; search();query.focus()};
  $("more").onclick=()=>{expanded=!expanded; list()};
  $("check").onclick=checkRepo;
  $("try-public").onclick=()=>{
    if (mode==="fixture" || !mode || $("try-public").hidden) return;
    query.value="https://github.com/rowkavdev/openpool";
    search();
    query.focus();
  };
  $("jump").onclick=()=>{
    if (missingProject && missingProject===parse()?.candidate) {
      $("check").focus();
      return;
    }
    pasteLink();
    if ($("profile").checked) query.placeholder="PR project (owner/repo)";
  };
  document.addEventListener("keydown",e=>{
    if(fileMode) return;
    if(e.key==="/" && !e.altKey && !e.ctrlKey && !e.metaKey && !document.querySelector("dialog[open]") && !document.activeElement.matches("input,textarea")) {
      e.preventDefault(); query.focus(); query.select();
    } else if(e.key==="Escape" && document.activeElement===query && query.value) $("clear").click();
  });
  function setupHint() {
    const role=checked("setup"), handle=parse()?.handle || "login";
    const intro={
      project:"Open, unlocked issues with any selected label count as candidates if unassigned. Ask before starting work.",
      profile:"Use your own public "+handle+"/"+handle+" repository. "+(handle==="login"?"Replace login with your username. ":"")+"This file only opts you into credit.",
      disabled:"Stop listing a project. For a personal profile, delete the profile file instead and recheck contributing projects."
    };
    text("add-intro",intro[role]);
    $("jump").querySelector("span").textContent=missingProject?"Back to Check":
      (role==="project"?"Check":"Recheck")+(mode==="fixture"?" sample project":" project");
    show("github-setup",!imported && role==="project" && (fileMode || canFind()));
  }

  // Simple policy only. Keep the project draft intact while viewing another file.
  const defaults=["good first issue","help wanted"];
  const draft=$("label-input"), examples=$("label-examples").querySelectorAll("button");
  let labels=defaults.slice();
  function labelError(value,existing=labels) {
    if (!value) return "Enter a label name.";
    if (/[^ -~]/.test(value)) return "Use printable ASCII only. Check for accents, emoji, tabs or line breaks.";
    if (value!==value.trim()) return "Remove leading or trailing spaces.";
    if (value.length>50) return "Shorten this label to 50 characters or fewer.";
    if (existing.some(s=>s.toLowerCase()===value.toLowerCase())) return "This label is already selected.";
    if (existing.length>=8) return "Remove a label first. The limit is eight.";
    return "";
  }

  // The registry accepts only a flat simple policy or the exact profile object.
  const maxConfig=65536, tooBig=s=>s.length>maxConfig || new TextEncoder().encode(s).length>maxConfig;
  const tooLarge="This file exceeds 64 KiB. No text was imported.";
  function readConfig(raw) {
    if (tooBig(raw)) throw Error(tooLarge);
    let data;
    try { data=JSON.parse(raw) }
    catch { throw Error("Use valid UTF-8 JSON without comments, trailing commas or a byte order mark.") }
    if (!data || typeof data!=="object" || Array.isArray(data)) throw Error("Expected one JSON object.");
    const keys=Object.keys(data);
    if (keys.some(k=>!["openpool","enabled","labels","profile"].includes(k)))
      throw Error("Advanced policies and unknown fields cannot be edited here. Keep the original file.");

    // Mask strings without moving offsets. In this flat grammar each colon must
    // correspond to one decoded key, even when a repeated key uses JSON escapes.
    const mask=raw.replace(/"(?:[^"\\]|\\.)*"/g,s=>" ".repeat(s.length));
    if (mask.split(":").length!==keys.length+1)
      throw Error("Repeated keys or nested objects are not supported.");
    if (data.openpool!==1 || /\d[.Ee]/.test(mask)) throw Error("Use the integer 1 for openpool.");
    if (keys.includes("profile") && (data.profile!==true || keys.length!==2))
      throw Error('A profile must contain only "openpool":1 and "profile":true.');
    if (keys.includes("enabled") && typeof data.enabled!=="boolean") throw Error("Use true or false for enabled.");
    if (keys.includes("labels")) {
      if (!Array.isArray(data.labels) || !data.labels.length || data.labels.length>8)
        throw Error("Use a list of one to eight issue labels.");
      data.labels.forEach((value,i)=>{
        const problem=typeof value==="string"?labelError(value,data.labels.slice(0,i)):"Expected text.";
        if (problem) throw Error("Label "+(i+1)+". "+problem);
      });
    }
    // Allowed keys are non-numeric and unique, so Object.keys preserves source order.
    const spans=new Map();
    for (const part of mask.matchAll(/:\s*(\[[^\]]*\]|true|false|1)/g)) {
      const end=part.index+part[0].length;
      spans.set(keys[spans.size],[end-part[1].length,end]);
    }
    if (spans.size!==keys.length) throw Error("Cannot safely edit this file.");
    return {raw,data,spans};
  }

  let imported=null, candidate=null, readId=0;
  // Bound only to this page's last explicit missing-file check. The response
  // says nothing about write access or whether the branch has since changed.
  let missingProject="", projectVersion=0;
  function clearProject() {
    projectVersion++;
    if (!missingProject) return;
    missingProject="";
    show("new-project",false);
    $("github-setup").open=false;
    $("project-root").removeAttribute("href");
    text("project-root",""); show("project-root",false);
    text("project-note",""); setupHint();
  }
  window.addEventListener("pagehide",clearProject);
  $("copy-path").onclick=()=>copy("project-path","Path copied","project-note");
  $("copy-project").onclick=()=>copy("minimum","JSON copied","project-note");
  if (!fileMode) $("new-project").onclick=()=>{
    if (!missingProject || missingProject!==parse()?.candidate || !canFind() ||
        imported || checked("setup")!=="project") return clearProject();
    const root=$("project-root");
    root.href="https://github.com/"+missingProject;
    root.textContent="Open "+missingProject+" on GitHub ↗";
    show("project-root",true);
    $("github-setup").open=true;
    setupHint();
    if ($("copy-config").disabled) return $("label-input").focus();
    $("github-setup").querySelector("summary").focus({preventScroll:true});
    $("minimum").scrollIntoView({block:"start"});
  };
  const dialog=$("config-dialog"), paste=$("config-paste"), picker=$("config-picker");
  function editConfig() {
    const {raw,data,spans}=imported;
    const edits=[], changes=[], additions=[];
    function set(key,value,prior) {
      const next=JSON.stringify(value);
      if (next===JSON.stringify(prior)) return;
      if (spans.has(key)) {
        const [start,end]=spans.get(key);
        changes.push("- "+key+" "+raw.slice(start,end));
        edits.push({start,end,next});
      } else additions.push(JSON.stringify(key)+":"+next);
      changes.push("+ "+key+" "+next);
    }
    if (!data.profile) {
      set("enabled",$("listing-enabled").checked,data.enabled ?? true);
      set("labels",labels,data.labels ?? defaults);
    }
    let output=raw;
    if (additions.length) {
      const start=Array.from(spans.values()).at(-1)[1];
      edits.push({start,end:start,next:","+additions.join(",")});
    }
    for (const {start,end,next} of edits.sort((a,b)=>b.start-a.start))
      output=output.slice(0,start)+next+output.slice(end);
    text("config-diff",changes.length?changes.join("\n"):"No changes to the original file.");
    return output;
  }

  function stageConfig(file,message,error=false) {
    candidate=file;
    $("apply-config").disabled=!file;
    text("import-preview",file?.raw ?? "");
    show("import-preview",!!file && !paste.value);
    text("import-status",message);
    $("import-status").classList.toggle("invalid",error);
  }
  function reviewConfig(raw) {
    if (!raw) return stageConfig(null,"Choose a file or paste JSON first.");
    try {
      const file=readConfig(raw), d=file.data;
      stageConfig(file,d.profile?"Contributor profile · credit only":
        (d.enabled===false?"Disabled project":"Enabled project")+" · "+
        (d.labels?d.labels.length+(d.labels.length===1?" label":" labels"):"default labels"));
    } catch (err) { stageConfig(null,err.message,true) }
  }
  function resetSource() {
    readId++;
    paste.value=picker.value="";
    stageConfig(null,"");
  }
  $("open-config").onclick=()=>{
    resetSource();
    text("config-title","Open existing file");
    text("apply-config","Edit a copy");
    show("config-source",true); show("discard-note",false);
    dialog.showModal();
  };
  $("cancel-import").onclick=$("cancel-config").onclick=()=>dialog.close();
  dialog.addEventListener("close",()=>{ if (!dialog.open) resetSource() });
  $("choose-config").onclick=()=>picker.click();
  picker.onchange=async()=>{
    const file=picker.files[0];
    if (!file) return;
    resetSource();
    if (file.size>maxConfig) return stageConfig(null,tooLarge,true);
    const id=readId;
    stageConfig(null,"Reading file…");
    try {
      const bytes=await file.arrayBuffer();
      if (id!==readId || !dialog.open) return;
      // Preserve a BOM so JSON.parse rejects it just as Python's UTF-8 decoder does.
      reviewConfig(new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(bytes));
    } catch {
      if (id===readId) stageConfig(null,"Cannot read the file. Choose a UTF-8 JSON file.",true);
    }
  };
  paste.ondrop=e=>e.preventDefault();
  paste.onpaste=e=>{
    const incoming=e.clipboardData.getData("text/plain");
    if (tooBig(incoming)) {
      e.preventDefault(); resetSource(); stageConfig(null,tooLarge,true);
    } else if (paste.selectionStart===0 && paste.selectionEnd===paste.value.length) {
      // Textareas normalize CRLF. Keep the complete paste for a byte-exact preview.
      e.preventDefault(); readId++; paste.value=incoming; reviewConfig(incoming);
    }
  };
  paste.oninput=()=>{
    readId++;
    if (tooBig(paste.value)) { resetSource(); stageConfig(null,tooLarge,true) }
    else reviewConfig(paste.value);
  };
  function switchFile(role,values,input) {
    dialog.close();
    $("setup").querySelector('input[value="'+role+'"]').checked=true;
    show("setup",!imported); show("open-config",!imported);
    show("config-session",!!imported);
    show("listing-control",!!imported && role==="project");
    text("config-kind",role==="profile"?"Profile copy":"Project copy");
    text("config-original",imported?.raw ?? "");
    labels=values;
    draft.value=input;
    setup();
    $(imported?"return-config":"open-config").focus();
  }
  $("apply-config").onclick=()=>{
    if (imported) {
      const {previous}=imported;
      imported=null;
      switchFile(previous.role,previous.labels,previous.input);
    } else if (candidate) {
      imported={...candidate,previous:{role:checked("setup"),labels,input:draft.value}};
      const {data}=imported;
      $("listing-enabled").checked=data.enabled!==false;
      switchFile(data.profile?"profile":"project",(data.labels ?? defaults).slice(),"");
    }
  };
  $("return-config").onclick=()=>{
    text("config-title","Return to draft?");
    text("apply-config","Discard copy");
    show("config-source",false); show("discard-note",true);
    $("apply-config").disabled=false;
    dialog.showModal();
    $("cancel-config").focus();
  };
  $("listing-enabled").onchange=updateFile;

  // Read one saved public GET /repos/{owner}/{repo}/issues?state=open page.
  // Keep only a slug, counts, numbers and matching labels. Never follow row URLs.
  const issuePageLimit=4*1024*1024, issueProject=$("impact-project"), issueFile=$("impact-file");
  let issuePage=null, issueRead=0;
  // Non-ASCII case folds that can match a printable ASCII policy in the registry.
  const folds={"ß":"ss","ſ":"s","ﬀ":"ff","ﬁ":"fi","ﬂ":"fl","ﬃ":"ffi","ﬄ":"ffl","ﬅ":"st","ﬆ":"st"};
  // In valid JSON every colon outside strings introduces one object member.
  // Count members again after parsing to catch overwritten keys at any depth.
  function issueRows(raw) {
    let fields=0, depth=0, quoted=false;
    for (let i=0; i<raw.length; i++) {
      const c=raw[i];
      if (quoted && c==="\\") { i++; continue; }
      if (c==='"') quoted=!quoted;
      if (quoted) continue;
      if ((c==="[" || c==="{") && ++depth>32) throw Error();
      if (c==="]" || c==="}") depth--;
      if (c===":") fields++;
    }
    const rows=JSON.parse(raw, (key,value)=>{
      if (value && typeof value==="object" && !Array.isArray(value))
        fields-=Object.keys(value).length;
      return value;
    });
    if (fields) throw Error();
    return rows;
  }
  function issueFacts(rows,example) {
    if (!Array.isArray(rows) || !rows.length || rows.length>100) throw Error();
    const seen=new Set(), issues=[];
    let project="";
    for (const row of rows) {
      if (typeof row.repository_url!=="string") throw Error();
      const slug=/^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)$/.exec(row.repository_url)?.[1];
      if (!repo(slug) || slug.split("/")[0].includes("--") || slug.toLowerCase().endsWith(".git") ||
          (project && slug!==project) || !Number.isSafeInteger(row.number) ||
          row.number<1 || seen.has(row.number) || row.state!=="open" || typeof row.locked!=="boolean" ||
          !Array.isArray(row.assignees) || !Array.isArray(row.labels)) throw Error();
      seen.add(row.number);
      project=slug;
      const names=row.labels.map(label=>label.name);
      if (names.some(name=>typeof name!=="string" || !name) || new Set(names).size!==names.length) throw Error();
      if (row.locked || row.assignee!=null || row.assignees.length || Object.hasOwn(row,"pull_request")) continue;
      const keys=names.map(name=>name.toLowerCase().replace(/[ßſﬀ-ﬆ]/g,c=>folds[c]));
      issues.push({number:row.number, keys:new Set(keys)});
    }
    const expected=parse(issueProject)?.candidate;
    if (!example && issueProject.value.trim() && expected?.toLowerCase()!==project.toLowerCase()) throw Error();
    return {project:example?"":project, total:rows.length, issues};
  }
  function clearIssues(message="") {
    ++issueRead;
    issuePage=null;
    text("impact-status",message);
    text("impact-change","");
    show("impact-report",false);
    show("impact-clear",!!message);
  }
  function showImpact(pending) {
    if (!issuePage) return;
    const {project,total,issues}=issuePage;
    const source=(project || "Fictional sample")+" · "+total+(total===1?" row":" rows");
    show("impact-report",!pending);
    show("impact-clear",true);
    if (pending) {
      text("impact-change","");
      return text("impact-status",source+". Finish editing the labels to compare.");
    }
    const before=imported?.data.enabled===false?[]:imported?.data.labels ?? defaults;
    const disabled=imported && !$("listing-enabled").checked;
    const after=disabled?[]:labels;
    const added=[], retained=[], removed=[];
    for (const {number,keys} of issues) {
      const matches=name=>keys.has(name.toLowerCase());
      const was=before.some(matches), now=after.some(matches);
      if (now) (was?retained:added).push(number);
      else if (was) removed.push(number);
    }
    const count=added.length+retained.length;
    text("impact-status",source+" · "+(disabled?"Listing disabled":count+" eligible in draft")+
      " · "+(retained.length+removed.length)+(imported?" in original file":" with defaults"));
    const groups=[["Newly included",added],["Still included",retained],["Removed",removed]];
    const change=$("impact-change");
    change.replaceChildren();
    for (const [title,items] of groups) {
      if (!items.length) continue;
      change.append((change.childNodes.length?"\n":"")+title+" ");
      items.forEach((number,index)=>{
        if (index) change.append(", ");
        if (!project) return change.append("#"+number);
        const link=document.createElement("a");
        link.href="https://github.com/"+project+"/issues/"+number;
        link.textContent="#"+number;
        link.target="_blank"; link.rel="noopener noreferrer";
        change.append(link);
      });
    }
    if (!change.childNodes.length) change.append(disabled?"No issues listed.":
      "No matches here. Check the spelling and whether any unassigned issues carry these labels.");
    const dedicated=labels.length===1 && labels[0]==="agent candidate";
    show("impact-narrow",!disabled && (dedicated || JSON.stringify(labels)===JSON.stringify(defaults)));
    text("impact-narrow",dedicated?"Restore default labels":"Use only “agent candidate”");
  }
  $("impact-narrow").onclick=()=>{
    if ($("impact-narrow").hidden || !issuePage || draft.value) return;
    labels=labels.length===1?defaults.slice():["agent candidate"];
    showLabels(labels.length===1?"Using only agent candidate.":"Restored default labels.");
  };
  $("impact-try").onclick=()=>{
    resetIssues();
    const rows=[["good first issue"],["help wanted","good first issue"],["agent candidate","docs"],
      ["help wanted"],["agent candidate"],["help wanted"]].map((labels,i)=>({
        repository_url:"https://api.github.com/repos/example/fiction",number:41+i,state:"open",
        labels:labels.map(name=>({name})),locked:i===3,assignees:i===4?[{}]:[]
      }));
    rows[5].pull_request={};
    issuePage=issueFacts(rows,true);
    showImpact($("copy-config").disabled);
  };
  $("impact-clear").onclick=()=>{resetIssues(); $("impact-try").focus()};
  issueProject.oninput=()=>{
    clearIssues();
    const candidate=parse(issueProject)?.candidate, link=$("impact-link");
    const name=candidate && !candidate.split("/")[0].includes("--") && !candidate.toLowerCase().endsWith(".git") ? candidate : null;
    if (name) link.href="https://api.github.com/repos/"+name+"/issues?state=open&per_page=100";
    else link.removeAttribute("href");
    show("impact-link",!!name);
  };
  function resetIssues() { issueProject.value=""; issueProject.oninput() }
  window.addEventListener("pagehide",resetIssues);
  async function readIssues(file,value) {
    clearIssues("Checking this page…");
    const ticket=issueRead;
    try {
      if (file) {
        if (file.size>issuePageLimit) throw Error();
        const bytes=await file.arrayBuffer();
        if (ticket!==issueRead) return;
        value=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
      } else if (value.length>issuePageLimit || new TextEncoder().encode(value).length>issuePageLimit) throw Error();
      const rows=issueRows(value);
      if (Array.isArray(rows) && !rows.length) return clearIssues("Empty page. No rows to compare.");
      issuePage=issueFacts(rows,false);
      showImpact($("copy-config").disabled);
    } catch {
      if (ticket!==issueRead) return;
      clearIssues("Use one unmodified page of open GitHub issues for this repository. Check the repository name and the 4 MiB limit.");
    }
  }
  $("impact-choose").onclick=()=>issueFile.click();
  issueFile.onchange=()=>{
    const file=issueFile.files[0];
    issueFile.value="";
    if (file) readIssues(file);
  };
  $("impact-paste").onpaste=event=>{
    event.preventDefault();
    readIssues(null,event.clipboardData.getData("text/plain"));
  };
  $("impact-paste").oninput=event=>{event.target.value=""; clearIssues("Paste public GitHub JSON or choose a file.")};
  $("impact-paste").ondrop=event=>event.preventDefault();

  function updateFile() {
    const role=checked("setup"), project=role==="project";
    const value=draft.value;
    const error=value?labelError(value):labels.length?"":"Add at least one label.";
    draft.setAttribute("aria-invalid",String(!!error));
    text("label-error",error);
    $("label-add").disabled=!value || !!error;
    for (const btn of examples) btn.disabled=!!value || !!labelError(btn.textContent);
    let pending=project && (!!value || !!error);
    const config={openpool:1};
    if (role==="profile") config.profile=true;
    else if (role==="disabled") config.enabled=false;
    else if (labels.length!==defaults.length || labels.some((s,i)=>s!==defaults[i])) config.labels=labels;
    if (project) text("file-guide",(!pending && !config.labels?"Default labels are built in. ":"")+
      "Already have a simple file? Edit only the labels. Keep advanced policies intact.");
    show("config-diff",!!imported);
    text("config-diff",pending?"Finish editing labels to compare changes.":"");
    if (imported) text("file-guide",!project?"Profile only. Your project draft is separate.":
      !$("listing-enabled").checked?"Disabled. Editing labels keeps this project unlisted.":
      imported.data.enabled===false?"This change will enable the project if committed.":"Listing enabled in this file.");
    const output=pending?"":imported?editConfig():JSON.stringify(config);
    const oversize=tooBig(output);
    pending ||= oversize;
    text("minimum",pending?"":output);
    show("minimum",!pending);
    show("label-pending",pending);
    text("label-pending",oversize?"Above 64 KiB. Reduce the edit or shorten whitespace in the original first.":!value?"Choose a label to create the file.":error?
      "Fix or clear the label to export.":"Press Enter or Add to include this label.");
    for (const id of ["copy-config","save-zip","save-config","copy-project"]) $(id).disabled=pending;
    if (project) showImpact(pending);
    text("project-note","");
    text("setup-note","");
  }
  function showLabels(message) {
    const chips=$("label-chips");
    chips.replaceChildren();
    labels.forEach((value,i)=>{
      const li=document.createElement("li"), remove=document.createElement("button");
      remove.type="button";
      remove.setAttribute("aria-label","Remove "+value);
      remove.append(value,glyph("close"));
      remove.onclick=()=>{
        labels.splice(i,1);
        showLabels("Removed "+value+".");
        (chips.children[i]?.firstChild || draft).focus();
      };
      li.append(remove);
      chips.append(li);
    });
    text("label-count",labels.length+" / 8");
    text("label-status",message);
    show("label-credit",labels.some(s=>s.toLowerCase()==="openpool:accepted"));
    updateFile();
  }
  function addLabel(value) {
    if (labelError(value)) return;
    labels.push(value);
    draft.value="";
    showLabels("Added "+value+".");
    draft.focus();
  }
  draft.oninput=updateFile;
  draft.onkeydown=e=>{
    e.stopPropagation(); // A slash in a label must not focus directory search.
    if (e.isComposing) return;
    if (e.key==="Enter") { e.preventDefault(); addLabel(draft.value) }
    if (e.key==="Escape") { draft.value=""; updateFile() }
  };
  $("label-add").onclick=()=>addLabel(draft.value);
  for (const btn of examples) {
    btn.prepend(glyph("plus"));
    btn.setAttribute("aria-label","Add "+btn.textContent);
    btn.onclick=()=>addLabel(btn.textContent);
  }
  $("label-reset").onclick=()=>{
    labels=defaults.slice();
    draft.value="";
    showLabels("Default labels restored.");
    draft.focus();
  };
  function checkTarget() {
    // A URL fragment only offers a shortcut. It cannot verify a repository
    // or identify a file selected later from the user's computer.
    const back=$("check-project");
    if (!back) return;
    const hint=location.hash.slice(1);
    const slug=!imported && checked("setup")==="project" && repo(hint) &&
      !hint.split("/")[0].includes("--") && !hint.toLowerCase().endsWith(".git") ? hint : "";
    back.href="../check/index.html"+(slug?"#"+slug:"");
    back.textContent=slug?"Check "+slug:"Check the public file";
  }
  function setup() {
    checkTarget();
    const role=checked("setup"), project=role==="project";
    resetIssues();
    if (!project || imported) {
      clearProject();
      $("github-setup").open=false;
    }
    show("credit",role==="profile"); show("labels",project);
    if (project) showLabels("");
    else {
      $("label-chips").replaceChildren();
      text("label-status","");
      text("file-guide",role==="disabled"?'In your existing project file, set "enabled" to false. Keep all other rules.':
        "Keep any existing project policy. A profile needs its own file.");
      updateFile();
    }
    for (const [id,label] of [
      ["save-zip","Download ZIP with .github/openpool.json · "+role],
      ["save-config","Raw JSON · Download "+role+" openpool.json"],
      ["copy-config","Copy "+role+" config"]
    ]) {
      $(id).title=label;
      $(id).setAttribute("aria-label",label);
    }
    setupHint();
  }
  $("setup").onchange=setup;
  $("profile-help").onclick=()=>{
    if (imported) {
      text("setup-note","Return to your draft before switching files.");
      $("return-config").focus();
      return;
    }
    $("profile").checked=true;
    setup();
    $("profile").focus({preventScroll:true});
    $("add").scrollIntoView({block:"start"});
  };
  setup();

  function crc32(data) {
    let crc=-1;
    for (const b of data) {
      crc^=b;
      for(let i=0;i<8;i++) crc=(crc>>>1)^((crc&1)?0xedb88320:0);
    }
    return ~crc>>>0;
  }
  // One stored ASCII path, fixed DOS epoch. No manifest or extra entries.
  function configZip(config) {
    const utf8=new TextEncoder(), path=utf8.encode(".github/openpool.json"), data=utf8.encode(config);
    const crc=crc32(data), central=30+path.length+data.length, end=central+46+path.length;
    const bytes=new Uint8Array(end+22), view=new DataView(bytes.buffer);
    const u16=(at,n)=>view.setUint16(at,n,true), u32=(at,n)=>view.setUint32(at,n,true);
    u32(0,0x04034b50); u32(central,0x02014b50); u16(central+4,20);
    for(const h of [4,central+6]) { // Shared fields starting at version needed
      u16(h,20); u16(h+8,0x21); u32(h+10,crc);
      u32(h+14,data.length); u32(h+18,data.length); u16(h+22,path.length);
    }
    bytes.set(path,30); bytes.set(data,30+path.length); bytes.set(path,central+46);
    u32(end,0x06054b50); u16(end+8,1); u16(end+10,1);
    u32(end+12,end-central); u32(end+16,central);
    return new Blob([bytes],{type:"application/zip"});
  }
  $("save-zip").onclick=()=>{
    saveFile(configZip($("minimum").textContent),"openpool-"+checked("setup")+".zip");
    text("setup-note","Extract the ZIP into a new folder. Review changes before committing.");
  };
  $("copy-config").onclick=()=>copy("minimum","Config copied");
  $("save-config").onclick=()=>{
    saveFile(new Blob([$("minimum").textContent],{type:"application/json"}),"openpool.json");
    text("setup-note","Review openpool.json before adding it to .github/.");
  };
  if (fileMode) {
    // Keep only the real configuration controls. Ignore all incoming directory
    // fragments, including on history navigation. No search or polling here.
    for (const id of ["explore","studio","jump"]) show(id,false);
    text("headline","Set up a repository");
    document.querySelector(".welcome p").textContent =
      "Create .github/openpool.json or edit a copy. The original stays untouched.";
    text("add-title","File type");
    const link=$("list");
    link.href="../examples/try/index.html";
    link.textContent="Try the issue picker →";
    show("offline-steps",true);
    if ($("check-project")) {
      window.addEventListener("hashchange",checkTarget);
      checkTarget();
    }
    show("example-config",true);
    $("example-config").onclick=()=>{
      $("open-config").click();
      paste.value=JSON.stringify({openpool:1,enabled:false,labels:["docs","tests"]},null,2);
      reviewConfig(paste.value);
      $("apply-config").focus();
    };
    $("apply-config").addEventListener("click",()=>show("example-config",!imported));
    return;
  }
  // The selected card, never a file, supplies the identity used for a request.
  const kitDialog=$("kit-dialog"), kitInput=$("kit-input"), kitFile=$("kit-file");
  let kitSelection, savedKit, reviewedKit, kitRead=0;
  function kitNotice(value,bad=false) {
    text("kit-notice",value);
    $("kit-notice").classList.toggle("error",bad);
  }
  function clearSavedKit() {
    kitRead++;
    cancel("restore");
    savedKit=reviewedKit=null;
    text("kit-settings",""); text("kit-current",""); kitNotice("");
    show("review-kit",true); show("rebuild-kit",false);
    $("review-kit").disabled=$("rebuild-kit").disabled=true;
  }
  function closeSavedKit() {
    clearSavedKit();
    kitSelection=null;
    kitInput.value=kitFile.value="";
    kitDialog.close();
  }
  $("open-kit").onclick=()=>{
    if (!preview || jobs.has("kit")) return;
    clearSavedKit();
    kitSelection=preview;
    text("kit-subject",(preview.item.kind==="repo"?"":"@")+preview.item.slug);
    kitDialog.showModal();
  };
  $("close-kit").onclick=closeSavedKit;
  kitDialog.oncancel=e=>{ e.preventDefault(); closeSavedKit() };
  function kitTooLarge(s) {
    return s.length>1024 || kitText.encode(s).length>1024;
  }
  function kitNode(tag, value) {
    const node=document.createElement(tag);
    node.textContent=value;
    return node;
  }
  function kitTime(label, iso) {
    const date=new Date(iso).toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric",timeZone:"UTC"});
    const tag=kitNode("time",label+" "+date+" · "+iso.slice(11,19)+" UTC");
    tag.dateTime=iso;
    return tag;
  }
  function showKitRecord(item, layout, theme) {
    const panel=$("kit-current");
    const themes=new Set(["light","dark",theme]);
    const phone=layout==="wide" || (layout==="poster" && item.kind==="contributor");
    const counts=document.createElement("dl");
    for (const key of metrics(item)) {
      const part=document.createElement("div");
      const label=key==="available"?"candidates":key==="merged"?"merged PRs":key;
      part.append(kitNode("dt",label)," ",kitNode("dd",fmt(item[key])));
      counts.append(part);
    }
    const sizes=phone?"phone and desktop":"all screens";
    panel.replaceChildren(kitTime("Checked",item.asOf),counts,
      kitNode("span",((phone?2:1)*themes.size)+" images for "+sizes+" · "+[...themes].join(", ")));
  }
  function inspectKit(raw) {
    clearSavedKit();
    if (!raw) return;
    if (kitTooLarge(raw)) {
      kitInput.value="";
      return kitNotice("The refresh file must be at most 1 KiB.",true);
    }
    let m;
    try {
      m=JSON.parse(raw);
      // Generated fields contain no whitespace. Reject duplicate keys, numeric
      // coercion and extra properties, even escaped or path-like overrides.
      if (!(m && m.openpoolKit===1 && Object.keys(m).length===8 &&
        JSON.stringify(m)===raw.replace(/[ \r\n\t]/g,"") &&
        (m.kind==="repo"?repo(m.slug):m.kind==="contributor" && login(m.slug)) &&
        !m.slug.split("/")[0].includes("--") && !m.slug.toLowerCase().endsWith(".git") &&
        typeof m.layout==="string" && Object.hasOwn(size,m.layout) &&
        ["light","dark","midnight","mono"].includes(m.theme) && ["svg","png"].includes(m.format) &&
        typeof m.sample==="boolean" && typeof m.asOf==="string" &&
        /^(?!0000)\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(m.asOf) &&
        new Date(m.asOf).toISOString()===m.asOf.replace("Z",".000Z"))) throw Error();
    } catch { return kitNotice("Unsupported file. Use the unmodified openpool-kit.json from a README kit.",true) }
    const subject=(m.sample?"Sample · ":"")+(m.kind==="repo"?"":"@")+m.slug;
    const settings=$("kit-settings");
    settings.append(kitNode("strong",subject),
      kitNode("span",m.layout[0].toUpperCase()+m.layout.slice(1)+" · "+m.format.toUpperCase()+" · "+m.theme+" fallback"),
      kitTime("Saved",m.asOf));
    if (m.sample!==(mode==="fixture")) return kitNotice("Sample and public kits must stay separate.",true);
    if (m.kind!==kitSelection.item.kind || m.slug!==kitSelection.item.slug)
      return kitNotice("This kit belongs to another listing. Close this window and select it first.",true);
    savedKit=m;
    $("review-kit").disabled=false;
    kitNotice("Check that the owner is still the same. Review reads the latest record in this directory.");
  }
  kitInput.oninput=()=>inspectKit(kitInput.value);
  kitInput.ondrop=e=>e.preventDefault();
  kitInput.onpaste=e=>{
    const raw=e.clipboardData.getData("text/plain");
    if (kitTooLarge(raw)) { e.preventDefault(); inspectKit(raw) }
  };
  $("choose-kit").onclick=()=>kitFile.click();
  kitFile.onchange=async()=>{
    const file=kitFile.files[0];
    if (!file) return;
    kitInput.value=kitFile.value="";
    clearSavedKit();
    if (!file.size || file.size>1024) return kitNotice("Choose a nonempty refresh file up to 1 KiB.",true);
    const request=kitRead;
    try {
      const bytes=await file.arrayBuffer();
      if (request===kitRead) inspectKit(kitDecoder.decode(bytes));
    } catch {
      if (request===kitRead) kitNotice("Cannot read this UTF-8 refresh file.",true);
    }
  };
  function kitFailure(code) {
    reviewedKit=null;
    text("kit-current","");
    show("rebuild-kit",false); show("review-kit",true);
    $("review-kit").disabled=false;
    kitNotice(code==="changed"?"The record or directory mode changed. Review again or reload the studio.":
      code==="kitProtocol"?kitProtocol:
      code==="staleKit"?"The record is incomplete, expired or older than the saved kit.":
      errors[code]||"Cannot validate the kit. No download started.",true);
  }
  $("review-kit").onclick=()=>{
    if (!savedKit || kitSelection!==preview || jobs.has("restore")) return;
    if (savedKit.sample!==(mode==="fixture")) return kitFailure("changed");
    $("review-kit").disabled=true;
    kitNotice("Reading the selected listing…");
    run("restore",async(signal,active)=>{
      const selected=kitSelection.item;
      const res=await fetch("/v1/"+selected.kind+"s/"+selected.slug,{...options,signal,mode:"same-origin"});
      if (res.status===404) throw Error("missing");
      if (!res.ok) throw Error("unavailable");
      if (res.headers.get("X-OpenPool-Discovery")!==mode) throw Error("changed");
      const item=metric(await res.json());
      if (!active()) return;
      if (item.kind!==selected.kind || item.slug!==selected.slug) throw Error("missing");
      currentKit(item,savedKit.asOf>selected.asOf?savedKit.asOf:selected.asOf);
      const {layout,theme,format}=savedKit;
      reviewedKit={item,layout,theme,format,mode};
      showKitRecord(item,layout,theme);
      kitNotice("Replace the image folder and the README block together to keep the alternative text up to date.");
      show("review-kit",false); show("rebuild-kit",true);
      $("rebuild-kit").disabled=false;
      $("kit-current").focus();
    },kitFailure);
  };
  $("rebuild-kit").onclick=()=>{
    if (!reviewedKit || kitSelection!==preview || jobs.has("restore")) return;
    if (reviewedKit.mode!==mode) return kitFailure("changed");
    $("rebuild-kit").disabled=true;
    kitNotice("Preparing all images from the reviewed snapshot…");
    run("restore",async(signal,active)=>{
      const v=reviewedKit, blob=await getKit(v,signal,true);
      if (!active() || kitSelection!==preview) return;
      saveFile(blob,fileName(v)+".zip");
      closeSavedKit();
      text("feedback","Rebuilt from "+v.item.asOf+". Extract separately. Replace the whole image folder and update the README snippet from the included .md file so its alternative text matches.");
    },kitFailure);
  };

  for(const id of ["format","layout","theme"]) $(id).onchange=render;
  for(const id of ["snippet","target"]) $(id).onchange=snippet;
  $("download").onclick=()=>download();
  $("variant").onclick=()=>download(true);
  $("kit").onclick=downloadKit;
  $("copy").onclick=()=>{ if (preview) copy("code","Copied "+({md:"Markdown",html:"HTML",url:"image URL"})[checked("snippet")]) };
  $("zoom").onclick=()=>{
    if (!preview) return;
    text("zoom-title",preview.item.slug+" · "+dims(preview.layout));
    $("large-frame").replaceChildren($("frame").firstElementChild.cloneNode());
    $("large").showModal();
  };
  $("dismiss").onclick=()=>$("large").close();
  $("large").onclose=()=>$("large-frame").replaceChildren();
  $("share").onclick=async()=>{
    const v=preview;
    if (!v) return;
    const fragment=["#preview",v.item.kind,v.item.slug,v.layout,v.theme,v.format].join("/");
    const link=location.origin+"/"+fragment;
    try {
      await navigator.clipboard.writeText(link);
      if (preview!==v) return;
      show("manual-link",false);
      toast(ownOrigin || mode==="fixture"?"Local preview link copied · Open on this server":"Preview link copied");
    } catch {
      if (preview!==v) return;
      const field=$("manual-link");
      field.value=link; field.hidden=false; field.focus(); field.select();
      toast("Clipboard unavailable. Copy the selected preview link.");
    }
  };
  function navigate(initial=false) {
    closeOwner();
    const hash=location.hash;
    if (hash==="#add" && !initial) return;
    clearProject();
    query.value=""; query.placeholder=placeholder;
    if (!hash || hash==="#add") return search();
    const parts=hash.length<=190?hash.split("/"):[];
    const [format,theme,layout]=parts.splice(-3).reverse();
    const [prefix,kind,...path]=parts, slug=path.join("/");
    if (prefix!=="#preview" || !(kind==="repo"?repo(slug):kind==="contributor" && login(slug)) ||
        path[0].includes("--") || slug.toLowerCase().endsWith(".git") || !Object.hasOwn(size,layout) ||
        !["light","dark","midnight","mono"].includes(theme) || !Object.hasOwn(types,format)) {
      clearTimeout(debounce); cancel("directory");
      requested=selected=null; rows=[]; list();
      $("check").disabled=false;
      for (const id of ["clear","profile-help","check","help"]) show(id,false);
      setupHint(); note("Invalid preview link. Search for a project or contributor.",true);
      blank("This preview link is invalid.");
      if (!mode) text("mode","Invalid link");
      return;
    }
    for (const [id,value] of Object.entries({layout,theme,format}))
      $(id).querySelector('input[value="'+value+'"]').checked=true;
    search(0,{kind,slug},true);
  }
  window.addEventListener("hashchange",()=>navigate());
  window.addEventListener("pageshow",e=>{ if (e.persisted && location.hash.startsWith("#preview/")) navigate() });
  navigate(true);
})();

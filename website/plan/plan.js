"use strict";

// Parse the raw spelling. URL normalization could erase a dot segment or a port.
function tokenCount(raw, min = 0) {
  return /^(0|[1-9][0-9]{0,7})$/.test(raw) && Number(raw) >= min && Number(raw) <= 10000000
    ? Number(raw) : null;
}

function parseIssues(raw, existing) {
  if (raw.length > 4096) throw Error("Paste at most 10 links, one per line.");
  const ids = new Set(existing);
  const projects = new Set(existing.map(id => id.split("#")[0]));
  const rows = [];
  const pattern = /^https:\/\/github\.com\/([a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?)\/([a-z0-9_.-]{1,100})\/issues\/([1-9][0-9]{0,9})\/?(?:[ \t]+([0-9]+))?$/;
  raw.split(/\r?\n/).forEach((line,i) => {
    const value = line.replace(/^[ \t]+|[ \t]+$/g,"");
    if (!value) return;
    const fail = message => { throw Error("Line "+(i+1)+" — "+message); };
    const m = /^[\x20-\x7e\t]+$/.test(value) && pattern.exec(value.toLowerCase());
    if (!m || m[1].includes("--") || [".",".."].includes(m[2]) || m[2].endsWith(".git"))
      fail("Use a plain https://github.com/owner/repo/issues/123 link. Leave out titles, comments and extra parameters.");
    const slug = m[1]+"/"+m[2], id = slug+"#"+m[3];
    if (ids.has(id)) fail("That issue is already in the list.");
    if (ids.size >= 10) fail("Keep at most 10 issues.");
    if (projects.add(slug).size > 5) fail("Keep at most 5 projects.");
    if (m[4] && tokenCount(m[4],1) === null) fail("Use 1 to 10,000,000 whole tokens without separators.");
    ids.add(id);
    rows.push({id, estimate:m[4] || ""});
  });
  if (!rows.length) throw Error("Enter at least one issue link.");
  return rows;
}

// Match the studio's count and impact ties. Visit sets containing earlier rows first.
function pick(rows, budget, goal) {
  if (!rows.length || rows.length>10 || !Number.isSafeInteger(budget) || budget<0 || budget>10000000 ||
      rows.some(r=>!Number.isSafeInteger(r.cost) || r.cost<1 || r.cost>10000000 ||
        (r.impact!==null && (!Number.isInteger(r.impact) || r.impact<1 || r.impact>5)))) return null;
  const many = goal==="count" || goal==="impact";
  let best = null;
  for (let mask=(1<<rows.length)-1; mask>0; mask--) {
    if (!many && (mask & (mask-1))) continue;
    const chosen = rows.filter((r,i)=>mask & (1<<(rows.length-1-i)));
    if (!many && goal!=="single" && chosen[0].id!==goal) continue;
    const cost = chosen.reduce((sum,r)=>sum+r.cost,0);
    if (cost>budget || (goal==="impact" && chosen.some(r=>r.impact===null))) continue;
    const score = goal==="impact" ? chosen.reduce((sum,r)=>sum+r.impact,0) : chosen.length;
    if (!best || score>best.score || (score===best.score && cost<best.cost))
      best = {chosen,cost,score};
  }
  return best;
}

const kinds = ["docs","tests","code","maintenance","design"];
const sizes = ["small","medium","large"];
function requestFor(options) {
  if (options.length<2 || options.length>10 ||
      options.some(o=>!kinds.includes(o.kind) || !sizes.includes(o.size))) return "";
  return JSON.stringify({
    instruction:"Choose one letter for discussion based on kind and size. Keep tools off. Do not open links, start work or claim anything. Reply with the letter only.",
    options: options.map((o,i)=>({letter:String.fromCharCode(65+i),kind:o.kind,size:o.size}))
  },null,2);
}

if (typeof document !== "undefined") {
  const $ = id=>document.getElementById(id);
  const fmt = n=>n.toLocaleString("en-US");
  const make = (tag, text="", cls="") => {
    const el=document.createElement(tag);
    el.textContent=text;
    el.className=cls;
    return el;
  };
  const sample = [
    ["example/core#3",2000,2,"docs","medium"],
    ["example/core#4",2000,3,"tests","medium"],
    ["example/core#5",1000,1,"docs","small"],
    ["example/core#6",3000,5,"code","medium"],
    ["example/tools#2",4000,4,"tests","large"]
  ];
  const normalHint = $("budgetNote").textContent;
  const goal = $("goal"), links = $("links"), chat = $("chat");
  let items=[], demo=false, ticket=null, clock=null;

  function invalidate(message="") {
    if (!ticket) return;
    ticket=null;
    clearInterval(clock);
    chat.close();
    $("request").value="";
    $("options").replaceChildren();
    $("feedback").textContent="";
    $("expired").textContent=message;
  }

  function reset(useSample=false) {
    invalidate();
    items=[];
    demo=useSample;
    $("rows").replaceChildren();
    $("problem").textContent="";
    $("links").removeAttribute("aria-invalid");
    $("total").value=demo?"4000":"";
    $("reserve").value=demo?"250":"0";
    goal.value="count";
    links.value="";
    if (demo) sample.forEach(([id,cost,impact,kind,size])=>addRow({id,estimate:String(cost),impact,kind,size}));
    listChanged();
  }

  function listChanged() {
    const previous=goal.value;
    goal.querySelector("optgroup")?.remove();
    if (items.length) {
      const group=document.createElement("optgroup");
      group.label="Choose one yourself";
      items.forEach(r=>group.append(new Option(r.id,r.id)));
      goal.append(group);
    }
    const missing=goal.querySelector('[value="missing"]');
    if (missing && previous!=="missing") missing.remove();
    if (![...goal.options].some(o=>o.value===previous)) {
      const hold = new Option("Issue removed · choose again","missing");
      hold.disabled=true;
      goal.add(hold);
      goal.value="missing";
    } else goal.value=previous;
    refresh();
  }

  function addRow({id,estimate,impact,kind,size}) {
    const li=make("li"), title=make("div","","identity");
    title.append(make("b",id));
    if (!demo) {
      const check=make("a","Check project ↗");
      const project=id.split("#")[0];
      check.href="../check/index.html#"+project;
      check.target="_blank";
      check.rel="noopener noreferrer";
      check.setAttribute("aria-label","Check project "+project+" in a new tab");
      title.append(check);
    }
    const input=make("input");
    input.inputMode="numeric";
    input.autocomplete="off";
    input.placeholder="Tokens";
    input.value=estimate;
    const rating=make("select");
    rating.autocomplete="off";
    rating.add(new Option("—",""));
    for (let i=1;i<=5;i++) rating.add(new Option(String(i),String(i)));
    rating.value=impact?String(impact):"";
    const remove=make("button","×","remove");
    remove.type="button";
    remove.setAttribute("aria-label","Remove "+id);
    const item={id,input,rating,kind,size};
    remove.onclick=()=>{
      const i=items.indexOf(item);
      items.splice(i,1);
      li.remove();
      if (demo && !items.length) reset();
      else listChanged();
      (items[i]?.input || items[i-1]?.input || links).focus();
    };
    li.append(title);
    for (const [name,el] of [["Est. tokens",input],["Impact",rating]]) {
      const label=make("label");
      el.setAttribute("aria-label",name+" for "+id);
      label.append(make("span",name),el);
      li.append(label);
    }
    li.append(remove);
    items.push(item);
    $("rows").append(li);
  }

  function read() {
    const total=tokenCount($("total").value);
    const reserve=tokenCount($("reserve").value);
    const rows=items.map(({id,input,rating,kind,size})=>({
      id,cost:tokenCount(input.value,1),impact:rating.value?Number(rating.value):null,kind,size
    }));
    const invalid=rows.some(r=>r.cost===null);
    const error=total===null || reserve===null ||
      reserve>total || invalid || links.value!=="" || !rows.length;
    return {total,reserve,rows,invalid,error};
  }

  function refresh() {
    invalidate();
    $("expired").textContent="";
    const {total,reserve,rows,invalid,error}=read();
    if (goal.value!=="missing") goal.querySelector('[value="missing"]')?.remove();
    $("jump").hidden=!rows.length;
    const pending=links.value!=="";
    $("sample").hidden=demo || items.length>0 || pending || $("total").value!=="" || $("reserve").value!=="0";
    $("clear").hidden=!$("sample").hidden;
    $("clear").textContent=demo?"Start blank":"Clear all";
    $("demo").hidden=!demo;
    $("checkNote").hidden=demo;
    $("table").hidden=!rows.length;
    $("entry").hidden=demo || rows.length>=10;
    $("discard").hidden=!pending;
    $("count").textContent=rows.length+" / 10";
    const badTotal=total===null && $("total").value!=="";
    const badReserve=reserve===null || (total!==null && reserve>total);
    $("total").setAttribute("aria-invalid",String(badTotal));
    $("reserve").setAttribute("aria-invalid",String(badReserve));
    $("budgetNote").classList.toggle("error",badTotal || badReserve);
    $("budgetNote").textContent=badTotal || reserve===null ? "Use whole numbers from 0 to 10,000,000 without commas." :
      badReserve?"Reserve cannot exceed the total.":normalHint;
    items.forEach((r,i)=>r.input.setAttribute("aria-invalid",String(rows[i].cost===null)));
    $("rating").classList.toggle("error",invalid);
    $("rating").textContent=invalid?"Enter 1 to 10,000,000 whole tokens for each issue. Impact is optional.":
      "Impact is optional. Rate it from 1 to 5, with 5 highest.";
    $("chosen").replaceChildren();
    $("breakdown").hidden=error || goal.value==="missing";
    $("ask").hidden=true;
    $("why").textContent="";
    const budget=total-reserve;
    if ($("breakdown").hidden) {
      for (const id of ["cost","saved","left"]) $(id).textContent="";
      for (const id of ["allocation","held"]) $(id).setAttribute("width","0");
      $("held").setAttribute("x","0");
      if (goal.value==="missing") {
        $("amount").textContent="Issue removed";
        $("caption").textContent="Choose a goal or a different issue.";
        return;
      }
      $("amount").textContent=pending?"Pending links":badTotal || badReserve?"Check budget":
        total===null?"Set a budget":invalid?"Add estimates":fmt(budget)+" available";
      $("caption").textContent=pending?"Add or discard your paste to calculate a plan.":
        badTotal || badReserve?"Fix the token amounts to continue.":
        total===null?"Enter a total and add issues to see what fits.":
        invalid?"Each issue needs a token estimate.":"Add issues to compare their estimated costs.";
      return;
    }
    const key=goal.value, best=pick(rows,budget,key);
    const cost=best?.cost || 0;
    $("cost").textContent=fmt(cost);
    $("saved").textContent=fmt(reserve);
    $("left").textContent=fmt(budget-cost);
    const width=total?1000*cost/total:0;
    $("allocation").setAttribute("width",width);
    $("held").setAttribute("x",width);
    $("held").setAttribute("width",total?1000*reserve/total:0);
    const fits=rows.filter(r=>r.cost<=budget);
    $("ask").hidden=fits.length<2;
    const exact=key.includes("#");
    const rated=key==="impact";
    $("amount").textContent=best ? best.chosen.length+(best.chosen.length===1?" issue":" issues") :
      !budget?"No tokens left":exact?"Over budget":fits.length && rated?"Add impact ratings":"No issue fits";
    $("caption").textContent=best?fmt(cost)+" of "+fmt(budget)+" available tokens":
      exact && budget?"The selected issue needs "+fmt(rows.find(r=>r.id===key).cost-budget)+" more tokens.":
      fits.length && rated?"Rate at least one issue that fits.":"The lowest estimate is "+fmt(Math.min(...rows.map(r=>r.cost)))+" tokens.";
    if (!best) return;
    best.chosen.forEach(r=>{
      const li=make("li");
      li.append(make("strong",r.id),make("span",fmt(r.cost)));
      $("chosen").append(li);
    });
    $("why").textContent=exact?"Your choice fits the estimate.":
      (rated?best.score+" impact points. Unrated issues are excluded. ":key==="count"?
        "The most issues that fit. ":"The lowest individual estimate. ")+
      (key==="single"?"Ties follow list order.":"Ties favor lower cost, then list order.");
  }

  $("jump").onclick=()=>{
    goal.focus({preventScroll:true});
    document.querySelector("aside").scrollIntoView();
  };
  $("edit").onclick=()=>{$("total").focus({preventScroll:true});window.scrollTo(0,0);};
  $("sample").onclick=()=>{
    reset(true);
    if ($("jump").offsetWidth) $("jump").click();
    else $("clear").focus();
  };
  $("clear").onclick=()=>{
    if (demo) {reset();$("sample").focus();}
    else $("confirm").showModal();
  };
  $("cancel").onclick=()=>$("confirm").close();
  $("erase").onclick=()=>{$("confirm").close();reset();$("total").focus();};
  $("discard").onclick=()=>{
    links.value="";
    links.removeAttribute("aria-invalid");
    $("problem").textContent="";
    refresh();
    links.focus();
  };
  $("add").onclick=()=>{
    try {
      const batch=parseIssues(links.value,items.map(r=>r.id));
      batch.forEach(addRow);
      links.value="";
      $("problem").textContent="";
      links.removeAttribute("aria-invalid");
      listChanged();
      (items.find(r=>!r.input.value)?.input || goal).focus();
    } catch (err) {
      refresh();
      $("problem").textContent=err.message;
      links.setAttribute("aria-invalid","true");
      links.focus();
    }
  };
  document.querySelector("main").addEventListener("input",e=>{
    if (e.target===links) {
      $("problem").textContent="";
      links.removeAttribute("aria-invalid");
    }
    refresh();
  });
  document.querySelector("main").addEventListener("paste",e=>{
    if (e.target.inputMode==="numeric" && /[\r\n]/.test(e.clipboardData?.getData("text/plain") || "")) {
      e.preventDefault();
      // A text input would silently join two numbers separated by a newline.
      e.target.value="";
      refresh();
      if (e.target===$("total")) {
        $("total").setAttribute("aria-invalid","true");
        $("budgetNote").classList.add("error");
        $("budgetNote").textContent="Paste a single whole number for the total.";
      }
    }
  });

  function fresh() {
    if (!ticket) return false;
    const age=Date.now()-ticket.wall, elapsed=performance.now()-ticket.mono;
    if (age<0 || elapsed<0 || Math.max(age,elapsed)>=120000 || ticket.snapshot!==JSON.stringify([read(),goal.value])) {
      invalidate("The chat key expired or the plan changed. Open a fresh request.");
      return false;
    }
    return true;
  }

  function preview() {
    if (!fresh()) return;
    const data=ticket.fields.map(([kind,size])=>({kind:kind.value,size:size.value}));
    const request=requestFor(data);
    $("request").value=request;
    $("request").placeholder="Choose a kind and size for each option.";
    $("copy").disabled=!request;
    $("feedback").textContent="";
  }

  $("ask").onclick=()=>{
    const view=read();
    if (view.error) return refresh();
    const fits=view.rows.filter(r=>r.cost<=view.total-view.reserve);
    if (fits.length<2) return refresh();
    ticket={wall:Date.now(),mono:performance.now(),snapshot:JSON.stringify([view,goal.value]),fields:[]};
    fits.forEach((r,i)=>{
      const row=make("div","","candidate");
      row.append(make("strong",String.fromCharCode(65+i)+" · "+r.id));
      const fields=[];
      for (const [name,choices,value] of [["Kind",kinds,r.kind],["Size",sizes,r.size]]) {
        const select=make("select"), label=make("label",name);
        select.setAttribute("aria-label",name+" for "+r.id);
        select.add(new Option("Choose",""));
        choices.forEach(c=>select.add(new Option(c,c)));
        select.value=value || "";
        select.oninput=preview;
        label.append(select);
        row.append(label);
        fields.push(select);
      }
      ticket.fields.push(fields);
      $("options").append(row);
    });
    $("expired").textContent="";
    preview();
    chat.showModal();
    chat.scrollTop=0;
    clock=setInterval(fresh,1000);
  };
  $("dismiss").onclick=$("close").onclick=()=>invalidate();
  chat.oncancel=e=>{e.preventDefault();invalidate();};
  $("copy").onclick=async()=>{
    if (!fresh() || document.hidden) return;
    preview();
    const current=ticket, request=$("request").value;
    if (!request) return;
    try {
      await navigator.clipboard.writeText(request);
      if (current===ticket && fresh() && request===$("request").value)
        $("feedback").textContent="Copied. Check tools are off before pasting.";
    } catch {
      if (current===ticket && fresh() && request===$("request").value) {
        $("request").select();
        $("feedback").textContent="Select and copy the request manually.";
      }
    }
  };
  document.addEventListener("visibilitychange",()=>{if (!document.hidden) fresh();});
  window.addEventListener("pagehide",()=>{reset();$("confirm").close();});
  window.addEventListener("pageshow",e=>{if (e.persisted) reset();});
  // Only the slider position in the fictional example can cross this link.
  const seed = /^#sample=(0|[1-9][0-9]{0,3})$/.exec(location.hash);
  if (seed && Number(seed[1])<=4000 && Number(seed[1])%250===0) {
    reset(true);
    $("reserve").value=seed[1];
    refresh();
  } else reset();
  document.querySelector("main").hidden=false;
}

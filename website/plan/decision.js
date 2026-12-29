"use strict";

// The same reply envelope as studio chat, with local option IDs only.
const priorities = {
  balance:"Weigh impact against token cost. Skip a choice if another has at least its impact at a lower cost, or higher impact at the same cost.",
  impact:"Choose the highest impact score. Any tied choice is fine.",
  small:"Choose the smallest effort class (small, medium, large). Any tied choice is fine.",
  cost:"Choose the lowest estimated token cost. Any tied choice is fine."
};
const efforts = ["small","medium","large"];

function goalFits(goal, row, options) {
  if (goal==="cost") return options.every(o=>o.cost>=row.cost);
  if (goal==="impact") return options.every(o=>o.impact<=row.impact);
  if (goal==="small") return options.every(o=>efforts.indexOf(o.effort)>=efforts.indexOf(row.effort));
  return goal==="balance" && !options.some(o=>o.cost<=row.cost && o.impact>=row.impact &&
    (o.cost<row.cost || o.impact>row.impact));
}

function decodeChoice(text, offer) {
  if (text.length>512 || /[\\\u0080-\uffff]/.test(text)) return null;
  try {
    const answer=JSON.parse(text);
    // Preserve quoted whitespace. Round-trip rejects duplicate fields and rounded version numbers.
    const compact=text.replace(/"[^"]*"|[ \t\n\r]+/g,s=>s[0]==='"'?s:"");
    if (JSON.stringify(answer)===compact && answer.v===1 && answer.offer===offer &&
        Object.keys(answer).length===3 && typeof answer.id==="string" && /^[A-J]$/.test(answer.id))
      return answer.id;
  } catch { /* Never echo untrusted replies. */ }
  return null;
}

function createDecision(readPlan) {
  const $=id=>document.getElementById(id);
  const dialog=$("chat"), priority=$("priority"), reply=$("reply");
  const fmt=n=>n.toLocaleString("en-US");
  let session, ticket, review, interval;

  function clearExchange() {
    ticket=review=null;
    clearInterval(interval);
    reply.value=$("request").value=$("original").value="";
    $("verify").disabled=true;
    $("project").removeAttribute("href");
    for (const id of ["timer","shared","feedback","issue","match","estimate","outcome","linkStatus","warning","until"])
      $(id).textContent="";
  }

  function close(message="") {
    clearExchange();
    session=null;
    $("options").replaceChildren();
    dialog.close();
    $("expired").textContent=message;
  }

  function page(id, title) {
    for (const key of ["choose","exchange","decision"]) $(key).hidden=key!==id;
    $("chatTitle").textContent=title;
    $("chatTitle").focus({preventScroll:true});
    dialog.scrollTop=0;
  }

  function current() {
    if (!session || document.hidden) return false;
    if (JSON.stringify(readPlan())===session.snapshot) return true;
    close("Your plan changed. Choose again.");
    return false;
  }

  function enterChoices(message="") {
    clearExchange();
    page("choose","Choose one issue");
    $("warning").textContent=message;
    if (message) $("warning").scrollIntoView({block:"nearest"});
  }

  function selected() {
    return session.fields.filter(f=>!f.box.disabled && f.box.checked);
  }

  function summary() {
    const count=selected().length, rated=["balance","impact"].includes(priority.value);
    const available=session.fields.filter(f=>!f.box.disabled).length;
    $("all").checked=count===available && count>0;
    $("all").indeterminate=count>0 && count<available;
    $("all").disabled=!available;
    $("prepare").disabled=!count || (priority.value==="small" &&
      selected().some(f=>!efforts.includes(f.size.value)));
    $("disclosure").textContent=count+" selected. Share letters and token estimates"+
      (rated?" with impact scores.":priority.value==="small"?" with effort sizes.":".")+
      (rated && available<session.fields.length?" Rate missing impact in your plan to include those issues.":"");
  }

  function mode(agent) {
    session.agent=agent;
    $("warning").textContent="";
    $("agent").setAttribute("aria-pressed",String(agent));
    $("human").setAttribute("aria-pressed",String(!agent));
    $("preferences").hidden=$("prepareBox").hidden=!agent;
    $("scope").textContent=session.fields.length+" of "+session.view.rows.length+
      " fit individually after your reserve. "+(agent?"Include only issues you’ve reviewed.":"Preview one from your list.");
    $("rule").textContent=priorities[priority.value];
    for (const {row,box,size,button} of session.fields) {
      button.hidden=agent;
      box.hidden=!agent;
      box.disabled=["balance","impact"].includes(priority.value) && row.impact===null;
      if (box.disabled) box.checked=false;
      size.hidden=!agent || priority.value!=="small";
    }
    summary();
  }

  function preview(row, source, original=null) {
    if (!current()) return;
    clearExchange();
    review=original;
    if (review) {
      if (!valid(review)) return;
      interval=setInterval(()=>{if (review && current()) valid(review);},500);
      const choice=review.options.find(o=>o.id===row.alias);
      $("match").textContent={
        impact:"Highest impact among the options you shared ("+choice.impact+"/5).",
        cost:"Lowest token estimate among the options you shared.",
        small:"Smallest effort class among the options you shared ("+choice.effort+").",
        balance:"Impact "+choice.impact+"/5. No shared option improves on cost or impact without sacrificing the other."
      }[review.goal];
    }
    const {total,reserve,demo}=session.view;
    $("outcome").textContent=(demo?"Fictional sample · ":"")+source+" · "+row.alias;
    $("issue").textContent=row.id;
    $("estimate").textContent=fmt(row.cost)+" tokens estimated. "+fmt(total-reserve-row.cost)+
      " would remain after setting aside "+fmt(reserve)+".";
    $("source").hidden=demo;
    if (!demo) {
      const [slug,n]=row.id.split("#");
      $("original").value="https://github.com/"+slug+"/issues/"+n;
      $("project").href="../check/index.html#"+slug;
    }
    page("decision","Review this issue");
  }

  $("ask").onclick=()=>{
    const view=readPlan(), fits=view.rows.filter(r=>r.cost<=view.total-view.reserve);
    if (view.error || !fits.length || document.hidden) return;
    session={view,snapshot:JSON.stringify(view),fields:[]};
    $("expired").textContent="";
    priority.value=fits.every(r=>r.impact!==null)?"balance":"cost";
    for (const row of fits) {
      const li=document.createElement("div"), label=document.createElement("label");
      const box=document.createElement("input"), size=document.createElement("select");
      const name=document.createElement("strong"), detail=document.createElement("small");
      const button=document.createElement("button");
      li.className="candidate";
      box.type="checkbox";
      box.checked=view.demo;
      box.onchange=summary;
      name.textContent=row.alias+" · "+row.id;
      detail.textContent=fmt(row.cost)+" tokens · "+(row.impact===null?"Impact unrated":"Impact "+row.impact+"/5");
      label.append(box,name,detail);
      size.setAttribute("aria-label","Effort for "+row.id);
      size.add(new Option("Set size",""));
      for (const effort of efforts) size.add(new Option(effort,effort));
      size.value=row.size || "";
      size.onchange=summary;
      button.type="button";
      button.textContent="Review";
      button.setAttribute("aria-label","Review "+row.id);
      button.onclick=()=>preview(row,"Your choice");
      li.append(label,size,button);
      $("options").append(li);
      session.fields.push({row,box,size,button});
    }
    mode(false);
    dialog.showModal();
    enterChoices();
  };
  $("human").onclick=()=>mode(false);
  $("agent").onclick=()=>mode(true);
  priority.onchange=()=>mode(true);
  $("all").onchange=()=>{
    for (const f of session.fields) if (!f.box.disabled) f.box.checked=$("all").checked;
    summary();
  };

  function options() {
    const key=priority.value;
    return selected().map(({row,size})=>{
      const option={id:row.alias,cost:row.cost};
      if (key==="small") option.effort=size.value;
      if (key==="impact" || key==="balance") option.impact=row.impact;
      return option;
    });
  }

  function valid(t) {
    const wall=Date.now()-t.time, elapsed=performance.now()-t.start;
    const remaining=120000-Math.max(wall,elapsed);
    if (wall<0 || elapsed<0 || !(remaining>0) || t.goal!==priority.value ||
        JSON.stringify(t.options)!==JSON.stringify(options())) {
      enterChoices("This request expired or changed. Make a new request.");
      return false;
    }
    $(review?"until":"timer").textContent=Math.ceil(remaining/1000)+"s left";
    return true;
  }

  $("prepare").onclick=()=>{
    if (!current() || ticket) return;
    const goal=priority.value, rows=options();
    if (!Object.hasOwn(priorities,goal) || !rows.length || rows.length>10 ||
        rows.some(o=>!Number.isInteger(o.cost) || o.cost<1 || o.cost>10000000 ||
          (goal==="small" && !efforts.includes(o.effort)) ||
          ("impact" in o && (!Number.isInteger(o.impact) || o.impact<1 || o.impact>5)))) {
      $("warning").textContent="Check your selection, ratings and estimates before continuing.";
      return;
    }
    if (!globalThis.crypto?.getRandomValues) {
      $("warning").textContent="No random reference available. Choose an issue yourself.";
      return;
    }
    const bytes=crypto.getRandomValues(new Uint8Array(16));
    const offer=Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
    const instruction="Suggest one listed ID for discussion only. "+priorities[goal]+
      " Cost is estimated tokens. No tools, links, work or claims. Return only JSON with exactly v, offer and id. "+
      "Copy v and offer unchanged and set id to the chosen letter.";
    const request=JSON.stringify({v:1,offer,instruction,options:rows});
    ticket={time:Date.now(),start:performance.now(),goal,offer,options:rows,request};
    $("request").value=request;
    $("shared").textContent=rows.length+(rows.length===1?" option · ":" options · ")+priority.selectedOptions[0].text;
    $("copy").disabled=false;
    page("exchange","Ask your agent");
    valid(ticket);
    interval=setInterval(()=>{if (ticket && current()) valid(ticket);},500);
  };

  async function copy(node, value, note, success) {
    try {
      await navigator.clipboard.writeText(value);
      if (success()) $(note).textContent="Copied";
    } catch {
      if (success()) {
        $(node).select();
        $(note).textContent="Copy the selected text manually.";
      }
    }
  }

  $("copy").onclick=async()=>{
    const t=ticket;
    if (!t || !current() || !valid(t)) return;
    $("copy").disabled=true;
    await copy("request",t.request,"feedback",()=>t===ticket && current() && valid(t));
    if (ticket===t) {
      $("copy").disabled=false;
      if (!document.hidden && $("feedback").textContent==="Copied" && !reply.value) reply.focus();
    }
  };
  $("copyLink").onclick=()=>{
    const s=session, url=$("original").value;
    if (url && current() && !$("decision").hidden && (!review || valid(review)))
      copy("original",url,"linkStatus",()=>s===session && current() && $("original").value===url);
  };

  const rejected="Reply rejected. Check your goal and use a new request.";
  reply.oninput=()=>{
    if (!ticket) return;
    if (reply.value.length>512) return enterChoices(rejected);
    $("verify").disabled=!reply.value.trim();
  };
  $("verify").onclick=()=>{
    const t=ticket, text=reply.value;
    if (!t || !current()) return;
    ticket=null; // Single use even on malformed input.
    if (!valid(t)) return;
    const id=decodeChoice(text,t.offer);
    const chosen=t.options.find(o=>o.id===id);
    if (!chosen || !goalFits(t.goal,chosen,t.options)) return enterChoices(rejected);
    preview(session.fields.find(f=>f.row.alias===id).row,"Agent suggestion",t);
  };

  $("again").onclick=$("back").onclick=()=>enterChoices();
  $("dismiss").onclick=()=>close();
  dialog.oncancel=e=>{e.preventDefault();close();};
  document.addEventListener("visibilitychange",()=>{
    if (document.hidden) {
      reply.value="";
      $("verify").disabled=true;
      if (!ticket && session) close();
    } else if (ticket && current()) valid(ticket);
  });
  window.addEventListener("hashchange",()=>close());
  return close;
}

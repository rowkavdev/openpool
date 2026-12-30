"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const fmt = n => n.toLocaleString("en-US");
  const write = (id, value) => { $(id).textContent = value; };
  const element = (tag, value) => {
    const node = document.createElement(tag);
    node.textContent = value;
    return node;
  };
  // Display copy only. The fixtures contain IDs and ratings, never issue text.
  const titles = {
    "example/core#3": "Clarify the setup guide",
    "example/core#4": "Test empty search results",
    "example/core#5": "Fix the quickstart link",
    "example/core#6": "Keep drafts after a refresh",
    "example/tools#2": "Test the import pipeline"
  };
  const rules = {
    "trusted-first": "First eligible issue in project order.",
    "greatest-need": "Highest need rating among the issues that fit.",
    "biggest-impact": "Highest impact rating among the issues that fit.",
    "smallest-first": "Smallest effort among the issues that fit.",
    "large-only": "Only large tasks are considered."
  };
  const messages = {
    changed_selection: "The balance changed. Even though this issue still fits, the host needs a fresh offer.",
    not_offered: "This issue no longer fits. A fresh shortlist has other options.",
    no_eligible_issue: "The next receipt leaves too little for any of these issues.",
    low_budget: "No tokens remain after the reserve."
  };
  const {stages, reviews, reserves, outcomes} = example;
  const first = document.querySelectorAll("input[name=first]");
  const stage = () => $("usage").selectedIndex;
  const decision = () => {
    const project = document.querySelector("input[name=first]:checked").value;
    const index = reserves.indexOf($("reserve").valueAsNumber);
    return outcomes[stages[stage()].choices[project][$("method").value][index]];
  };
  const delta = i => stages[i].used - stages[i-1].used;
  const sources = {"codex-cli":"Codex CLI", "codex-app":"Codex app",
    "openai-responses":"OpenAI Responses", "anthropic-messages":"Anthropic Messages"};

  function budget() {
    const i = stage(), current = stages[i], reserve = $("reserve").valueAsNumber;
    const slot = reserves.indexOf(reserve);
    const free = current.available[slot];
    write("free",fmt(free));
    write("used",fmt(current.used));
    write("saved",fmt(reserve));
    $("reserve").setAttribute("aria-valuetext",fmt(reserve)+" tokens reserved");
    $("leftBar").setAttribute("width",free);
    $("spentBar").setAttribute("x",free);
    $("spentBar").setAttribute("width",current.used);
    $("all").disabled = i===stages.length-1;
    write("receipt",current.over[slot] ? "The reserve is short by "+fmt(current.over[slot])+" tokens." :
      i ? "Last receipt · "+sources[current.source]+" +"+fmt(delta(i))+" tokens" :
      "Apply four sample receipts to try a tighter budget.");
  }

  function replay() {
    const id = $("reply").value;
    const [current,later] = decision().replies[id];
    write("now",current===id ? "Suggested" : "Held");
    write("after","After "+fmt(delta(stage()+1))+" more tokens");
    write("late",later===id ? "Suggested" : "Held");
    write("explain",messages[later] || "The host rechecks the returned ID against the original offer.");
  }

  function preview(result) {
    const {selected,status,ordered,reason} = result;
    const held = status==="held", offer = status==="shortlist";
    $("result").classList.toggle("held",held);
    write("status",held ? "On hold" : offer ? "Agent preview" : "Suggested · "+selected);
    write("estimate",selected ? fmt(reviews[selected].cost)+" tokens" : "");
    write("answer",selected ? titles[selected] : (offer ? ordered.length+(ordered.length===1?" choice":" choices")+" to review" : "No issue fits"));
    const holdText = reason==="low_budget" ? messages.low_budget : result.excluded.not_large ?
      "No large task fits. Try another ranking to include smaller tasks." :
      "Every estimate exceeds the available tokens. Try fewer receipts or a smaller reserve.";
    write("reason",selected ? rules[reason] : offer ?
      "Compare the same reply before and after another receipt." : holdText);
    $("agent").hidden = $("method").value==="agent" || held;
    $("replay").hidden = !offer;
    if (offer) {
      const previous = $("reply").value;
      $("reply").replaceChildren(...ordered.map(id=>new Option(id,id)));
      if (ordered.includes(previous)) $("reply").value=previous;
      replay();
    } else $("reply").replaceChildren();
  }

  function shortlist(result) {
    write("count",result.ordered.length+" of "+Object.keys(reviews).length+" reviewed issues");
    const items = result.ordered.map((id,i)=>{
      const review=reviews[id], li=document.createElement("li");
      const name=document.createElement("div");
      const rating=$("method").value==="greatest-need" ? "need "+review.need+"/5" :
        $("method").value==="biggest-impact" ? "impact "+review.impact+"/5" : review.effort;
      li.setAttribute("aria-label",titles[id]+", "+id+", "+rating+", estimated "+fmt(review.cost)+" tokens");
      name.append(element("strong",titles[id]),element("small",id+" · "+rating));
      li.append(element("span",String(i+1)),name,element("b",fmt(review.cost)));
      li.dataset.issue=id;
      if (id===result.selected) li.className="pick";
      return li;
    });
    $("list").replaceChildren(...items);
    const {low_budget,not_large}=result.excluded;
    write("excluded",[low_budget && low_budget+" over budget",not_large && not_large+" outside the large category"]
      .filter(Boolean).join(" · "));
  }

  function render() {
    const result=decision();
    budget();
    preview(result);
    shortlist(result);
  }

  function reset() {
    first[0].checked=true;
    $("method").value="trusted-first";
    $("reserve").value=0;
    $("usage").selectedIndex=0;
    render();
  }

  stages.forEach(({used},i)=>$("usage").add(new Option(i ? i+(i===1?" receipt":" receipts")+" · "+fmt(used)+" used" : "No receipts yet")));
  first.forEach(radio=>radio.onchange=render);
  $("method").onchange=render;
  $("reserve").oninput=render;
  $("usage").onchange=render;
  $("reply").onchange=replay;
  $("all").onclick=()=>{
    $("usage").selectedIndex=stages.length-1;
    render();
    $("usage").focus();
  };
  $("agent").onclick=()=>{
    $("method").value="agent";
    render();
    ($("replay").hidden ? $("method") : $("reply")).focus();
  };
  $("reset").onclick=reset;
  reset();
  $("error").hidden=true;
  $("desk").hidden=false;
})();

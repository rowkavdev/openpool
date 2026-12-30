"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const {PoolBudget: budget, PoolReceipt: receipt, PoolChoice: chooser} = window;
  const slots = ["week", "session"];
  const labels = ["Weekly", "Five-hour"];
  const field = (n, key) => $(slots[n] + "-" + key);
  const inUse = () => slots.slice(0, $("has-session").checked ? 2 : 1);
  const views = ["allowance", "issue", "tokens"];
  const subtitles = [
    "Choose how much of your subscription to offer before it resets. You decide when to stop.",
    "Pick one issue yourself or ask Codex to choose from a shortlist you trust.",
    "Record what Codex reported for a completed turn. Tokens never change your percentage limit here."
  ];
  const stamp = () => Math.floor(Date.now() / 1000);
  const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
  let entryZone;
  const days = [null, null];
  const local = sec => new Date(sec * 1000).toLocaleString(undefined, {
    weekday:"short", day:"numeric", month:"short", hour:"2-digit", minute:"2-digit"
  });
  const invalid = message => { throw new TypeError(message); };
  const percentage = value => /^(?:100|[1-9]?[0-9])$/.test(value) ? Number(value) : null;
  let sample = false, example = [], pasted = null, startTime = null, plan = null, latest = null;
  let locked = false, pending = false, screen = 0, wall = 0, tick = 0, previous = 0;
  let selected = null, lastPickAt = null;
  const status = $("plan-status");
  const error = $("lock-error");

  if (!budget || !receipt || !chooser) {
    status.textContent = "Some files are missing. Extract the full OpenPool folder and reload.";
    return;
  }

  function show(i, focus = true) {
    if (i === 1 && !ready()) i = 0;
    // Never leave a chat ticket running behind a different step.
    if (screen === 1 && i !== 1 && locked && !pending && $("choice-mode").value === "chat")
      chooser.pause("Check the issues again.");
    screen = i;
    views.forEach((key, n) => {
      $(key + "-panel").hidden = i !== n;
      const item = $("go-" + key);
      if (i === n) item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
    });
    const heading = $("reset-heading");
    const emphasis = document.createElement("em");
    emphasis.textContent = ["reset.", "issue.", "usage."][i];
    heading.replaceChildren(["Your Codex ", "Choose one ", "Actual token "][i], emphasis);
    $("reset-sub").textContent = subtitles[i];
    $("current-window").hidden = !plan || i === 2;
    status.hidden = i === 2;
    if (focus) heading.focus();
    if (i === 1 && $("choice-fields").disabled) chooser.start(sample);
  }

  function clearChoice() {
    if (pending) return;
    if (selected) receipt.select(null, null);
    selected = null;
    $("choice-result").hidden = true;
    $("picked-issue").textContent = "";
  }

  function at(n) {
    const raw = percentage(field(n, "reading").value);
    if (raw === null) return null;
    return field(n, "way").value === "left" ? 100 - raw : raw;
  }

  function preview(n, reset = false) {
    const used = at(n), box = field(n, "allocation");
    box.hidden = !!plan || used === null;
    if (box.hidden) return;
    const max = 100 - used, amount = field(n, "offer"), slider = field(n, "slider");
    slider.max = max;
    if (reset) amount.value = "0";
    const offered = percentage(amount.value);
    const valid = offered !== null && offered <= max;
    slider.value = valid ? offered : 0;
    amount.setAttribute("aria-invalid", String(!valid));
    slider.setAttribute("aria-valuetext", valid ? offered + "% offered, " + (max - offered) + "% kept" : "Choose again");
    field(n, "keep").textContent = valid ? "Keep " + (max - offered) + "%" : "Enter 0 to " + max;
    for (const button of field(n, "reserves").querySelectorAll("button")) {
      const all = button.dataset.keep === "all";
      const keep = all ? max : Number(button.dataset.keep);
      button.disabled = !all && keep >= max;
      button.setAttribute("aria-pressed", String(valid && !button.disabled && max - offered === keep));
    }
    field(n, "stop").textContent = valid && offered ? "Stop at " + (used + offered) + "% used" :
      (max ? "Paused" : "No allowance left");
  }

  // Store a calendar date once. Never add 24 hours to a local instant or
  // reinterpret "tomorrow" when confirming the reading after midnight.
  function setDay(i, offset = null) {
    const now = new Date();
    const day = offset === null ? null :
      new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + offset));
    days[i] = day?.toISOString().slice(0,10) ?? null;
    const input = field(i, "when");
    input.value = "";
    input.type = day ? "time" : "datetime-local";
    field(i, "date").textContent = day ? "Reset on " + day.toLocaleDateString(undefined, {
      timeZone:"UTC", day:"numeric", month:"short", year:"numeric"
    }) : "Reset in local time";
    field(i, "today").hidden = field(i, "tomorrow").hidden = !!day;
    field(i, "calendar").hidden = !day;
  }

  function fields() {
    $("meter-session").hidden = !$("has-session").checked;
    $("second-label").hidden = !!plan || !!pasted;
    $("offer-note").hidden = !!plan;
    $("trust-row").hidden = sample;
    $("paste-window").hidden = sample;
    $("source-note").hidden = sample;
    $("zone-note").hidden = sample;
    $("confirm-note").hidden = sample;
    $("zone-note").textContent = "Times use " + entryZone + ". Use the clock time shown. Don’t estimate from a countdown.";
    for (const [i, name] of slots.entries()) {
      const section = $("meter-" + name);
      section.querySelector(".inputs").hidden = sample || !!pasted;
      section.querySelector(".example-meter").hidden = !sample && !pasted;
      const snap = sample ? example[i] : pasted?.windows[i];
      if (snap) {
        field(i, "label").textContent = (100 - snap.used) + "% left";
        field(i, "reset").textContent = "Resets " + local(snap.resetAt);
      }
      field(i, "when").disabled = !!plan;
      field(i, "days").hidden = !!plan;
      preview(i);
    }
    $("lock-plan").firstChild.textContent = plan ? "Confirm new reading " : "Choose an issue ";
  }

  function fill(rows) {
    $("has-session").checked = rows.length === 2;
    $("trust-meters").checked = false;
    for (const [i, r] of rows.entries()) {
      field(i, "reading").value = String(100 - r.used);
      field(i, "way").value = "left";
      preview(i, true);
    }
    fields();
  }

  function read(now) {
    if (!sample && !$("trust-meters").checked)
      invalid("Check the latest Codex limits, then confirm they are complete.");
    if (pasted) return pasted;
    if (!sample && zone() !== entryZone) {
      if (plan) {
        edit();
        invalid("Your time zone changed. Check the fixed reset times and confirm a new reading.");
      }
      slots.forEach((_, i) => setDay(i));
      entryZone = zone();
      unconfirm();
      fields();
      invalid("Your time zone changed. Check the reset times in Codex and enter them again.");
    }
    const windows = inUse().map((key, i) => {
      if (sample) return {...example[i]};
      const used = at(i), value = field(i, "when").value;
      if (used === null) invalid("Enter the " + labels[i].toLowerCase() + " percentage as a whole number.");
      let resetAt = plan?.windows[i].resetAt;
      if (!plan) {
        const raw = days[i] ? days[i] + "T" + value : value;
        const date = new Date(raw);
        if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(raw) || !Number.isFinite(date.valueOf()))
          invalid("Enter the " + labels[i].toLowerCase() + " reset " + (days[i] ? "time." : "date and time."));
        // Reject a nonexistent or ambiguous local minute during a clock change.
        const minute = d => [d.getFullYear(), d.getMonth()+1, d.getDate(), d.getHours(), d.getMinutes()].join("-");
        if (minute(date) !== raw.split(/[-T:]/).map(Number).slice(0,5).join("-"))
          invalid("That local time does not exist. Check the reset shown by Codex.");
        const shift = new Date(+date + 86400000).getTimezoneOffset() - date.getTimezoneOffset();
        if (shift > 0 && minute(new Date(+date + shift*60000)) === minute(date))
          invalid("That local time occurs twice. Use a reading from a trusted tool with an exact reset time.");
        resetAt = Math.floor(+date / 1000);
      }
      return {minutes:i ? 300 : 10080, used, resetAt};
    });
    return {openpool:1, kind:"codex-windows", windows, observedAt:sample ? now : startTime};
  }

  function evaluate() {
    if (!plan || !latest || !locked || pending) return null;
    const now = Date.now();
    // Reject a clock rollback or suspended document that could extend the reading.
    if (now < previous || performance.now() - tick >= 120000 || now - wall >= 120000)
      return {ok:false, reason:"Reading expired or clock changed. Check Codex again.", left:[]};
    previous = now;
    return budget.check(plan, latest, Math.floor(now / 1000));
  }

  function ready() {
    return !document.hidden && evaluate()?.ok === true;
  }
  window.PoolWindowReady = () => screen === 1 && ready();

  function buttons() {
    $("go-issue").disabled = !locked || pending;
    $("input-panel").hidden = $("lock-plan").hidden = locked || pending;
    $("continue-plan").hidden = !locked || pending;
    $("refresh-plan").hidden = !locked && !pending;
    $("end-plan").hidden = !plan;
    $("current-window").hidden = !plan || screen === 2;
  }

  function summary() {
    $("balances").replaceChildren();
    plan?.windows.forEach((row, i) => {
      const line = document.createElement("div"), label = document.createElement("strong");
      const amount = document.createElement("span");
      line.className = "balance-line";
      label.textContent = labels[i] + " · stop at " + row.ceiling + "% used";
      amount.textContent = "Resets " + local(row.resetAt);
      line.append(label, amount);
      const gauge = document.createElement("div");
      gauge.className = "reserve-gauge";
      const current = latest.windows[i].used;
      const available = row.ceiling - row.start;
      const consumed = Math.max(0, current - row.start);
      const progress = document.createElement("progress");
      progress.max = Math.max(1, available);
      progress.value = Math.min(consumed, available);
      progress.setAttribute("aria-label", labels[i] + " allowance used since this plan began");
      const detail = document.createElement("span");
      detail.textContent = row.start + "% → " + current + "% used · " +
        (consumed > available ? (consumed - available) + " points past your stop" :
          consumed + " of " + available + " offered points used");
      progress.setAttribute("aria-valuetext", detail.textContent);
      gauge.append(progress, detail);
      $("balances").append(line, gauge);
    });
    if (plan) {
      const note = document.createElement("p");
      note.id = "balance-note";
      note.textContent = "Changes include all activity on this account. Token records are separate.";
      $("balances").append(note);
    }
  }

  function update() {
    const check = evaluate();
    if (!check) return;
    if (!check.ok) {
      edit(check.reason);
      return;
    }
    const remaining = check.left.map((v, i) => v + (v === 1 ? " point" : " points") +
      " left to offer " + (i ? "this session" : "this week"));
    const seconds = Math.min(120 - (stamp() - latest.observedAt),
      ...plan.windows.map(w => w.resetAt - stamp()));
    $("age").textContent = remaining.join(" · ") + ". Recheck in " + seconds + "s.";
  }

  function edit(message = "") {
    if (!plan) return;
    const recordOpen = screen === 2;
    locked = pending = false;
    chooser.pause("Update the Codex reading to choose again.");
    clearChoice();
    $("age").textContent = "The stopping points stay fixed. Use a new reading from the same account.";
    if (!sample) {
      pasted = null;
      entryZone = zone();
      summary();
      for (const [i, row] of plan.windows.entries()) {
        setDay(i);
        field(i, "reading").value = "";
        const dt = new Date(row.resetAt * 1000);
        field(i, "when").value = new Date(+dt - dt.getTimezoneOffset() * 60000).toISOString().slice(0,16);
      }
    }
    $("has-session").checked = plan.windows.length === 2;
    startTime = null;
    $("trust-meters").checked = false;
    $("window-json").value = "";
    $("manual-window").hidden = true;
    $("paste-window").open = false;
    error.textContent = "";
    status.textContent = message || "Check your latest percentage in Codex. If the account or reset time changed, end this plan.";
    fields();
    buttons();
    if (!recordOpen) show(0, !document.hidden);
  }

  function submit() {
    error.textContent = "";
    if (locked || pending || document.hidden) return;
    try {
      const now = stamp(), reading = read(now);
      // A snapshot taken before the last choice cannot account for that work.
      if (!sample && lastPickAt !== null && reading.observedAt <= lastPickAt)
        invalid("Use a new reading taken after the previous choice. Check the limits in Codex again.");
      let next = plan;
      if (plan) {
        if (latest && !sample && reading.observedAt <= latest.observedAt)
          invalid("Use a newer Codex reading. Confirm the current limits again.");
        if (latest && latest.windows.some((v, i) => reading.windows[i]?.used < v.used))
          invalid("The reading moved backwards. Check the account or end this plan.");
      } else {
        const amounts = inUse().map((_, i) => percentage(field(i,"offer").value));
        next = budget.begin(reading, amounts, now);
      }
      const check = budget.check(next, reading, now);
      if (!check.ok) {
        // Keep the latest valid observation even when it has crossed a ceiling.
        if (plan && check.left.length) {
          latest = reading;
          summary();
          $("age").textContent = "Paused. You reached a stopping point. End the plan before starting another.";
        }
        invalid(check.reason);
      }
      plan = next;
      latest = reading;
      locked = true;
      wall = previous = Date.now();
      tick = performance.now();
      status.textContent = "";
      summary();
      buttons();
      clearChoice();
      $("pick-shell").hidden = false;
      show(1);
      update();
    } catch (e) {
      error.textContent = e instanceof TypeError ? e.message : "Review each reading and try again.";
      if (plan && locked) edit("Check the new reading before going further.");
      error.focus();
    }
  }

  function reset(demo, offer, focus = true, preserve = false) {
    sample = demo;
    entryZone = zone();
    locked = pending = false;
    plan = latest = pasted = startTime = lastPickAt = null;
    status.textContent = error.textContent = "";
    $("age").textContent = "";
    $("balances").replaceChildren();
    $("trust-meters").checked = $("has-session").checked = false;
    $("window-json").value = "";
    $("paste-window").open = false;
    $("example-note").hidden = !sample;
    $("choice-options").open = false;
    $("swap-plan").textContent = sample ? "Use my limits" : "Try an example";
    $("swap-plan").hidden = false;
    document.querySelector(".steps").hidden = false;
    slots.forEach((_, i) => {
      setDay(i);
      for (const key of ["reading","offer"]) field(i, key).value = "";
      field(i, "way").value = "left";
    });
    clearChoice();
    $("pick-shell").hidden = false;
    $("manual-window").hidden = true;
    chooser.clear();
    if (!preserve) {
      receipt.clear();
      receipt.start(sample);
    } else receipt.select(null, null);
    example = [{minutes:10080, used:81, resetAt:stamp()+8100}, {minutes:300, used:50, resetAt:stamp()+3000}];
    if (sample) {
      fill(example.slice(0,1));
      field(0, "offer").value = String(offer);
      field(1, "reading").value = "50";
      field(1, "offer").value = "20";
    }
    fields();
    buttons();
    show(0, focus);
  }

  function unconfirm() {
    startTime = null;
    $("trust-meters").checked = false;
    error.textContent = "";
  }
  function manual() {
    unconfirm();
    pasted = null;
    $("manual-window").hidden = true;
    $("window-json").value = "";
    $("has-session").checked = plan?.windows.length === 2;
    for (const [i] of slots.entries()) {
      field(i, "reading").value = "";
      field(i, "offer").value = "";
      if (!plan) setDay(i);
    }
    fields();
  }

  slots.forEach((_, i) => {
    for (const [key, offset] of [["today", 0], ["tomorrow", 1], ["calendar", null]]) {
      field(i, key).onclick = () => {
        if (plan || sample || pasted || !inUse()[i]) return;
        unconfirm();
        setDay(i, offset);
        field(i, "when").focus();
      };
    }
    for (const button of field(i, "reserves").querySelectorAll("button")) {
      button.onclick = () => {
        const used = at(i);
        if (plan || pending || used === null || !inUse()[i]) return;
        const points = button.dataset.keep === "all" ? 0 : 100 - used - Number(button.dataset.keep);
        if (!Number.isSafeInteger(points) || points < 0) return;
        field(i, "offer").value = String(points);
        preview(i);
      };
    }
    field(i, "slider").oninput = () => {
      field(i, "offer").value = field(i, "slider").value;
      preview(i);
    };
    field(i, "offer").oninput = () => preview(i);
    for (const key of ["reading", "way", "when"]) {
      field(i, key).oninput = () => {
        unconfirm();
        if (key !== "when") preview(i, true);
      };
    }
  });
  $("has-session").onchange = () => {
    unconfirm();
    if (!sample && !plan && !pasted && !$("has-session").checked) setDay(1);
    fields();
  };
  $("trust-meters").onchange = () => {
    startTime = $("trust-meters").checked ? stamp() : null;
    error.textContent = "";
  };
  $("window-json").oninput = () => {
    const raw = $("window-json").value;
    manual();
    $("window-json").value = raw;
  };
  $("apply-window").onclick = () => {
    const raw = $("window-json").value;
    manual();
    try {
      const reading = budget.parse(raw, stamp());
      if (plan && (reading.windows.length !== plan.windows.length ||
          plan.windows.some((r,i) => reading.windows[i].resetAt !== r.resetAt)))
        invalid("Limits or reset times changed. Check Codex and end this plan.");
      pasted = reading;
      fill(pasted.windows);
      $("manual-window").hidden = false;
      $("trust-meters").focus();
    } catch (e) {
      error.textContent = e.message;
      error.focus();
    }
  };
  $("manual-window").onclick = manual;
  $("lock-plan").onclick = submit;
  $("continue-plan").onclick = () => show(1);
  function hasDraft() {
    return pending && [...$("rc-entry").querySelectorAll('input:not([type="checkbox"])')].some(el => el.value);
  }
  $("refresh-plan").onclick = () => {
    if (!hasDraft() || window.confirm("Update this reading and discard the unsaved token entry? Saved records stay in this tab.")) edit();
  };
  $("end-plan").onclick = () => {
    if (window.confirm("End this plan and clear the shortlist and any unsaved entry? Saved token records stay in this tab."))
      reset(sample, 14, true, true);
  };
  views.forEach((key, i) => {
    $("go-" + key).onclick = () => {
      if (screen !== i) show(i);
    };
  });
  $("swap-plan").onclick = () => {
    const inProgress = plan || pasted || !$("rc-history").hidden || $("window-json").value ||
      (!sample && slots.some((_,i) => field(i, "reading").value || field(i, "when").value || days[i]));
    if (inProgress && !window.confirm("Switch modes? Your current plan, shortlist and any token records in this tab will be cleared.")) return;
    reset(!sample, 14);
  };

  document.addEventListener("pool-choice-clear", clearChoice);
  document.addEventListener("pool-choice", event => {
    if (!window.PoolWindowReady()) { update(); return; }
    const {id, effort} = event.detail || {};
    if (typeof id !== "string" || !/^[a-z0-9-]{1,39}\/[a-z0-9_.-]{1,100}#[1-9]\d{0,9}$/.test(id) ||
        !["small","medium","large"].includes(effort)) return;
    selected = {id, effort};
    lastPickAt = stamp();
    receipt.select(id, effort);
    pending = true;
    $("picked-issue").textContent = "Selected " + id;
    $("choice-result").hidden = false;
    $("pick-shell").hidden = true;
    $("age").textContent = "One issue selected. Update the reading before choosing another.";
    buttons();
    $("record-picked").focus();
  });
  $("record-picked").onclick = () => show(2);
  const match = /^#sample=(0|[1-9]|1[0-9])$/.exec(location.hash);
  reset(!!match, match ? Number(match[1]) : 0, false);
  document.addEventListener("visibilitychange", update);
  window.addEventListener("pageshow", event => {
    // Issue and receipt components forget their data on pagehide.
    if (event.persisted) reset(sample, 14, false);
    else update();
  });
  window.addEventListener("pagehide", () => {
    if (locked && !pending) edit("Check Codex again before choosing.");
  });
  window.setInterval(update, 1000);
})();

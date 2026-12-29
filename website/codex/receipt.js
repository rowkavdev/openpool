(() => {
  "use strict";
  const section = document.getElementById("receipt");
  if (!section) return;
  const el = name => section.querySelector("#rc-" + name);
  const value = name => el(name).value;
  const fmt = n => n.toLocaleString("en-US");
  const real = [], examples = [];
  let sample = null, issue = null, repeat = "", clearing = false;
  const records = () => sample ? examples : real;
  const total = row => row.usage.totalTokens ?? row.usage.input_tokens + row.usage.output_tokens;
  const sum = rows => rows.reduce((n, row) => n + total(row), 0);
  const app = () => value("source") === "codex-app";

  function tell(message = "", error = false) {
    el("status").classList.toggle("rc-error", error);
    el("status").textContent = message;
  }

  function cancel() {
    repeat = "";
    el("repeat").hidden = true;
    el("separate").checked = false;
    clearing = false;
    el("clear").textContent = "Clear records";
    el("cancel").hidden = true;
    el("save").textContent = sample ? "Record example" : "Record turn";
    section.querySelectorAll("[aria-invalid]").forEach(node => node.removeAttribute("aria-invalid"));
    tell();
  }

  function count(key) {
    const text = value(key);
    return /^(0|[1-9][0-9]{0,15})$/.test(text) && Number.isSafeInteger(+text) ? +text : null;
  }

  function preview() {
    cancel();
    const i = count("in"), o = count("out");
    const valid = i !== null && o !== null && Number.isSafeInteger(i + o);
    el("math").textContent = valid ? fmt(i) + " in + " + fmt(o) + " out" : "Input + output";
    el("preview").textContent = valid ? fmt(i + o) + " tokens" : "—";
  }

  function reset(source = "codex-cli") {
    el("source").value = source;
    el("entry").querySelectorAll("input").forEach(input => {
      if (input.type === "checkbox") input.checked = false;
      else input.value = "";
    });
    el("effort").value = "";
    el("meta").open = false;
    el("whole").hidden = sample || !app();
    el("reported").hidden = !app();
    el("subsets").open = app();
    el("more").textContent = app() ? "Check the app breakdown" : "Optional token details";
    el("guide").textContent = app()
      ? "Use inputTokens and outputTokens from tokenUsage.last only if it covers the entire turn. Never use the cumulative total."
      : "Enter input_tokens and output_tokens from one turn.completed.usage report.";
    preview();
  }

  function history() {
    const rows = sample === null ? [] : records();
    el("history").hidden = !rows.length;
    el("private").hidden = el("export").hidden = sample !== false;
    el("count").textContent = (sample ? "Fictional · " : "This tab · ") + rows.length +
      (rows.length === 1 ? " turn" : " turns");
    el("sum").textContent = fmt(sum(rows)) + " tokens";
    el("groups").replaceChildren();
    const groups = new Map();
    for (const row of rows) {
      if (!groups.has(row.issue)) groups.set(row.issue, []);
      groups.get(row.issue).push(row);
    }
    for (const [id, list] of groups) {
      const block = document.createElement("details");
      const summary = document.createElement("summary");
      summary.textContent = id + " · " + fmt(sum(list)) + " tokens";
      block.append(summary);
      for (const row of list) {
        const u = row.usage, shown = n => n === undefined ? "unknown" : fmt(n);
        const p = document.createElement("p");
        p.textContent = row.run_id + " · " + row.model + " · effort " + (row.effort || "unknown") +
          " · " + fmt(u.inputTokens ?? u.input_tokens) + " in + " + fmt(u.outputTokens ?? u.output_tokens) +
          " out = " + fmt(total(row)) + " · cached " + shown(u.cachedInputTokens ?? u.cached_input_tokens) +
          " · writes " + shown(u.cacheWriteInputTokens ?? u.cache_write_input_tokens) +
          " · reasoning " + shown(u.reasoningOutputTokens ?? u.reasoning_output_tokens);
        block.append(p);
      }
      el("groups").append(block);
    }
  }

  function select(id, scope) {
    const ok = sample !== null && typeof id === "string" && id.length <= 151 &&
      /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9_.-]{1,100}#[1-9][0-9]{0,9}$/.test(id) &&
      !id.split("/")[0].includes("--") && !/\/\.{1,2}#|\.git#/.test(id) &&
      ["small", "medium", "large"].includes(scope);
    issue = ok ? id : null;
    reset();
    el("entry").hidden = !issue;
    el("example").hidden = sample !== true;
    el("issue").textContent = issue || "";
    el("scope").textContent = ok ? scope + " task" : "";
    el("note").textContent = (sample ? "Fictional example. No work was run. " : "") +
      (ok ? sample ? "Sample records disappear when you leave this mode." :
        "Record each completed turn once. Entries stay in this tab until you clear them or reload."
          : "Choose an issue to record a completed Codex turn.");
    if (!ok && id != null) tell("Check the selected issue and task size.", true);
    history();
  }

  function start(mode) {
    if (typeof mode !== "boolean") mode = null;
    if (mode === sample) return;
    examples.length = 0;
    sample = mode;
    select(null);
  }

  function clear() {
    real.length = examples.length = 0;
    select(null);
  }

  function fail(key, message) {
    const field = el(key);
    const details = field.closest("details");
    if (details) details.open = true;
    field.setAttribute("aria-invalid", "true");
    field.focus();
    tell(message, true);
  }

  function save() {
    if (!issue || sample === null) return;
    const prior = el("separate").checked ? repeat : "";
    cancel();
    const name = value("run"), model = value("model") || "unknown";
    const privateKey = /^(sk-|ghp_|gho_|github_pat_|xoxb-)/i;
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(name) || privateKey.test(name))
      return fail("run", "Give this turn a unique local name. Use up to 64 letters, digits, dots, underscores or hyphens, starting with a letter or digit.");
    if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/.test(model) || privateKey.test(model))
      return fail("model", "Enter a short public model name or leave it blank.");
    const fields = ["in", "out", "read", "think", "write"];
    if (app()) fields.push("total");
    for (const key of fields) {
      if ((value(key) || ["in", "out"].includes(key) || app() && key !== "write") && count(key) === null)
        return fail(key, "Enter a measured whole number from 0 to 9,007,199,254,740,991 without separators.");
    }
    const i = count("in"), o = count("out"), read = count("read"), write = count("write"), think = count("think");
    if ((read ?? 0) + (write ?? 0) > i)
      return fail(write ? "write" : "read", "Cached reads and writes together cannot exceed input.");
    if (think > o) return fail("think", "Reasoning cannot exceed output.");
    if (!Number.isSafeInteger(i + o)) return fail("out", "The token total is too large for an exact count.");
    if (app() && count("total") !== i + o) return fail("total", "The reported total must equal input plus output.");
    if (app() && !sample && !el("confirm").checked) return fail("confirm", "Verify one complete turn before recording it.");
    const usage = app()
      ? {inputTokens:i, outputTokens:o, cachedInputTokens:read, reasoningOutputTokens:think,
         totalTokens:i+o, cacheWriteInputTokens:write ?? undefined}
      : {input_tokens:i, output_tokens:o, cached_input_tokens:read ?? undefined,
         reasoning_output_tokens:think ?? undefined, cache_write_input_tokens:write ?? undefined};
    const row = {run_id:name, issue, model, effort:value("effort") || null, source:value("source"), usage};
    const rows = records();
    const existing = rows.find(r => r.run_id === name);
    if (existing) {
      const same = JSON.stringify({...row, ended_at:existing.ended_at}) === JSON.stringify(existing);
      return fail("run", same ? "Already recorded. The total is unchanged."
        : "This name already belongs to another record. Check the original before adding anything.");
    }
    if (!Number.isSafeInteger(sum(rows) + i + o)) return fail("out", "The combined total would lose precision.");
    const signature = JSON.stringify(row);
    if (prior !== signature && rows.some(({usage:u}) =>
      (u.inputTokens ?? u.input_tokens) === i && (u.outputTokens ?? u.output_tokens) === o)) {
      repeat = signature;
      el("repeat").hidden = false;
      el("separate").focus();
      return;
    }
    row.ended_at = new Date().toISOString().slice(0, 19) + "Z";
    rows.push(row);
    reset(row.source);
    history();
    tell((sample ? "Fictional entry added. " : "Recorded. ") + fmt(i + o) + " tokens for " + issue + ".");
    el("run").focus();
  }

  el("entry").addEventListener("input", e => {
    if (e.target === el("separate")) return;
    if (e.target === el("source")) reset(value("source"));
    else {
      if (app() && e.target !== el("confirm")) el("confirm").checked = false;
      preview();
    }
  });
  el("entry").addEventListener("paste", e => {
    if (/[\r\n]/.test(e.clipboardData?.getData("text/plain") || "")) {
      e.preventDefault();
      tell("Enter one value at a time. Do not paste a log.", true);
    }
  });
  el("example").onclick = () => {
    if (!sample || !issue) return;
    reset("codex-app");
    for (const [key, val] of Object.entries({run:"example-2", model:"example-a", effort:"low",
      in:300, out:90, read:100, think:0, total:390})) el(key).value = val;
    preview();
    tell("Fictional numbers only. Record the example to see how totals work.");
  };
  el("save").onclick = e => { if (e.detail < 2) save(); };
  el("export").onclick = e => {
    if (!e.isTrusted || sample !== false || !real.length) return;
    const file = new Blob([JSON.stringify(real, null, 2)], {type:"application/json"});
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = "openpool-turns.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  el("clear").onclick = e => {
    if (e.detail > 1) return;
    if (clearing) {
      records().length = 0;
      reset();
      history();
      tell("Records cleared from this tab. Downloaded files are unchanged.");
      return;
    }
    cancel();
    clearing = true;
    el("clear").textContent = "Confirm clear";
    el("cancel").hidden = false;
    el("cancel").focus();
    tell("Clear this list and the current entry?");
  };
  el("cancel").onclick = () => { cancel(); el("clear").focus(); };
  window.addEventListener("pagehide", () => { clear(); sample = null; });
  window.PoolReceipt = Object.freeze({start, select, clear});
})();

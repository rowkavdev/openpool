"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const fmt = n => n.toLocaleString("en-US");
  const range = $("reserve");
  const rule = $("rule");
  const total = Number(range.max);

  // The five already reviewed fixtures in examples/selection, with the picker's display titles.
  const reviews = [
    ["core", 3, "Clarify the setup guide", "medium", 2, 2, 2000],
    ["core", 4, "Test empty search results", "medium", 5, 3, 2000],
    ["core", 5, "Fix the quickstart link", "small", 1, 1, 1000],
    ["core", 6, "Keep drafts after a refresh", "medium", 3, 5, 3000],
    ["tools", 2, "Test the import pipeline", "large", 4, 4, 4000]
  ].map(([project, number, title, effort, need, impact, cost]) => ({
    id: "example/" + project + "#" + number, project, number, title, effort, need, impact, cost
  }));

  function rank(a, b) {
    const first = rule.value === "tools" ? "tools" : "core";
    const byProject = Number(b.project === first) - Number(a.project === first);
    const size = ["small", "medium", "large"];
    let score = 0;
    if (rule.value === "biggest-impact") score = b.impact - a.impact;
    if (rule.value === "greatest-need") score = b.need - a.need;
    if (rule.value === "smallest-first") score = size.indexOf(a.effort) - size.indexOf(b.effort);
    return score || byProject || a.number - b.number;
  }

  function reason(pick) {
    switch (rule.value) {
      case "biggest-impact": return "Highest impact (" + pick.impact + "/5).";
      case "greatest-need": return "Greatest need (" + pick.need + "/5).";
      case "smallest-first": return "Smallest effort (" + pick.effort + ").";
      case "large-only": return "The only large task.";
      case "tools": return pick.project === "tools" ? "Tools comes first." : "Tools needs 4,000. Core is next.";
      default: return "First fit in Core by issue number.";
    }
  }

  const ns = "http://www.w3.org/2000/svg";
  function row(review, result) {
    const li = document.createElement("li");
    li.className = "review";
    li.dataset.issue = review.id;
    if (result === "Top pick") li.setAttribute("aria-current", "true");
    const issue = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = review.title;
    issue.append(review.id, title);
    li.append(issue);
    for (const [label, value] of [
      ["Effort", review.effort], ["Need", review.need], ["Impact", review.impact],
      ["Tokens", fmt(review.cost)], ["Result", result]
    ]) {
      const cell = document.createElement("span");
      const name = document.createElement("span");
      name.textContent = label + " ";
      cell.append(name, String(value));
      if (label === "Tokens") {
        // The same 250-token steps as the control above.
        const scale = document.createElementNS(ns, "svg");
        scale.setAttribute("aria-hidden", "true");
        scale.setAttribute("viewBox", "0 0 64 8");
        for (const amount of [total, review.cost]) {
          const mark = document.createElementNS(ns, "path");
          mark.setAttribute("d", "M0 4h" + (64 * amount / total));
          scale.append(mark);
        }
        cell.append(scale);
      }
      li.append(cell);
    }
    return li;
  }

  // Keep the drawing aligned with the native thumb, including at both end stops.
  const ticks = Array.from({length: 64}, (_, i) => {
    const line = document.createElementNS(ns, "line");
    const height = 30 + 18 * Math.sin(i * 0.25 - 1) + 12 * Math.cos(i * 0.1);
    line.setAttribute("y1", -height / 2 - 4);
    line.setAttribute("y2", height / 2 + 4);
    $("ticks").append(line);
    return line;
  });
  function draw() {
    const w = $("wave").clientWidth;
    const fraction = range.valueAsNumber / total;
    ticks.forEach((line, i) => {
      const x = (i + 0.5) / ticks.length;
      line.setAttribute("x1", x * w);
      line.setAttribute("x2", x * w);
      line.setAttribute("stroke-width", w / 124);
      line.classList.toggle("saved", x < fraction);
    });
    $("handle").setAttribute("transform", "translate(" + (20 + fraction * (w - 40)) + " " + $("wave").clientHeight / 2 + ")");
  }

  function refresh() {
    const keep = range.valueAsNumber;
    $("try-plan").href = "./plan/index.html#sample=" + keep;
    const free = total - keep;
    $("kept").textContent = fmt(keep);
    $("free").textContent = fmt(free);
    range.setAttribute("aria-valuetext", fmt(keep) + " kept, " + fmt(free) + " for open source");
    draw();

    const large = rule.value === "large-only";
    const fits = [];
    const excluded = [];
    for (const review of reviews) {
      if (review.cost > free) excluded.push(row(review, fmt(review.cost - free) + " short"));
      else if (large && review.effort !== "large") excluded.push(row(review, "Not large"));
      else fits.push(review);
    }
    fits.sort(rank);
    $("order").replaceChildren(...fits.map((r, i) => row(r, i ? "Fits" : "Top pick")), ...excluded);
    $("fit").textContent = fits.length + " of " + reviews.length + (fits.length === 1 ? " fits" : " fit");
    $("balance").textContent = fmt(free) + " tokens";

    const pick = fits[0];
    const left = pick ? free - pick.cost : 0;
    const slug = pick ? pick.id : "No suggestion";
    if ($("slug").textContent !== slug && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      $("title").animate([{ transform: "translateY(4px)", opacity: 0.65 }, {}], { duration: 160 });
    }
    $("slug").textContent = slug;
    $("estimate").textContent = pick ? "Est. " + fmt(pick.cost) + " tokens" : "";
    if (pick) {
      $("title").textContent = pick.title;
      $("why").textContent = reason(pick) + (left ? " " + fmt(left) + " tokens left." : " An exact fit.");
    } else if (!free) {
      $("title").textContent = "All 4,000 set aside";
      $("why").textContent = "You kept the whole budget in reserve.";
    } else {
      $("title").textContent = large ? "No large task fits" : "No issue fits";
      $("why").textContent = large ? "The only large issue needs 4,000 tokens."
        : "The smallest estimate is 1,000 tokens.";
    }
  }

  range.addEventListener("input", refresh);
  rule.addEventListener("change", refresh);
  $("reset").addEventListener("click", () => {
    range.value = range.defaultValue;
    rule.selectedIndex = 0;
    refresh();
  });
  $("copy-command").addEventListener("click", async () => {
    const code = $("command");
    try {
      await navigator.clipboard.writeText(code.textContent);
      $("copy-status").textContent = "Command copied. Run it from the extracted source folder.";
    } catch {
      code.focus();
      const selection = window.getSelection();
      const selected = document.createRange();
      selected.selectNodeContents(code);
      selection.removeAllRanges();
      selection.addRange(selected);
      $("copy-status").textContent = "Select Copy from your browser menu to copy the selected command.";
    }
  });
  new ResizeObserver(draw).observe($("wave"));
  refresh();
})();

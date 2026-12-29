"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const range = $("share");
  const ns = "http://www.w3.org/2000/svg";
  const remaining = Number(range.max);

  // Keep the drawing aligned with the native thumb, including at both end stops.
  const ticks = Array.from({length: 57}, (_, i) => {
    const line = document.createElementNS(ns, "line");
    const height = 30 + 18 * Math.sin(i * 0.25 - 1) + 12 * Math.cos(i * 0.1);
    line.setAttribute("y1", -height / 2 - 4);
    line.setAttribute("y2", height / 2 + 4);
    $("ticks").append(line);
    return line;
  });
  function draw() {
    const w = $("wave").clientWidth;
    const fraction = range.valueAsNumber / remaining;
    ticks.forEach((line, i) => {
      const x = (i + 0.5) / ticks.length;
      line.setAttribute("x1", x * w);
      line.setAttribute("x2", x * w);
      line.setAttribute("stroke-width", w / 124);
      line.classList.toggle("saved", x > fraction);
    });
    $("handle").setAttribute("transform", "translate(" + (20 + fraction * (w - 40)) + " " + $("wave").clientHeight / 2 + ")");
  }

  function refresh() {
    // This slider divides the remaining 19 percentage points of the full weekly window.
    const offer = range.valueAsNumber;
    const keep = remaining - offer;
    $("offer").textContent = offer + "%";
    $("kept").textContent = keep + "%";
    range.setAttribute("aria-valuetext", offer + "% for open source, " + keep + "% kept");
    $("summary").textContent = offer === 0 ? "Paused. Keep all 19%." :
      keep === 0 ? "All 19% offered. No reserve left." :
      "Plan to use " + offer + "% and keep " + keep + "%.";
    $("try-label").textContent = offer ? "Try the " + offer + "% example" : "Try the paused example";
    $("try-plan").setAttribute("href", "./codex/index.html#sample=" + offer);
    draw();
  }

  range.addEventListener("input", refresh);
  $("reset").addEventListener("click", () => {
    range.value = range.defaultValue;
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

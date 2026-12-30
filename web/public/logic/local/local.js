(() => {
  "use strict";

  const $ = id => document.getElementById(id);
  const picker = $("folder");
  const sample = {
    root: "river-notes",
    text: "# River Notes\n\n[Start here](docs/Guide.md)\n[Map symbols](docs/symbols)\n",
    paths: ["README.md", "docs/guide.md", "docs/symbols.md"]
  };
  const tooLarge = "This folder exceeds the preview limits. Try a smaller copy with all the link targets and no build output.";
  const invalid = "Choose one project folder with ordinary, unambiguous file names.";
  const stale = "The README changed or became unreadable. Choose the folder again.";
  let active = null;

  class Problem extends Error {}
  function check(ok, message = invalid) {
    if (!ok) throw new Problem(message);
  }

  // Validate the entire visible list before reading any bytes. Only the root
  // README File survives this function. Folders can veto but never win a match.
  function inventory(files) {
    check(files.length, "Choose a folder containing README.md at the top level.");
    check(files.length <= 20000, tooLarge);
    const entries = new Map(), paths = [];
    const key = s => s.toUpperCase().toLowerCase();
    let root, readme, total = 0;
    for (const file of files) {
      const path = file.webkitRelativePath;
      check(typeof path === "string" && path.length <= 1280);
      total += path.length;
      check(total <= 2097152, tooLarge);
      check(path.normalize() === path &&
        !/[\\:*?"<>|\p{Cc}\p{Bidi_Control}\u2028\u2029\ud800-\udfff]|%(?:2e|2f|5c)/iu.test(path));
      const parts = path.split("/");
      check(parts.length >= 2 && parts.length <= 65 && parts.at(-1) === file.name &&
        parts.every(p => p && p.length <= 255 && !/[. ]$/.test(p)));
      if (!root) root = parts[0];
      check(root === parts[0] && path.length - root.length - 1 <= 1024);
      let name = "";
      for (let i = 1; i < parts.length; i++) {
        name += (i > 1 ? "/" : "") + parts[i];
        const directory = i < parts.length - 1;
        const folded = key(name), prior = entries.get(folded);
        check(!prior || (directory && prior.directory && prior.name === name),
          "File or folder names collide, possibly only in letter case. Resolve the conflict and choose the folder again.");
        if (!prior) entries.set(folded, {name, directory});
        check(entries.size <= 20000, tooLarge);
      }
      if (name === "README.md") readme = file;
      if (/\.md$/i.test(name)) paths.push(name);
    }
    check(readme, "Choose the project root. It needs a file named README.md with that exact case.");
    check(readme.size > 0 && readme.size <= 65536, "Use a nonempty README.md up to 64 KiB.");
    const blockers = paths.map(p => key(p.slice(0, -3)))
      .filter(stem => /^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/.test(stem) && entries.has(stem));
    check(paths.length + blockers.length <= 5000, tooLarge);
    return {root, readme, paths: paths.concat(blockers)};
  }

  async function read(file) {
    let bytes;
    try {
      bytes = await file.arrayBuffer();
    } catch {
      throw new Problem(stale);
    }
    check(bytes.byteLength === file.size && bytes.byteLength <= 65536, stale);
    const message = "Use plain UTF-8 text without binary data, hidden direction controls or lone carriage returns.";
    let text;
    try {
      // Keep the BOM and all original line endings for a byte-exact patch.
      text = new TextDecoder("utf-8", {fatal: true, ignoreBOM: true}).decode(bytes);
    } catch {
      throw new Problem(message);
    }
    check(!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\p{Bidi_Control}\u2028\u2029]|\r(?!\n)/u.test(text), message);
    return text;
  }

  function node(tag, text) {
    const el = document.createElement(tag);
    el.textContent = text;
    return el;
  }

  // Walk actual mismatches, so a repeated path inside inline code is never
  // highlighted in place of the edited target.
  function lines(change) {
    const before = change.before.split("\n"), after = change.after.split("\n");
    const rows = [];
    function row(n, old, contents) {
      const el = node("div", "");
      el.className = old ? "row old" : "row new";
      const sign = node("span", old ? "−" : "+");
      sign.setAttribute("aria-hidden", "true");
      el.append(node("span", n), sign, contents);
      rows.push(el);
    }
    for (const n of new Set(change.edits.map(edit => edit.line))) {
      const a = before[n - 1], b = after[n - 1];
      const left = node("del", ""), right = node("ins", "");
      let x = 0, y = 0;
      for (const {line, from, to} of change.edits) {
        if (line !== n) continue;
        let match = 0, common = 0;
        while (x + match < a.length && a[x + match] === b[y + match]) match++;
        while (common < from.length && from[common] === to[common]) common++;
        const count = match - common;
        check(count >= 0 && a.startsWith(from, x + count) && b.startsWith(to, y + count));
        left.append(a.slice(x, x + count), node("mark", from));
        right.append(b.slice(y, y + count), node("mark", to));
        x += count + from.length;
        y += count + to.length;
      }
      left.append(a.slice(x));
      right.append(b.slice(y));
      row(n, true, left);
      row(n, false, right);
    }
    return rows;
  }

  function reset() {
    if (active?.urls) for (const url of active.urls.values()) URL.revokeObjectURL(url);
    active = null;
    picker.value = "";
    $("result").hidden = $("busy").hidden = $("review").hidden = true;
    $("start").hidden = false;
    $("approve").checked = $("context").open = false;
    $("copy").disabled = $("patch").disabled = true;
    for (const id of ["root", "heading", "summary", "changes", "patch-text", "saved", "error"]) {
      $(id).replaceChildren();
    }
  }

  function fail(job, err) {
    if (active !== job) return;
    reset();
    $("error").textContent = err instanceof Problem ? err.message :
      "Couldn’t verify the proposed changes. No downloads were prepared.";
    $("error").focus();
  }

  async function preview(source) {
    reset();
    const job = active = {};
    try {
      const local = source !== sample;
      if (local) {
        $("busy").hidden = false;
        $("cancel").focus();
      }
      const text = local ? await read(source.readme) : sample.text;
      if (job !== active) return;
      const change = PoolRepair.propose(text, source.paths);
      const count = change.edits.length;
      $("mode").textContent = local ? "Local folder" : "Fictional example";
      $("root").textContent = source.root;
      $("heading").textContent = count ? "Review " + count + (count === 1 ? " fix." : " fixes.") : "No clear fix found.";
      $("summary").textContent = change.skipped ? change.skipped +
        (change.skipped === 1 ? " possible target left unchanged." : " possible targets left unchanged.") : "";
      $("none").hidden = !!count;
      if (count) {
        job.patch = PoolDiff.create(change);
        job.before = text;
        job.after = change.after;
        job.readme = source.readme;
        job.urls = new Map();
        $("changes").replaceChildren(...lines(change));
        $("patch-text").textContent = job.patch;
        $("snapshot").hidden = !local;
        $("review").hidden = false;
      }
      $("busy").hidden = $("start").hidden = true;
      $("result").hidden = false;
      $("heading").focus();
      $("result").scrollIntoView({block: "start"});
    } catch (err) {
      fail(job, err);
    }
  }

  function ready() {
    if (active) active.saving = null;
    $("copy").disabled = $("patch").disabled = !active?.patch || !$("approve").checked;
  }

  async function save(patch) {
    const job = active;
    if (!job?.patch || job.saving || !$("approve").checked) return;
    const attempt = job.saving = {};
    try {
      // File objects are snapshots. A changed or inaccessible snapshot can
      // fail to read. A picker cannot continuously verify the directory.
      if (job.readme) check(await read(job.readme) === job.before, stale);
      if (job !== active || job.saving !== attempt || !$("approve").checked) return;
      const a = document.createElement("a");
      a.download = patch ? "openpool-readme.patch" : "README.fixed.md";
      if (!job.urls.has(a.download)) {
        const blob = new Blob([patch ? job.patch : job.after], {type: "text/plain;charset=utf-8"});
        job.urls.set(a.download, URL.createObjectURL(blob));
      }
      a.href = job.urls.get(a.download);
      document.body.append(a);
      a.click();
      a.remove();
      $("saved").textContent = "Download requested for " + a.download + ". The project is unchanged.";
    } catch (err) {
      if (job.saving === attempt) fail(job, err);
    } finally {
      if (job.saving === attempt) job.saving = null;
    }
  }

  reset();
  window.addEventListener("pagehide", reset);
  window.addEventListener("pageshow", event => { if (event.persisted) reset(); });
  for (const type of ["dragover", "drop"]) window.addEventListener(type, event => event.preventDefault());
  $("clear").onclick = $("cancel").onclick = () => {
    reset();
    ($("pick").disabled ? $("sample") : $("pick")).focus();
  };
  $("pick").onclick = () => {
    reset();
    picker.click();
  };
  picker.onchange = () => {
    try {
      preview(inventory(picker.files));
    } catch (err) {
      fail(active, err);
    }
  };
  $("sample").onclick = () => preview(sample);
  $("approve").onchange = ready;
  $("patch").onclick = () => save(true);
  $("copy").onclick = () => save(false);

  try {
    const change = PoolRepair.propose(sample.text, sample.paths);
    PoolDiff.create(change);
    $("peek").append(...lines(change).slice(0, 2));
    $("example").hidden = false;
    if ("webkitdirectory" in picker) $("pick").disabled = false;
    else $("picker-note").textContent = "Folder selection needs a browser with directory support. You can still try the example.";
  } catch {
    $("error").textContent = "Open the complete OpenPool site with its README checker scripts.";
  }
})();

(() => {
  "use strict";
  const get = id => document.getElementById(id);
  const selected = name => document.querySelector('input[name="' + name + '"]:checked').value;
  const hosted = get("hosted");
  const repo = get("repo");
  const base = get("base");
  const code = get("code");
  const result = get("result");
  const assets = [...document.querySelectorAll("[data-asset]")];
  const tones = ["light","dark"];
  let current;

  function field(input, id, problem) {
    get(id).textContent = problem;
    input.setAttribute("aria-invalid", String(!!problem));
  }

  function update() {
    result.textContent = "";
    current = null;
    const name = Invitation.repository(repo.value);
    get("small").href = "invite/index.html" + (name ? "#" + name : "");
    const home = hosted.checked ? Invitation.site(base.value) : "";
    const ready = !!name && (!hosted.checked || !!home);
    const theme = selected("theme");
    const format = selected("format");
    get("address").hidden = !hosted.checked;
    field(repo,"repoError",name ? "" : "Use owner/name or https://github.com/owner/name without .git, extra paths or a query.");
    field(base,"siteError",!hosted.checked || home ? "" : "Enter a public HTTPS folder on a supported host. Leave out queries and fragments.");
    get("stage").hidden = !ready;
    get("empty").hidden = ready;
    get("copy").disabled = get("kit").disabled = !ready;
    for (const button of assets) button.disabled = !ready;
    code.value = "";
    get("dimensions").textContent = "";
    get("target").textContent = "";
    get("tip").textContent = "";
    for (const tone of tones) get(tone).querySelector(".art").replaceChildren();
    if (!ready) return;

    const destination = (home ? home + "check/index.html#" : "https://github.com/") + name;
    const model = {repo:name, check:!!home, destination, theme, look:selected("look"), size:selected("size")};
    const {w,h} = Invitation.sizes[model.size];
    const images = new Map();
    const snippets = Invitation.snippets(model);
    get("dimensions").textContent = w + " × " + h + " px";
    get("target").textContent = "Opens " + destination;
    for (const tone of tones) {
      const panel = get(tone);
      panel.hidden = theme !== "auto" && theme !== tone;
      if (panel.hidden) continue;
      const art = Invitation.artwork(model,tone);
      images.set(tone,art);
      panel.querySelector(".art").append(art.svg);
    }
    get("tip").textContent = {
      markdown:theme === "auto" ? "HTML for GitHub Markdown. Uses light and dark SVGs." : "Uses the SVG in the kit.",
      html:"Uses the 3× PNG at its intended display size.",
      text:"Share this invitation without any image files."
    }[format];
    code.value = snippets[format];
    code.scrollTop = 0;
    current = {images,snippets};
  }

  function save(bytes, filename) {
    const link = document.createElement("a");
    const url = URL.createObjectURL(bytes);
    link.download = filename;
    link.href = url;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  async function download(button) {
    const state = current;
    if (!state) return;
    result.textContent = "";
    try {
      const single = button.dataset.asset;
      const stem = single ? button.closest(".paper").id : "";
      const entries = [];
      for (const [tone,art] of state.images) {
        if (single && stem !== tone) continue;
        if (single) {
          const png = single === "png";
          const blob = png ? await art.png() : art.vector();
          if (current !== state) return;
          const filename = tone + (png ? "@3x.png" : ".svg");
          save(blob,filename);
          result.textContent = "Download requested for " + filename + ".";
          return;
        }
        entries.push([tone + ".svg",new Uint8Array(await art.vector().arrayBuffer())]);
        entries.push([tone + "@3x.png",new Uint8Array(await (await art.png()).arrayBuffer())]);
      }
      if (current !== state) return;
      const {markdown,html,text} = state.snippets;
      const guide = [
        "Place this folder beside your README. Review existing files before replacing them.",
        "GitHub README (SVG)", markdown, "HTML (PNG at 3×)", html, "Plain text", text
      ].join("\n\n") + "\n";
      entries.push(["snippets.txt",new TextEncoder().encode(guide)]);
      save(Invitation.pack(entries),"openpool-invite.zip");
      result.textContent = "Kit requested. Extract the folder beside your README, then copy your snippet.";
    } catch {
      if (current === state) result.textContent = "Couldn’t build the file here. Try a single SVG or copy the text invitation.";
    }
  }

  get("copy").addEventListener("click",async () => {
    const state = current;
    if (!state) return;
    result.textContent = "";
    try {
      await navigator.clipboard.writeText(code.value);
      if (current === state) result.textContent = "Copied to clipboard.";
    } catch {
      if (current !== state) return;
      code.focus();
      code.select();
      result.textContent = "Use your device’s Copy command on the selected text.";
    }
  });

  for (const button of [get("kit"), ...assets]) button.addEventListener("click", () => download(button));
  hosted.addEventListener("change", () => {
    base.value = hosted.checked ? Invitation.suggestion(window.location) : "";
    update();
    if (hosted.checked && !base.value) base.focus();
  });
  for (const input of document.querySelectorAll("input[type=radio]")) input.addEventListener("change", update);
  for (const input of [repo,base]) {
    input.addEventListener("input",update);
    input.addEventListener("paste",event => {
      const value = event.clipboardData?.getData("text/plain");
      if (value && /[\r\n\t]/.test(value)) {
        event.preventDefault();
        input.value = "";
        update();
      }
    });
  }

  function prefill() {
    const hint = location.hash.slice(1);
    const project = Invitation.repository(hint);
    repo.value = !location.hash ? "rowkavdev/openpool" :
      (project && project === hint.toLowerCase() ? project : "");
    update();
  }
  window.addEventListener("hashchange", prefill);
  hosted.checked = false;
  base.value = "";
  prefill();
  get("designer").hidden = false;
  get("load").hidden = true;
})();

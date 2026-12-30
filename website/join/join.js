"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const input = $("repo");
  const fields = ["draft", "root", "labels", "issue", "run"];
  let copyVersion = 0;

  function clearCopies() {
    copyVersion++;
    for (const id of ["shared", "feedback", "label-feedback", "agent-feedback"]) $(id).textContent = "";
    return copyVersion;
  }

  function hideQR() {
    $("qr-box").hidden = true;
    $("show-qr").setAttribute("aria-expanded", "false");
    $("show-qr").textContent = "Show QR code";
    $("destination").removeAttribute("href");
    $("destination").textContent = "";
    $("qr").width = 0;
  }

  function slug(text) {
    // No URL resolution, credentials, escapes, path normalization or extra routes.
    const match = /^(?:https:\/\/github\.com\/)?([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100})\/?$/.exec(text);
    if (!match || /(?:^|\/)(?:sk-|gh[pousr]_|github_pat_|xoxb-)/i.test(text) || match[1].endsWith("-") || match[1].includes("--") ||
        [".", ".."].includes(match[2]) || match[2].toLowerCase().endsWith(".git")) return "";
    return (match[1]+"/"+match[2]).toLowerCase();
  }

  function update() {
    clearCopies();
    hideQR();
    const name = slug(input.value);
    $("waiting").hidden = !!name && !!window.PoolShare;
    $("share-box").hidden = true;
    $("invite").textContent = $("share-help").textContent = "";
    for (const id of fields) $(id).removeAttribute("href");
    $("run").hidden = !name;
    $("draft").setAttribute("aria-disabled", String(!name));
    input.setAttribute("aria-invalid", String(!!input.value && !name));
    if (!name) {
      $("hint").textContent = input.value ? "Use only owner/repo or https://github.com/owner/repo." :
        "Enter owner/repo or its GitHub URL. No lookup.";
      return;
    }
    const repo = "https://github.com/" + name;
    $("hint").textContent = "Links for "+name+" · GitHub opens in a new tab.";
    // This offline page makes no branch guesses or API calls.
    $("draft").href = repo;
    $("root").href = repo;
    $("labels").href = repo + "/labels";
    $("issue").href = repo + "/issues";
    $("run").href = "../check/index.html#" + name;
    if (window.PoolShare) {
      const invite = PoolShare.taggedInvitation(name,location.href);
      $("invite").textContent = invite.markdown;
      $("share-help").textContent = invite.hosted ?
        "After setup, share this link. Contributors can check your project and find tagged issues." :
        "After setup, share this link to labelled issues on GitHub. No private preview address is included.";
      $("share-box").hidden = false;
    }
  }

  input.addEventListener("input", update);
  $("return-repo").onclick = () => input.focus();
  input.addEventListener("change", update);
  input.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.isComposing && slug(input.value)) $("draft").focus();
  });
  function fromLink() {
    input.value = slug(location.hash.slice(1));
    update();
  }
  window.addEventListener("hashchange", fromLink);
  window.addEventListener("pageshow", update);
  fromLink();
  update();

  async function copy(source, status, success, fallback) {
    const version = clearCopies();
    const target = $(source), text = target.textContent;
    const current = () => version === copyVersion && !document.hidden &&
      text === target.textContent && (source !== "invite" || !$("share-box").hidden);
    try {
      await navigator.clipboard.writeText(source === "json" ? text + "\n" : text);
      if (current()) $(status).textContent = success;
    } catch {
      if (!current()) return;
      if (source === "agent-task") $("agent-details").open = true;
      target.focus();
      window.getSelection()?.selectAllChildren(target);
      $(status).textContent = fallback;
    }
  }
  $("agent-copy").onclick = () => copy("agent-task", "agent-feedback", "Copied. Paste it in your repo’s agent chat.", "Copy the selected task manually.");
  $("copy").onclick = () => copy("json", "feedback", "JSON copied.", "Copy the selected JSON manually.");
  $("copy-label").onclick = () => copy("label", "label-feedback", "Label copied.", "Copy the selected label manually.");
  $("kit-box").hidden = !(window.PoolKit && window.PoolForm);
  $("kit").onclick = event => {
    if (!event.isTrusted || document.hidden || $("kit-box").hidden) return;
    const file = new Blob([PoolKit.zip()],{type:"application/zip"});
    const link = document.createElement("a");
    const url = URL.createObjectURL(file);
    link.href = url;
    link.download = "openpool-setup.zip";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url),30000);
    $("kit-status").textContent = "Extract into an empty folder. Review existing rules before adding any files.";
  };
  $("share").onclick = event => {
    if (!event.isTrusted || document.hidden || $("share-box").hidden) return;
    const text = $("invite").textContent, name = slug(input.value);
    if (!name || !text || text !== PoolShare.taggedInvitation(name,location.href).markdown) return;
    return copy("invite", "shared", "Invitation copied.", "Copy the selected invitation using your browser.");
  };
  $("show-qr").onclick = event => {
    if (!event.isTrusted || document.hidden || $("share-box").hidden) return;
    if (!$("qr-box").hidden) return hideQR();
    const name = slug(input.value);
    if (!name) return;
    const invite = PoolShare.taggedInvitation(name, location.href);
    if (invite.markdown !== $("invite").textContent) return;
    drawQR($("qr"), invite.url);
    $("destination").href = $("destination").textContent = invite.url;
    $("show-qr").setAttribute("aria-expanded", "true");
    $("show-qr").textContent = "Hide QR code";
    $("qr-box").hidden = false;
  };
  $("public-form").hidden = !window.PoolForm;
  $("form-file").onclick = event => {
    if (!event.isTrusted || document.hidden || !$("public-form").open) return;
    const file = new Blob([PoolForm.template()],{type:"text/yaml;charset=utf-8"});
    const address = URL.createObjectURL(file);
    const save = document.createElement("a");
    save.href = address;
    save.download = "openpool-request.yml";
    document.body.append(save);
    save.click();
    save.remove();
    setTimeout(() => URL.revokeObjectURL(address),30000);
    $("form-message").textContent = "Download requested. No files or issues were added to GitHub.";
  };

  // The invitation URL is ASCII, even for the longest accepted slug and origin.
  // One QR profile covers all of them offline. Version 10-L has four data
  // blocks of 68, 68, 69 and 69 bytes, each followed by 18 correction bytes.
  function drawQR(canvas, url) {
    const data = new TextEncoder().encode(url);
    if (data.length > 271) throw new RangeError("Invitation too long");
    const words = new Uint8Array(274);
    let pos = 0;
    function put(value, count) {
      for (let i = count - 1; i >= 0; i--, pos++)
        words[pos >> 3] |= (value >> i & 1) << (7 - pos % 8);
    }
    put(4, 4); // Byte mode
    put(data.length, 16);
    for (const value of data) put(value, 8);
    put(0, 4);
    for (let pad = 0; pos < words.length * 8; pad++) put(pad % 2 ? 17 : 236, 8);

    // Reed-Solomon parity in the QR field.
    function multiply(x, y) {
      let product = 0;
      while (y) {
        if (y & 1) product ^= x;
        y >>= 1;
        x = (x << 1) ^ (x & 128 ? 0x11d : 0);
      }
      return product;
    }
    const generator = [1];
    for (let root = 1; generator.length <= 18; root = multiply(root, 2)) {
      generator.push(0);
      for (let j = generator.length - 1; j > 0; j--) generator[j] ^= multiply(generator[j - 1], root);
    }
    const blocks = [words.slice(0,68), words.slice(68,136), words.slice(136,205), words.slice(205)];
    const parity = blocks.map(block => {
      const rem = new Uint8Array(18);
      for (const byte of block) {
        const factor = byte ^ rem[0];
        rem.copyWithin(0, 1);
        rem[17] = 0;
        for (let i = 0; i < 18; i++) rem[i] ^= multiply(generator[i+1], factor);
      }
      return rem;
    });
    const stream = [];
    for (const group of [blocks, parity])
      for (let i = 0; i < group[3].length; i++)
        for (const block of group) if (i < block.length) stream.push(block[i]);

    const size = 57;
    const grid = Array.from({length:size}, () => Array(size).fill(null));
    function target(x, y, radius) {
      for (let i = -radius; i <= radius; i++) for (let j = -radius; j <= radius; j++) {
        const d = Math.max(Math.abs(i), Math.abs(j));
        if (grid[y+j] && x+i >= 0 && x+i < size)
          grid[y+j][x+i] = radius === 4 ? d !== 2 && d !== 4 : d !== 1;
      }
    }
    target(3,3,4); target(53,3,4); target(3,53,4);
    for (const x of [6,28,50]) for (const y of [6,28,50])
      if (grid[y][x] === null) target(x,y,2);
    for (let i = 8; i < 49; i++) {
      grid[6][i] ??= i % 2 === 0;
      grid[i][6] ??= i % 2 === 0;
    }
    // Fixed version and format bits (level L, checkerboard mask 0).
    for (let i = 0; i < 18; i++) {
      const a = 46 + i % 3, b = Math.floor(i / 3);
      grid[a][b] = grid[b][a] = (0x0a4d3 >> i) & 1;
    }
    for (let i = 0; i < 15; i++) {
      const bit = (0x77c4 >> i) & 1;
      grid[i < 6 ? i : i < 8 ? i+1 : 42+i][8] = bit;
      grid[8][i < 8 ? 56-i : i === 8 ? 7 : 14-i] = bit;
    }
    grid[49][8] = 1;
    let bit = 0, up = true;
    for (let right = size-1; right > 0; right -= 2) {
      if (right === 6) right--;
      for (let row = 0; row < size; row++) {
        const y = up ? size-1-row : row;
        for (const x of [right, right-1]) {
          if (grid[y][x] !== null) continue;
          const value = (stream[bit >> 3] >> (7 - bit % 8)) & 1;
          grid[y][x] = value ^ ((x + y) % 2 === 0);
          bit++;
        }
      }
      up = !up;
    }
    // Four modules of clear space on each side.
    canvas.width = canvas.height = (size + 8) * 8;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "black";
    grid.forEach((row,y) => row.forEach((dark,x) => {
      if (dark) ctx.fillRect((x+4)*8, (y+4)*8, 8, 8);
    }));
  }
})();

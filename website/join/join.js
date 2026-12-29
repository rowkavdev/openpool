"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const input = $("repo");
  const config = $("json").textContent;
  const label = $("label").textContent;
  const fields = ["draft", "root", "labels", "issue", "run"];
  let shareVersion = 0;

  function slug(text) {
    // No URL resolution, credentials, escapes, path normalization or extra routes.
    const match = /^(?:https:\/\/github\.com\/)?([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100})\/?$/.exec(text);
    if (!match || /(?:^|\/)(?:sk-|gh[pousr]_|github_pat_|xoxb-)/i.test(text) || match[1].endsWith("-") || match[1].includes("--") ||
        [".", ".."].includes(match[2]) || match[2].toLowerCase().endsWith(".git")) return "";
    return (match[1]+"/"+match[2]).toLowerCase();
  }

  function update() {
    shareVersion++;
    const name = slug(input.value);
    $("share-box").hidden = true;
    $("invite").textContent = $("share-help").textContent = $("shared").textContent = "";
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
    const file = new URLSearchParams({filename:$("path").textContent, value:config});
    const issue = new URLSearchParams({title:"Repair broken file links in README.md", labels:label});
    $("hint").textContent = "Links for "+name+" · GitHub opens in a new tab.";
    $("draft").href = repo + "/new/HEAD?" + file;
    $("root").href = repo;
    $("labels").href = repo + "/labels";
    $("issue").href = repo + "/issues/new?" + issue;
    $("run").href = "../run/index.html#" + name;
    if (window.PoolShare) {
      const invite = PoolShare.invitation(name,location.href);
      $("invite").textContent = invite.markdown;
      $("share-help").textContent = invite.hosted ?
        "After setup, share this README link. Contributors choose when to check your project." :
        "After setup, share this link to labelled issues on GitHub. No private preview address is included.";
      $("share-box").hidden = false;
    }
  }

  input.addEventListener("input", update);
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

  $("copy").onclick = async () => {
    try {
      await navigator.clipboard.writeText(config);
      $("feedback").textContent = "JSON copied.";
    } catch {
      $("json").focus();
      const range = document.createRange();
      range.selectNodeContents($("json"));
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      $("feedback").textContent = "Copy the selected JSON manually.";
    }
  };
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
  $("share").onclick = async event => {
    if (!event.isTrusted || document.hidden || $("share-box").hidden) return;
    const text = $("invite").textContent, name = slug(input.value);
    if (!name || !text || text !== PoolShare.invitation(name,location.href).markdown) return;
    // The same invitation can reappear after an edit or a newer copy attempt.
    const version = ++shareVersion;
    $("shared").textContent = "";
    const current = () => version === shareVersion && !document.hidden &&
      !$("share-box").hidden && text === $("invite").textContent;
    try {
      await navigator.clipboard.writeText(text);
      if (current()) $("shared").textContent = "Invitation copied.";
    } catch {
      if (!current()) return;
      $("invite").focus();
      getSelection()?.selectAllChildren($("invite"));
      $("shared").textContent = "Copy the selected invitation using your browser.";
    }
  };
  $("public-form").hidden = !window.PoolForm;
  $("form-file").onclick = event => {
    if (!event.isTrusted || document.hidden || !$("public-form").open) return;
    const file = new Blob([PoolForm.template()],{type:"text/yaml;charset=utf-8"});
    const address = URL.createObjectURL(file);
    const save = document.createElement("a");
    save.href = address;
    save.download = "openpool-readme.yml";
    document.body.append(save);
    save.click();
    save.remove();
    setTimeout(() => URL.revokeObjectURL(address),30000);
    $("form-message").textContent = "Download requested. No files or issues were added to GitHub.";
  };
})();

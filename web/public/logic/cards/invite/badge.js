(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const result = $("result");
  const input = $("url");
  const offer = $("offer");
  const snippet = $("snippet");
  const home = /\/cards\/invite\/(index\.html)?$/.test(location.pathname)
    ? Invitation.suggestion(new URL("../index.html", location.href)) : "";
  let request, ready;

  function clear() {
    ready = null;
    offer.hidden = snippet.hidden = true;
    snippet.value = $("destination").textContent = $("feedback").textContent = "";
    $("save").disabled = true;
    const name = Invitation.repository(input.value);
    $("cards").href = "../index.html" + (name ? "#" + name : "");
  }

  function reset() {
    request = null;
    clear();
  }

  // check.js alone performs the check, pins the commit and owns the result.
  // Bind the displayed verdict to a real activation on this page, never a hint.
  $("submit").addEventListener("click", event => {
    if (!event.isTrusted || document.hidden) return;
    reset();
    const name = Invitation.repository(input.value);
    if (!name) return;
    input.value = "https://github.com/" + name;
    request = {name, url:input.value, hash:location.hash, wall:Date.now(), start:performance.now()};
  }, true);

  function valid() {
    if (!request || result.hidden || result.dataset.state !== "active") return false;
    const elapsed = Date.now() - request.wall;
    return request.url === input.value && request.hash === location.hash &&
      $("slug").textContent === request.name && elapsed >= 0 && elapsed < 120000 &&
      performance.now() - request.start < 120000;
  }

  function show() {
    clear();
    if (!valid()) return;
    const {name, url} = request;
    const tone = document.querySelector("input[name=tone]:checked").value === "dark" ? "dark" : "light";
    const file = tone + ".svg";
    const target = home ? home + "check/index.html#" + name : url;
    const markdown = home
      ? `[![Explore ${name} with OpenPool](${home}cards/invite/${file})](${target})`
      : `[Explore ${name} on GitHub](${target})`;
    ready = {markdown, file};
    $("destination").textContent = home
      ? "This site hosts the " + tone + " badge. Readers can choose to check the file at " + target
      : "No approved badge host here. Copy a plain link to " + target + " or save the image separately.";
    $("copy").textContent = home ? "Copy badge Markdown" : "Copy GitHub Markdown";
    $("save").disabled = false;
    offer.hidden = false;
    if (document.activeElement === $("verdict")) $("verdict").scrollIntoView({block:"start"});
  }

  new MutationObserver(() => {
    // Omit the checker's directory actions, which are relative to its own page.
    $("actions").replaceChildren();
    if (result.hidden) clear();
    else show();
  }).observe(result, {attributes:true, attributeFilter:["hidden"]});

  for (const radio of document.querySelectorAll("[name=tone]")) radio.addEventListener("change", show);
  input.addEventListener("input", reset);
  window.addEventListener("hashchange", reset);
  window.addEventListener("pagehide", reset);

  function permitted(event) {
    if (!event.isTrusted || document.hidden) return false;
    if (ready && valid()) return true;
    reset();
    $("status").className = "";
    $("status").textContent = "Check the file again before sharing.";
    return false;
  }

  $("save").addEventListener("click", event => {
    if (!permitted(event)) return;
    // file: documents cannot reliably download a sibling file with <a download>.
    // Serialize the local preview. Tests compare both variants to the hosted bytes.
    const art = document.querySelector("[name=tone]:checked").closest("label").querySelector("svg");
    const bytes = new XMLSerializer().serializeToString(art) + "\n";
    const url = URL.createObjectURL(new Blob([bytes], {type:"image/svg+xml"}));
    const link = document.createElement("a");
    link.href = url;
    link.download = "openpool-" + ready.file;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  });
  $("copy").addEventListener("click", async event => {
    if (!permitted(event)) return;
    const selected = ready;
    try {
      await navigator.clipboard.writeText(selected.markdown);
      if (ready === selected && valid()) $("feedback").textContent = "Markdown copied.";
    } catch {
      if (ready !== selected || !valid()) return;
      snippet.value = selected.markdown;
      snippet.hidden = false;
      snippet.focus();
      snippet.select();
      $("feedback").textContent = "Use your device’s Copy command on the selected Markdown.";
    }
  });
  reset();
})();

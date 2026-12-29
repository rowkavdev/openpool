"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const input = $("query"), list = $("list"), direct = $("direct");
  const check = "../check/index.html#";
  const hour = 3600000;
  const loaded = Date.now(), tick = performance.now();

  function slug(value) {
    if (typeof value !== "string" || !/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9_.-]{1,100}$/.test(value)) return false;
    const [owner, repo] = value.split("/");
    return !owner.includes("--") && repo !== "." && repo !== ".." && !repo.endsWith(".git");
  }
  function address(value) {
    if (!/^[\x21-\x7e]+$/.test(value)) return "";
    const raw = value.toLowerCase().replace(/^https:\/\/github\.com\//, "").replace(/\/$/, "");
    return slug(raw) ? raw : "";
  }
  function snapshot() {
    try {
      const data = JSON.parse($("catalog").content.textContent);
      if (data === null) return {directOnly:true};
      const [at, names] = data;
      if (!Array.isArray(data) || data.length !== 2 || !Number.isSafeInteger(at) || at <= 0 ||
          at * 1000 > loaded || !Array.isArray(names) || names.length > 5 ||
          !names.every((s,i) => slug(s) && s.split("/")[0] !== s.split("/")[1] && (!i || names[i-1] < s))) throw Error();
      return {end:at*1000+hour, names};
    } catch {
      return {reason:"This list is unreadable or dated in the future."};
    }
  }
  let data = snapshot(), timer;
  const now = () => Math.max(Date.now(), loaded + performance.now() - tick);
  function render() {
    clearTimeout(timer);
    const hadFocus = list.contains(document.activeElement);
    list.replaceChildren();
    list.hidden = true;
    $("date").textContent = "";
    const query = input.value.trim(), target = address(query);
    $("clear").hidden = !input.value;
    direct.hidden = !target;
    if (target) direct.href = check + target;
    else direct.removeAttribute("href");
    $("target").textContent = target ? "Check " + target : "";
    if (data.names && now() >= data.end) data = {reason:"This list has expired."};
    $("directory").hidden = !!data.directOnly && (!query || !!target);
    $("example").hidden = !!query || (data.names || []).includes("rowkavdev/openpool");
    let note = data.reason || "";
    if (data.names && !document.hidden) {
      const key = target || query.toLowerCase();
      const rank = name => name === key ? 0 : name.split("/")[1] === key ? 1 : name.startsWith(key) ? 2 : 3;
      const matches = data.names.filter(name => name.includes(key)).sort((a,b) => rank(a)-rank(b));
      if (data.names.length) {
        $("date").textContent = "Expires at " + new Date(data.end).toISOString().slice(11,19) + " UTC";
        note = matches.length ? "Choose a project to check its current file." : "No match in this list.";
      } else note = "No projects were verified for this list.";
      for (const name of matches) {
        const row = document.createElement("li"), link = document.createElement("a");
        const title = document.createElement("span"), action = document.createElement("span");
        title.textContent = name;
        action.textContent = "Check →";
        link.href = check + name;
        link.append(title,action);
        row.append(link);
        list.append(row);
      }
      list.hidden = !matches.length;
      if (target && matches.includes(target)) direct.hidden = true;
      timer = setTimeout(render, Math.max(0, data.end-now()));
    }
    if (list.hidden && !target) note += query ? " Try owner/name or a GitHub repository URL." : " Enter owner/name above or go straight to the checker.";
    if (data.directOnly) {
      $("heading").textContent = "Check a repository";
      note = query && !target ? "Enter both parts of the repository name, such as rowkavdev/openpool." : "";
    }
    $("status").textContent = note;
    $("fallback").hidden = !!target || !list.hidden;
    if (hadFocus && !document.hidden) input.focus({preventScroll:true});
  }
  function clear() {
    input.value = "";
    render();
    input.focus();
  }
  input.oninput = render;
  input.onkeydown = event => {
    if (event.isComposing) return;
    if (event.key === "Escape") clear();
    if (event.key === "Enter" && address(input.value.trim())) {
      render();
      (direct.hidden ? list.querySelector("a") : direct)?.click();
    }
  };
  $("clear").onclick = clear;
  function guard(event) {
    if (!data.names || now() >= data.end || document.hidden) {
      event.preventDefault();
      render();
    }
  }
  list.addEventListener("click", guard);
  list.addEventListener("auxclick", guard);
  list.addEventListener("contextmenu", guard);
  document.addEventListener("visibilitychange",render);
  window.addEventListener("pageshow",render);
  window.addEventListener("pagehide",()=>{list.replaceChildren();list.hidden=true;});
  window.addEventListener("focus",()=>{if (data.names && now()>=data.end) render();});
  $("search").hidden = false;
  render();
})();

(() => {
  "use strict";
  const main = document.querySelector("main");
  const cards = !!document.getElementById("explore");
  if (cards && location.protocol === "file:") {
    // An extracted source copy can edit the opt-in file without a server.
    const policy = document.createElement("meta");
    policy.httpEquiv = "Content-Security-Policy";
    policy.content = "connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'";
    document.head.append(policy);
    document.body.classList.add("offline");
    document.title = "Set up a repository · OpenPool";
    const brand = document.querySelector(".brand");
    brand.href = "#main";
    brand.setAttribute("aria-label", "OpenPool editor");
    document.querySelector(".mast nav").hidden = true;
    document.getElementById("how").hidden = true;
    document.getElementById("mode").textContent = "Offline editor";
    return;
  }
  const work = cards ? "/work.html" : "";
  const guide = document.createElement("dialog");
  guide.id = "guide";
  guide.setAttribute("aria-labelledby", "guideTitle");
  guide.setAttribute("aria-describedby", "guideIntro");
  document.body.append(guide);

  function add(parent, tag, text) {
    const part = document.createElement(tag);
    if (text) part.textContent = text;
    parent.append(part);
    return part;
  }
  const row = add(guide, "div");
  row.className = "guide-head";
  add(row, "h2", "How OpenPool works").id = "guideTitle";
  const close = add(row, "button", "Close");
  close.type = "button";
  close.className = "guide-close";
  close.onclick = () => guide.close();
  const intro = add(guide, "p", "Use spare agent time for open-source work. You choose the projects, review the issues and set the limits.");
  intro.id = "guideIntro";
  function link(label, detail, href, target) {
    const item = add(guide, "a");
    item.href = href;
    add(item, "strong", label + " →");
    add(item, "span", detail);
    item.onclick = event => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      guide.close();
      if (target) {
        event.preventDefault();
        target.focus({preventScroll:true});
        target.scrollIntoView({block:"center"});
      }
    };
    return item;
  }
  const find = link("Explore the directory", "", "/", cards && document.getElementById("query"));
  link("Review issues", "Check availability on GitHub. Choose one yourself, rank a list or let an agent suggest a reviewed issue.", work + "#work");
  link("Plan around a reset", "Set a ceiling for a session or week. Keep a separate token reserve in Usage.", work + "#limits");
  link("List a project or profile", "Add .github/openpool.json to a public repository. No signup. Download a README kit to share a snapshot.", "/#add", cards && document.getElementById("add"));
  add(guide, "p", "This studio cannot start a task, run a command or open a pull request. Keep downloaded policies private.").className = "guide-foot";
  document.getElementById("how").onclick = () => {
    const sample = document.getElementById("mode").dataset.mode === "fixture";
    find.lastElementChild.textContent = sample
      ? "This is a sample directory. Try example/core. Start in public mode to check real GitHub URLs."
      : "Search local listings or paste a GitHub repository URL. Direct checks require a public opt-in file.";
    guide.showModal();
  };
  document.querySelector(".skip").onclick = event => {
    event.preventDefault();
    main.focus({preventScroll:true});
    main.scrollIntoView({block:"start"});
  };
})();

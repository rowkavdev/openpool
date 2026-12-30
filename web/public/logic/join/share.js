(() => {
  "use strict";

  // The Vercel builder pins one reviewed home here, just as in cards/invitation.js.
  const published = new Set(["https://openpool-cyan.vercel.app/"]);

  function home(page) {
    if (published.size !== 1 || typeof page !== "string" || page.length > 2048) return "";
    // Match only the two setup routes. Never copy query parameters or fragments.
    const match = /^(https:\/\/(?!xn--)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.vercel\.app\/)join\/(?:index\.html)?(?:[?#][!-~]*)?$/.exec(page);
    return match && published.has(match[1]) ? match[1] : "";
  }

  function invitation(slug, currentPage) {
    if (typeof slug !== "string" || slug.length > 140 ||
        !/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9_.-]{1,100}$/i.test(slug) ||
        slug.split("/")[0].includes("--") || /\/\.{1,2}$|\.git$/i.test(slug) ||
        /(?:^|\/)(?:sk-|gh[pousr]_|github_pat_|xoxb-)/i.test(slug)) {
      throw new TypeError("Use a public repository name in owner/repo form.");
    }

    const repo = slug.toLowerCase();
    const base = home(currentPage);
    const url = base ? base + "issues/#" + repo :
      "https://github.com/" + repo + "/issues?q=" + encodeURIComponent('is:issue is:open label:"openpool"');
    const action = base ? "Browse issues on OpenPool" : "Browse tagged issues on GitHub";
    const markdown = "Contribute to `" + repo + "`. [" + action + "](" + url + ")";
    return Object.freeze({url, markdown, hosted:!!base});
  }

  window.PoolShare = Object.freeze({invitation});
})();

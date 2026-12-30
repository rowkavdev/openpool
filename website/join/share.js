(() => {
  "use strict";

  // The Vercel builder pins one reviewed home here, just as in cards/invitation.js.
  const published = new Set([]);

  function home(page) {
    if (published.size !== 1 || typeof page !== "string" || page.length > 2048) return "";
    // Match only the two setup routes. Never copy query parameters or fragments.
    const match = /^(https:\/\/(?!xn--)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.vercel\.app\/)join\/(?:index\.html)?(?:[?#][!-~]*)?$/.exec(page);
    return match && published.has(match[1]) ? match[1] : "";
  }

  function destination(slug, currentPage) {
    if (typeof slug !== "string" || slug.length > 140 ||
        !/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9_.-]{1,100}$/i.test(slug) ||
        slug.split("/")[0].includes("--") || /\/\.{1,2}$|\.git$/i.test(slug) ||
        /(?:^|\/)(?:sk-|gh[pousr]_|github_pat_|xoxb-)/i.test(slug)) {
      throw new TypeError("Use a public repository name in owner/repo form.");
    }

    return {repo:slug.toLowerCase(), base:home(currentPage)};
  }

  // Static exports include Check. Only the Next.js app has an /issues/ route.
  function taggedInvitation(slug, currentPage) {
    const {repo, base} = destination(slug, currentPage);
    const url = base ? base + "check/index.html#" + repo :
      "https://github.com/" + repo + "/issues?q=" + encodeURIComponent('is:issue is:open label:"openpool"');
    const action = base ? "Find issues with OpenPool" : "Browse tagged issues on GitHub";
    const markdown = "Contribute to `" + repo + "`. [" + action + "](" + url + ")";
    return Object.freeze({url, markdown, hosted:!!base});
  }

  // Preserve the separate invitation API for projects using the README-only policy.
  function invitation(slug, currentPage) {
    const {repo, base} = destination(slug, currentPage);
    const url = base ? base + "run/index.html#" + repo :
      "https://github.com/" + repo + "/issues?q=" + encodeURIComponent('is:issue is:open label:"openpool: readme"');
    const action = base ? "Check for a fix with OpenPool" : "Browse open README issues on GitHub";
    const markdown = "Help fix README links in `" + repo + "`. [" + action + "](" + url + ")";
    return Object.freeze({url, markdown, hosted:!!base});
  }

  window.PoolShare = Object.freeze({invitation,taggedInvitation});
})();

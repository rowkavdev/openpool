(() => {
  "use strict";

  // PoolDiff allows at most ten added ".md" suffixes on a 64 KiB source.
  const limit = 65536 + 10 * 3;

  function readable(text) {
    if (typeof text !== "string" || text.length > limit || !text.trim() ||
        /[\0-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ud800-\udfff\u2028\u2029]|\r(?!\n)|\p{Bidi_Control}/u.test(text) ||
        /^\uFEFF?(?:diff --git |--- a\/README\.md\r?\n\+\+\+ b\/README\.md)/.test(text)) return false;
    return new TextEncoder().encode(text).length <= limit;
  }

  // Only pass a fresh, non-sample PoolReader result and the exact reviewed
  // change.after from PoolRepair after PoolDiff.create(change) succeeded.
  function prepare(repo, commit, issueNumber, patchedFileText) {
    if (arguments.length !== 4 || typeof repo !== "string" || repo.length > 140 ||
        !/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9_.-]{1,100}$/.test(repo) ||
        repo.split("/")[0].includes("--") || /\/\.{1,2}$|\.git$/.test(repo) ||
        /(?:^|\/)(?:sk-|gh[pousr]_|github_pat_|xoxb-)/.test(repo) ||
        typeof commit !== "string" || !/^[0-9a-f]{40}$/.test(commit) || /^0+$/.test(commit) ||
        !Number.isSafeInteger(issueNumber) || issueNumber < 1 || issueNumber >= 1e10 ||
        !readable(patchedFileText)) {
      throw new TypeError("Invalid README handoff.");
    }

    const base = "https://github.com/" + repo;
    const issue = base + "/issues/" + issueNumber;
    return Object.freeze({
      // A pinned file view. The human chooses the verified branch and Edit.
      editor: base + "/blob/" + commit + "/README.md",
      issue,
      prTitle: "Correct relative file links in README.md",
      prBody: "Related to " + issue + "\n\n" +
        "This proposal updates relative file links in the root `README.md` " +
        "based on commit `" + commit + "`.",
      content: patchedFileText
    });
  }

  window.PoolSubmit = Object.freeze({prepare});
})();

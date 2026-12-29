"use strict";

// .github/ISSUE_TEMPLATE/openpool-readme.yml
// Anyone can file a request. Only a maintainer should add the eligibility label.
window.PoolForm = Object.freeze({
  template() {
    return `name: Broken README link
description: Ask a maintainer to check a link to a Markdown file in this project.
title: Check broken links in README.md
labels: ["openpool: request"]
body:
  - type: markdown
    attributes:
      value: |
        This issue is public. Keep the suggested title and leave out private details.

        A maintainer can add **openpool: readme** after review. A contributor can then use OpenPool to suggest up to 10 link fixes in the root **README.md**.

        OpenPool can correct capitalisation or add a missing **.md** only when one local file matches. It ignores issue text and leaves the repository unchanged.
  - type: checkboxes
    id: broken-link
    attributes:
      label: What I found
      options:
        - label: I found a broken link from the root README.md to a Markdown file in this project.
          required: true
`;
  }
});

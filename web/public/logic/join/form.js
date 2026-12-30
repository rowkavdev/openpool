"use strict";

// .github/ISSUE_TEMPLATE/openpool-request.yml
// Anyone can file a request. Only a maintainer should add the eligibility label.
window.PoolForm = Object.freeze({
  template() {
    return `name: Suggest work for OpenPool
description: Ask a maintainer to review a bug, feature or other contribution.
body:
  - type: markdown
    attributes:
      value: |
        This issue is public. Leave out private details. Report security vulnerabilities privately.
        A maintainer can add the **openpool** label after review.
  - type: textarea
    id: request
    attributes:
      label: What should change?
      description: Describe the problem or opportunity. Include steps to reproduce a bug when relevant.
    validations:
      required: true
  - type: textarea
    id: outcome
    attributes:
      label: How can we verify the result?
      description: Give an example of the expected behavior or a test that would pass.
    validations:
      required: true
`;
  }
});

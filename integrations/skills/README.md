# Choose one OpenPool suggestion in a chat

[OpenPool Pick](openpool-pick/SKILL.md) is an optional text skill. It helps you express a preference such as “small documentation first” without giving a chat access to your project, budget or tools.

1. Review the skill and add just the `openpool-pick` folder through your trusted skill loader. In Codex, you can call it by name with `$openpool-pick`. For a chat without skill support, provide the reviewed instructions as text. Use a trusted chat with tools disabled. Your provider may retain messages or charge for them.
2. Try [Work](../../docs/work.md#try-a-coding-chat) with the sample project. Choose **My agent → Preview shortlist → Choose with a chat**. Inspect **View exact request**. It shares up to ten issue IDs, kinds and sizes with a one-time reference and a fixed instruction.
3. Send a preference and the unchanged request together. For example, write **$openpool-pick Choose the smallest documentation task.** Then paste the copied JSON on the next line. Leave issue text, usage reports, policies and credentials out.
4. Paste only a single JSON answer into the original tab and choose **Recheck choice** before the timer ends. In the default sample, look for `example/core#5`. The studio checks the estimate locally. A suggestion grants no permission.

If the chat gives a reason instead, paste nothing. Cancel, clarify your preference and preview again. Each submission consumes the request, including mistakes. You have at most two minutes from preview. If your balance or reserve changes, update it locally and get a new offer even if the issue still fits. **Small** describes effort. For a price limit, adjust the available amount in Work before previewing.

The [Try example](../../examples/try/README.md) simulates a reply in a dropdown. The [MCP adapter](../planner_mcp/README.md) uses its own protocol. The website planner sends only local letters with estimates and ratings. Only Work produces this ID-based chat request. Instructions alone cannot enforce tool restrictions, authenticate a request or check freshness.

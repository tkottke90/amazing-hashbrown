---
title: Context is scarce
order: 2
updated: 2026-12-13
---

A language model reads a fixed-size window of text on every call: your conversation so far, the instructions it was given, descriptions of every tool it can use, and anything else the harness decided to include. That window is the **context**. A frontier model might have a very large one. A model you run yourself often has a small one, and every token spent on overhead is a token not available for your actual work.

This harness treats the context window as a budget, and most of its design follows from that.

## Pull, don't push

Instead of loading everything into the prompt up front, the harness gives the agent ways to fetch information when it needs it:

- **The wiki.** Knowledge lives in an on-disk knowledge base. The agent searches it and reads pages as needed, rather than carrying a pile of notes in every prompt. See [LLM Wiki as agent memory](/docs/wiki/llm-wiki/).
- **Skills and skill-gated tools.** Tools for a specific, less common job are only offered to the model while the matching skill is in use. Without a skill active, they take no space in the prompt. See [Skills and skill-gated tools](/docs/concepts/skills/).
- **Tool discovery.** Tools from MCP servers are enabled but not offered to the model by default. The agent searches for the ones a turn needs and asks for them, instead of every tool description being listed every time. See [Tools](/docs/concepts/tools/).
- **Iterative reading of long documents.** A long document is queried in steps rather than pasted into the prompt whole.
- **Self-documentation.** The agent can look up how the app itself works on demand, so the prompt does not need to explain it.

## Keeping a long conversation inside the window

As a thread grows, older messages are trimmed so the conversation fits a token budget. You can set that budget under **Settings → Model providers**: lower it for a small local model, raise it for a model with a large window. If one turn alone is too big for the budget, the app shortens it and, as a last resort, reports a context-length error instead of sending a request that cannot work.

## What this means for you

- A small model can be useful here, because it is not asked to hold the whole system in its head.
- If an answer seems to ignore something the agent should know, the information may not have been pulled in. You can attach a wiki page to a message as a reference, or orient the conversation to a wiki, so the content is included for that turn.
- If you set the context budget higher than your model's real window, the model's provider, not this app, will cut off or reject the request. Set it to what the model can actually handle.

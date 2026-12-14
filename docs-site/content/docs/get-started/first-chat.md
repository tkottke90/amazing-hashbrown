---
title: Your first chat
order: 5
updated: 2026-12-13
redirectFrom:
  - /docs/start-here/first-chat/
---

With a provider connected, open the app at `http://localhost:3000`.

## The pages

The sidebar takes you to the main areas of the app:

- **Dashboard** is the home page: cards of information you or the agent put there.
- **Chat** is where you talk to the agent. Each conversation is a **thread**, listed under **Threads**.
- **Wiki** is the agent's knowledge base. You can read and edit it.
- **Workspaces** group tasks and the files and knowledge for one piece of work.
- **Inbox** lists your tasks, including scheduled ones and ones that are waiting on you.
- **Monitoring** shows the task queue and what your providers are doing.
- **Settings** holds providers, tools, skills, MCP servers and agent behavior.

## Send a message

Start a new chat and type a question. The reply streams in as the model produces it. When the agent uses a tool, such as searching the wiki, you see the tool call in the thread.

![A chat thread where the agent searches the wiki and then answers with what it found](/img/docs/first-chat-reply-light.png 'The agent searched the wiki, then answered. The tool call it made is shown above the reply.')

Use the provider menu on the chat input to pick which provider and model answers. Pin the ones you use most as favorites so they sit at the top of that menu.

## Slash commands

Typing `/` in the chat input opens a menu of **skills**. A skill is a set of instructions the agent follows for a specific job, such as `/create-workspace` or `/ingest-document`. See [Skills and skill-gated tools](/docs/concepts/skills/).

## Ask it about itself

The agent has a built-in way to look up how this app works. If you ask it something like "what is a Widget in this app?", it searches the app's own documentation rather than guessing. If it cannot find an answer it should say so.

## Next

- [Context is scarce](/docs/concepts/context-is-scarce/): why the app behaves the way it does.
- [LLM Wiki as agent memory](/docs/wiki/llm-wiki/): what the agent remembers and where.

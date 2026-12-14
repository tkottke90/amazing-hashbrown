---
title: Use the wiki
order: 3
updated: 2026-12-13
redirectFrom:
  - /docs/guides/use-the-wiki/
---

This guide covers the practical ways to put knowledge in the wiki and get it back out. For the idea behind it, read [LLM Wiki as agent memory](/docs/wiki/llm-wiki/).

## Browse and edit

Open **Wiki**. Pick a domain, browse its pages, or use the graph view to see how pages link. Pages are Markdown files in your config directory under `wikiRoot`, so you can also edit them in a text editor. The agent sees your changes next time it reads the page.

## Add a document

Use the `/ingest-document` skill to break a document, such as meeting notes, into wiki pages. Give the agent the document and the domain you want the pages filed in.

## Use a page in a chat

Two ways to make sure the agent has a page in front of it:

- Attach it as a **wiki reference** on your message. Its content is read into that turn.
- Choose **Orient to wiki** in the chat input to make a domain's overview part of the context for the rest of the conversation.

Otherwise the agent decides on its own whether to search the wiki.

## Make search work well

Search ranks with an embedding model. Install one in Ollama (`ollama pull nomic-embed-text`) and check `embeddings.baseUrl` in `config.yaml` points at it as seen from where the app runs. Without a reachable embedding model, search still works but only matches keywords.

## Control what it writes

The background step writes new knowledge after each turn. To stop that, set `afterAgent.enabled: false`. Review what it wrote by browsing the domain; you can edit or delete any page.

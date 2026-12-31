---
title: Use the wiki
order: 2
updated: 2026-12-18
redirectFrom:
  - /docs/guides/use-the-wiki/
---

The practical ways to put knowledge in the wiki and get it back out. For the idea behind it, read [LLM Wiki as agent memory](/docs/wiki/llm-wiki/).

## Put knowledge in

- **Ask the Wiki Chat.** Tell it what to remember. See [The Wiki Chat](/docs/wiki/wiki-chat/).
- **Add a document.** Run the `/ingest-document` skill in the Wiki Chat to break a document, such as meeting notes, into pages filed in a domain you choose.
- **Add or edit a page.** See [Add, edit and delete pages](/docs/wiki/edit-a-page/).
- **Upload a whole wiki.** See [Upload a wiki](/docs/wiki/upload-a-wiki/).
- **Edit the files.** Pages are Markdown in your wiki folder.

## Get it back out

- **Browse.** See [Browse and read pages](/docs/wiki/browse-pages/) and [Read the graph](/docs/wiki/read-the-graph/), including how to focus the graph on a page.
- **Ask.** In any chat the agent can search the wiki when it decides to.
- **Point the agent at a page.** Stage a page on your message as a wiki reference, so its content is read into that turn. See [Attachments](/docs/chats/attachments/).
- **Point the agent at a domain.** [Orient a chat to a wiki](/docs/chats/orient-to-wiki/) to make a domain's overview part of every reply.

## Make search work well

Search ranks with an embedding model. Install one in Ollama (`ollama pull nomic-embed-text`) and check the embeddings settings point at it as seen from where the app runs. See [Embeddings](/docs/settings/embeddings/). Without a reachable embedding model, search still works but only matches keywords.

## Control what it writes

See [Control what the agent writes](/docs/wiki/control-what-it-writes/).

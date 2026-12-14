---
title: Browse and read pages
order: 5
updated: 2026-12-14
---

The **Document** view is a page list on the left and a reader on the right.

![A wiki page in the Document view with the page list on the left](/img/docs/wiki-page-light.png 'The Router page in the Document view. Its Related Pages list holds three links.')

## Read a page

1. Select **Document** above the canvas.
2. Choose a wiki domain in the selector at the top of the list.
3. Select a page. Pages are grouped by type: **Entities**, **Concepts**, **Comparisons**, **Queries** and **Summaries**.

The page's header shows its type, domain and confidence, when it has one. Links between pages work as links in the reader.

A domain with no pages shows **No pages yet. Use the chat to add content.**

## View a wiki's metadata

Select **View Metadata** to read three files that describe the whole domain: **Schema** (the rules for the wiki), **Index** (the list of pages) and **Log** (a record of changes). This view is read-only.

## Focus the wiki

Select **Focus Wiki** to orient the Wiki Chat to the domain you are in. It starts a new Wiki Chat conversation and asks the agent to orient to that domain, so its next answers draw on that wiki. The chat's header then shows the domain's name. To orient an ordinary chat, see [Orient a chat to a wiki](/docs/chats/orient-to-wiki/).

## The files on disk

Pages are Markdown files in your wiki folder (`wikiRoot`, default `./wiki`). See [Storage](/docs/settings/storage/). You can read or edit them with any editor. The agent sees your changes the next time it reads the page.

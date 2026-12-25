---
title: LLM Wiki as agent memory
order: 2
updated: 2026-12-13
redirectFrom:
  - /docs/concepts/llm-wiki/
---

A chat model forgets everything between conversations. The usual fix is to stuff a summary into every prompt, which is exactly what a small context window cannot afford. This harness uses an **LLM Wiki** instead: a folder of Markdown pages that the agent searches and reads when it needs them, and writes to when it learns something.

## Wiki domains

A wiki is organized into **wiki domains**, each one a named knowledge base. Two exist from the first start:

- `user` holds knowledge about you and your work.
- `self` holds what the agent has learned about its own environment and how to do things in it.

The agent can create more domains, and workspaces can be bound to one so that work lands in the right place. You browse and edit the wiki on the **Wiki** page. Because pages are plain files, you can also edit them with any editor.

![The Wiki page graph view: pages as dots, linked by lines, colored by wiki domain](/img/docs/wiki-graph-light.png 'The graph view on the Wiki page. Each dot is a page, each line a link between pages, and the colors mark wiki domains.')

## Reading the graph

Each dot in the graph is a page. A line joins two pages when one of them links to the other with a wiki link (a link written between double square brackets), and a dot grows with the number of links it has. Color marks the wiki domain the page belongs to. Switch to the **Document** view to read a page itself.

![The Router page in the Document view, with a Related Pages list linking to VLANs, DNS and NAS](/img/docs/wiki-page-light.png 'The Router page in the Document view. Its Related Pages list holds three links, which are the three lines leaving the Router dot in the graph above.')

## How the agent uses it

During a turn the agent can search the wiki, read a page, and read the wiki's index. Search uses an embedding model when one is configured and falls back to keyword matching when it is not, so wiki search keeps working, with lower-quality ranking, if your embedding model is unavailable.

You can also steer it yourself:

- **Wiki reference.** Attach a specific page to a message so its content is read into that turn.
- **Orient to a wiki.** From the chat input's "Orient to wiki" menu, make a domain's overview part of the model's context for the whole conversation, without waiting for the agent to decide to look.

## How it learns

After a turn finishes, a background step called **AfterAgent** reads what happened and decides whether anything is worth keeping. It runs after the reply has been delivered, so it never slows the conversation down. What it writes is limited by a **write scope**: a given conversation may only be able to write to certain domains, so a task in one workspace does not scribble in another's knowledge.

Memory is not all one kind of thing. Pages are told apart so that something the agent saw once is not later read back as a standing rule:

- an **episode** records something that happened, as of a moment;
- a **fact** is a claim meant to be read as currently true until contradicted;
- a **runbook** is a stored, reusable how-to, created deliberately;
- a **lesson** is a conclusion drawn from an episode and stays unconfirmed until promoted.

Pages written about code carry a record of the repository and commit they were written against, so a later reader can tell if the files have changed since.

## Staying in control

- Everything it wrote is on disk, readable and editable.
- You can turn the whole background step off with `afterAgent.enabled: false` in `config.yaml`. See [Configuration](/docs/reference/configuration/).
- A write the agent is unsure about can be turned into a task for you to review instead of being written straight away.
- The wiki has a lint check that finds broken structure, so a corrupted page does not silently poison searches.

## What the lint check finds

Ask the agent to lint a wiki domain. It reports problems such as these:

- links that point to a page that does not exist
- tags that are not in the domain's tag list
- pages that nothing links to, counting links from your other wiki domains
- empty pages, and pages tagged `tombstone`
- episodes that a newer page replaced, or that are over 90 days old with nothing linking to them
- pages that look like duplicates of each other

The check only reports. It does not change anything. To act on what it finds, [curate the wiki](/docs/wiki/curate-the-wiki/).

Next: [Use the wiki](/docs/wiki/use-the-wiki/).

---
title: Read the graph
order: 4
updated: 2026-12-14
---

The **Graph** view draws the wiki as a network. Use it to see which pages are central, which are isolated, and where domains connect.

## What you are looking at

- Each **dot** is a page. A dot grows with the number of links it has. Its **color** shows the wiki domain it belongs to.
- Each **line** is a link from one page to another. A grey line is an ordinary reference. A red dashed line means the page **contradicts** the other. A blue line links pages in two different domains.
- A dot with a dashed outline is a page marked `contested` in its frontmatter.

## Move around

- Scroll to zoom. Drag the background to pan.
- Drag a dot to move it.
- Hover a dot to see its title, page type, domain, confidence, tags and whether it is marked contested.
- Select **Open in editor** in that card to jump to the page in the **Document** view.
- Select **Recenter graph** to fit everything back on screen.

## Filter by domain

Above the graph, one button per wiki domain shows its color and name. Select a button to hide or show that domain's pages. A dimmed button means that domain is hidden.

For what a domain is, see [LLM Wiki as agent memory](/docs/wiki/llm-wiki/).

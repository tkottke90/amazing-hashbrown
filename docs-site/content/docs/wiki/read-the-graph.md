---
title: Read the graph
order: 4
updated: 2026-12-18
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

## Focus the graph on a page

Hover a dot to open its card and select **Pin**. The graph collapses to the pinned pages and the pages they link to directly in the domains you have shown; everything else hides, and the remaining dots resize to the smaller view. A pinned dot gets a solid ring in the primary color — a pinned page marked `contested` loses its dashed outline while it stays pinned.

Select **Unpin** in a pinned page's card to remove it from the focus. Pins survive switching between the **Graph** and **Document** views. Select **Clear focus** at the bottom right of the graph to unpin everything at once; its tooltip shows how many pages are pinned. Leaving the Wiki page clears the pins.

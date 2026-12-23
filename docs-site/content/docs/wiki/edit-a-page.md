---
title: Add, edit and delete pages
order: 6
updated: 2026-12-22
---

On the Wiki page, adding and editing both go through the agent. When you save, the page's text is not written to disk directly. It is sent as a message in the [Wiki Chat](/docs/wiki/wiki-chat/), and the agent makes the change. You can watch it do so, and answer if it asks a question.

To change a page's file directly instead, edit the Markdown file in your wiki folder. See [Browse and read pages](/docs/wiki/browse-pages/).

## Edit a page

1. In the **Document** view, select a page.
2. Select **Edit**. The page becomes a text box with its Markdown.
3. Change the text, then select **Save**. The agent receives "Update" and the page title with your text.

Select **Preview** to go back to the rendered page without saving.

## Add a page

1. In the **Document** view, choose the wiki domain, then select **New page**.
2. Enter a **Title** and choose a type. The types are Entities, Concepts, Comparisons, Queries and Summaries.
3. Optionally add **Initial content (optional)**.
4. Select **Create**. The request goes to the Wiki Chat.

## Delete a page

#### On the Wiki page

1. In the **Document** view, select a page.
2. Select the trash icon (**Delete page**) in the page's header.
3. Select **Delete** to confirm.

This one does not go through the agent. The page is removed right away.

#### By asking the agent

Ask in a chat, a workspace chat or the Wiki Chat, for example "delete the page on the old router". The agent asks you to approve each page before it deletes it: select **Delete** or **Keep**. Task runs and sub-agents cannot delete pages. They tell you which page should be removed.

## What happens to a deleted page

- The file moves to the `.trash` folder inside that domain's wiki folder, with the time of deletion in its name. Search, the graph and the agent no longer see it.
- Links to it from the same domain become plain text. Links from other domains are left as they are, and you are told about them.
- Its source files in `raw/` stay where they are. Deleting a page does not remove the original text from disk.

There is no restore button. To bring a page back, move its file from `.trash` to its old folder and remove the time from the name. The links that were turned into text stay as text.

## Reorganize

Ask the Wiki Chat to merge, split or rewrite pages.

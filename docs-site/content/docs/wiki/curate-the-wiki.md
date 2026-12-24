---
title: Curate the wiki
order: 7
---

A curation run collects the problems the lint check finds in all your wikis, so you can work through them in one place. A model suggests fixes for some of them. Nothing changes until you apply.

## Start a run

On the **Wiki** page, choose **Curate wikis**, pick a model and choose **Start curation**. The run checks every wiki that is not archived. While it is collecting, it also shows in your Inbox. Only one run can be open. Until you apply or discard it, the button reads **Review curation** and takes you back to it.

## What the model sees

For broken or missing links, unknown tags, contradictions, duplicates and oversized pages, the model gets that page and a few related pages, and suggests a fix with a short reason. Those pages are sent to the model you picked, so with a remote provider they leave your machine. A suggestion naming a page the model was not shown is thrown away.

Suggestions can be wrong. Read the reason, and the proposed text where the model rewrites a page, before you accept. **Accept all** accepts them without showing you each one. If the model cannot be reached, you can still decide every item yourself.

## Decide on each item

Each item is one page, source file or unregistered wiki with a problem. Its name stays at the top while you scroll through the cards below it. For each you can:

- choose **Accept recommendation**, where there is one
- choose a change on a card, such as adding a link, repointing a broken one, changing tags, editing the text or deleting the page
- choose **Keep as is**

Open **Decisions** to see what you have chosen and to undo a choice. **Show text** opens the current page (**Show file** for a source file), and **Open page** takes you to it.

**Accept all** and **Reject all** apply to the items the filters are showing. They only record your choice. **Accept all** skips items that have no recommendation.

A kept item comes back in the next run if the problem is still there.

## Split a page

An oversized page gets a **Split this page** card listing the parts, often with a suggested split. To accept a suggestion, choose **Accept recommendation**. To change the parts, choose **Adjust boundaries**. On any other page, choose **Split page**. The model only chooses where each new page starts, so your text is moved, not rewritten.

Both buttons open a full-size editor:

- Move a boundary with **▲** and **▼**, add one with **split here**, or **Merge** two parts.
- **Edit** a part to change its name, type, tags, lines or text, or to drop its lines.
- Once you edit a part's text, its boundaries are locked until you revert it.
- While you are editing a part, the boundaries cannot be moved.

**Save and accept** records your split. **Cancel** or closing the editor discards the changes you made in it. **Accept recommendation** replaces a split you adjusted with the suggested one.

The first part keeps the original file and gains links to the new pages. Links from other pages still point to it. A very long page gets no suggestion, but you can still split it by hand.

## Tell the agent what to do

Type a direction at the top of a page, such as "remove the 2025 schedule", and choose **Propose change**. You get a new suggestion to accept or ignore. It is never carried out by itself, and it can rewrite text, so read it first.

## Add a page

Use **Add page** above the list to bring in a page the checks did not report.

## Apply or discard

**Apply & close** makes the accepted changes and ends the run. Undecided items are left alone. **Discard run** ends it without changing anything.

Before changing a wiki, the run copies it into that wiki's `.trash` folder. There is no undo button: to restore a page, copy it back from there. These copies are not removed for you. A page edited after the run checked it is skipped and listed in the results.

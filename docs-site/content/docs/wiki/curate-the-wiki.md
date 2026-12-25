---
title: Curate the wiki
order: 7
---

A curation run collects the problems the lint check finds in all your wikis, so you can work through them in one place. A model suggests fixes for some of them. Nothing changes until you apply.

## Start a run

On the **Wiki** page, choose **Curate wikis**, pick a model and choose **Start curation**. The run checks every wiki that is not archived. While it is collecting, it also shows in your Inbox, and the review page has a progress bar that counts the pages the model is asked about. The browser tab title shows the same count while you are on that page. Only one run can be open. Until you apply or discard it, the button reads **Review curation** and takes you back to it.

## What the model sees

For broken or missing links, unknown tags, contradictions, duplicates and oversized pages, the model gets that page and a few related pages, and suggests a fix with a short reason. Those pages are sent to the model you picked, so with a remote provider they leave your machine. A suggestion naming a page the model was not shown is thrown away.

Suggestions can be wrong. Read the reason, and the proposed text where the model rewrites a page, before you accept. **Accept all** accepts them without showing you each one. If the model cannot be reached, you can still decide every item yourself.

## Decide on each item

Each item is one page, source file or unregistered wiki with a problem. Its name stays at the top while you scroll through the cards below it. For each you can:

- choose **Accept recommendation**, where there is one
- choose a change on a card, such as adding a link, repointing a broken one, changing tags, editing the text or deleting the page
- choose **Keep as is**, which also removes any instructions

Open **Decisions** to see what you have chosen and to undo a choice. **Show text** opens the current page (**Show file** for a source file), and **Open page** takes you to it.

### Settled cards

A card collapses once a choice deals with it. It turns green and shows what you chose. Open it to see the buttons again, with your choice marked. You can pick a different one or choose **Clear choice**.

To leave one finding for now, choose **Defer** on its card. The card turns amber, nothing changes for that finding, and the next run raises it again. **Keep as is** defers every card on the page. A page where you only deferred things counts as **Kept**.

Some cards share a choice. **Delete page** settles every card, so clearing it on one clears it on all. A contested page and a contradiction clear together. If you fixed several tags on one page, clearing one of them can leave a replacement tag behind, which **Edit metadata** removes.

Cards that say "Use Edit metadata below" turn green after any other metadata edit, because the app cannot tell whether your edit fixed the problem. Check those yourself.

**Accept all** and **Reject all** apply to the items the filters are showing, except pages with instructions or deferrals. They only record your choice. **Accept all** skips items that have no recommendation.

A kept item comes back in the next run if the problem is still there.

## Link an orphan page

An orphan is a page nothing links to. Curation suggests pages that could link to it, in two groups:

- **Hub pages** tie a topic together and should list it.
- **Related pages** have a subject that should point the reader to it.

Each comes with a short reason. Tick the ones you want and choose **Add links**. **Other page…** adds any page to the list. On **Apply**, each ticked page gets a link under **Related Pages**.

**Accept recommendation** and **Accept all** take only the model's best pick in each group. With no model, or when nothing fits, you only get **Other page…**.

The suggestions come from a shortlist: pages the orphan links to, pages that mention its title, search results, pages sharing its tags and one page from each other wiki. A good page can be missed.

## Move a page to another wiki

If a note was filed in the wrong wiki, choose **Move to wiki…** under **Other changes** and pick where it belongs. The list leaves out archived wikis. Nothing is recorded until you choose **Move** in the dialog.

Each wiki has its own list of tags. The dialog shows the page's tags that the other wiki doesn't have: ticked ones are added to it, and unticked ones come off the page.

A move replaces your other choices for that page. On **Apply**:

- the page goes to the same folder in the other wiki
- links to it follow it, except those in archived wikis, which can't be edited. Its own links still point at the pages they did.
- the source files it cites are copied. The originals stay.

You can't move a page if the other wiki already has one with that filename, or a different source file with the same name. Rename one of them first. A page with instructions waiting can't be moved, and Curation never suggests a move itself.

If a move fails part-way, the result says the page is now in both wikis. Check the new copy, then delete the old one.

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

Open **Decisions** on a page, type what you want, such as "remove the 2025 schedule", and choose **Add**. This records an instruction and does not call a model. It shows as **Pending**, and you can add more than one or undo any of them.

While instructions are pending, the button at the bottom reads **Draft N instructions**. Choose it and the model drafts the changes, one page at a time. Nothing is written. A page's instructions are drafted together, from your own version of the text if you edited it.

Each drafted page shows **Proposed by the agent** above its other cards. Read it, then choose **Accept** to add the changes to your decisions, or **Reject** to drop them with the instructions. A draft can rewrite text, so read it first. Use **To review** in the status filter to find the pages waiting for you.

If the model fails or proposes nothing, the instruction stays pending and the reason shows under **Decisions**. Choose **Draft** again, or undo the instruction. Drafting stops if the app restarts, and the instructions stay pending.

## Add a page

Use **Add page** above the list to bring in a page the checks did not report.

## Apply or discard

**Apply & close** makes the accepted changes and ends the run. It stays unavailable until every instruction has been drafted and reviewed. Undecided items are left alone. **Discard run** ends it without changing anything.

Before changing a wiki, the run copies it into that wiki's `.trash` folder. There is no undo button: to restore a page, copy it back from there. These copies are not removed for you. A page edited after the run checked it is skipped and listed in the results.

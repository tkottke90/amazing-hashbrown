---
title: Curate the wiki
order: 7
---

A curation run collects the problems the lint check finds in all your wikis, so you can work through them in one place. A model suggests fixes for some of them. Nothing changes until you apply.

## Start a run

On the **Wiki** page, choose **Curate wikis**, pick a model and choose **Start curation**. The run checks every wiki that is not archived. While it is collecting, it also shows in your Inbox. Only one run can be open. Until you apply or discard it, the button reads **Review curation** and takes you back to it.

## What the model sees

For broken or missing links, unknown tags, contradictions and duplicates, the model gets that page and a few related pages, and suggests a fix with a short reason. Those pages are sent to the model you picked, so with a remote provider they leave your machine. A suggestion naming a page the model was not shown is thrown away.

Suggestions can be wrong. Read the reason, and the proposed text where the model rewrites a page, before you accept. **Accept all** accepts them without showing you each one. If the model cannot be reached, you can still decide every item yourself.

## Decide on each item

Each item is one page, source file or unregistered wiki with a problem. For each you can:

- accept the recommendation, where there is one
- choose a change, such as adding a link, repointing a broken one, changing tags, editing the text or deleting the page
- choose **Keep as is**

**Accept all** and **Reject all** apply to the items the filters are showing. They only record your choice. **Accept all** skips items that have no recommendation.

A kept item comes back in the next run if the problem is still there.

## Apply or discard

**Apply & close** makes the accepted changes and ends the run. Undecided items are left alone. **Discard run** ends it without changing anything.

Before changing a wiki, the run copies it into that wiki's `.trash` folder. There is no undo button: to restore a page, copy it back from there. These copies are not removed for you. A page edited after the run checked it is skipped and listed in the results.

Large pages are reported, but a run cannot split them yet.

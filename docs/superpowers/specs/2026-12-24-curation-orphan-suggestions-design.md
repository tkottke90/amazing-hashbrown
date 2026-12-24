# Curation: link suggestions for orphan pages (stage 1)

Status: awaiting review

Stage 2, proposed hubs, is in `2026-12-24-curation-proposed-hubs-design.md`.

## Problem

An orphan card offers the whole page list. The model sees at most eight search hits and
gives one all-or-nothing recommendation, or none.

Only a link **into** a page stops it being an orphan, so every suggestion is a page that
would link to the orphan.

## Two kinds of suggestion

- **Hub**: a page that ties a topic together and should list this one.
- **Related**: a page whose own subject should point the reader here.

The model decides which is which. It is told each candidate's type and how many pages it
links to.

## Shortlist

Built without a model, at most 12 pages, from:

1. pages the orphan already links to
2. pages that mention its title without linking it (titles of four characters or more)
3. search hits in its wiki
4. pages sharing its tags
5. the best search hit in each other wiki

Each source gets a turn in that order until the list is full. Archived wikis and the page
itself are left out. Other wikis' pages can only be **Related**.

## Model call

Orphans get their own call, separate from the one for the item's other findings, which no
longer handles orphans. An orphan with other findings therefore costs two calls.

It returns up to three **Hub** and three **Related** entries: page, one-line reason, and
which one in each group is the best pick. An entry that names a page outside the shortlist
is dropped on its own; the entries do not depend on each other. If nothing fits, it says
why.

Instruction drafting is unchanged and can still add links.

## Data

A new `suggestions` column on `curation_items` (a new migration):
`{ from: PageRef, role: 'hub' | 'related', reason, best }[]`. The best picks also go into
`recommendation` as `add_link` actions, so **Accept recommendation** and **Accept all**
take only those.

## Card

- Two groups of checkboxes, each row showing the page and its reason.
- **Other page…** adds any page to the list, ticked.
- **Add links** records one `add_link` per ticked page, replacing this card's earlier
  links. The card collapses only then. Its headline is "Add N links".
- With no suggestions (no model, or nothing fits) the card has **Other page…** alone.

Writing is unchanged: each link goes under **Related Pages** on the page that gives it.
Deferring, clearing and the existing conflict rules apply as they do now.

## Testing

- Shortlist: each source, the cap, exclusions.
- Analyzer: the two calls; bad entries dropped; best picks become the recommendation.
- UI: ticking, **Add links**, replacing, **Other page…**, the no-suggestion card.
- E2E: tick two suggestions, add, reload, apply.
- Evals: a clear hub and a clear related page are picked; nothing is offered when nothing
  fits; a lookalike is not picked. The user runs them.
- Docs: `curate-the-wiki.md`.

## Out of scope

The model searching the wiki with tools; a link from the orphan back to its hub.

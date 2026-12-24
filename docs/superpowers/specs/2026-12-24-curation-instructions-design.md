# Curation instructions as pending decisions

Date: 2026-12-24
Status: design approved, spec awaiting review
Builds on: `2026-12-24-curation-detail-layout-design.md`

## Problem

**Propose change** calls the model at once, replaces the recommendation and clears
the decision. Every other choice on the curation page waits for **Apply**. An
instruction is a custom decision and should behave like one.

## Goals

- Adding an instruction calls no model.
- The model drafts all pending instructions together, when the user asks from the
  footer.
- Nothing a model drafted is written until the user has accepted it.

## Data

An instruction is part of the item's decision, in the existing `decision` JSON
column. No database migration.

```ts
type Decision =
  | { kind: 'keep' }
  | {
      kind: 'accept';
      actions: CurationAction[]; // may be empty when there are instructions
      instructions?: {
        texts: string[]; // at least one
        draft?: { actions: CurationAction[]; note: string };
        error?: string; // why the last attempt produced no draft
      };
    };
```

A decision needs at least one action or one instruction. Only a page can have
instructions.

A page's instructions have one of two states:

| State     | Meaning                              |
| --------- | ------------------------------------ |
| Pending   | No `draft`. It may carry an `error`. |
| To review | Has a `draft`.                       |

All of a page's instructions are drafted in **one** model call and reviewed as
**one** proposal. Separate calls would each rewrite the page from the same start
and overwrite each other.

Changing the list of texts discards `draft` and `error`.

## Adding an instruction

The input (placeholder "Tell the agent what to do", button **Add**) sits inside
**Decisions**, under the list and outside the list's scroll box. It is there for
every page item, analysed or not.

Each instruction is listed as `Pending: "<text>"`, or `To review: "<text>"` once
drafted, with an undo button. It counts in the badge. An `error` shows under the
list.

| Control                                | Effect on instructions               |
| -------------------------------------- | ------------------------------------ |
| **Accept recommendation**              | Kept.                                |
| **Keep as is**                         | Removed.                             |
| List **Accept all** and **Reject all** | Pages with instructions are skipped. |

## Drafting

The footer's main button depends on the run:

| Condition                | Button                                                |
| ------------------------ | ----------------------------------------------------- |
| Drafting                 | **Drafting…**, disabled                               |
| Any pending instructions | **Draft N instructions**                              |
| Any drafts to review     | **Apply & close**, disabled, with "N pages to review" |
| Otherwise                | **Apply & close**                                     |

`POST /api/v1/curation/draft` starts drafting every pending page and returns at
once. It needs a run that is `ready`, and refuses a second start while one is
going.

The server drafts one page at a time and sends `curation_updated` after each. The
run view gains `drafting: boolean`. The run's status does not change, and the flag
lives in memory: a restart stops drafting, the instructions stay pending, and the
user starts again. **Discard run** cancels the calls in flight.

The model gets the instructions as a numbered list when there is more than one. If
the decision holds a hand-edited text (`replace_content`), the model drafts from
that text.

A result is saved only if the page's instructions are still the ones that were
drafted. A model failure, or a proposal with no actions, sets `error` and leaves
the instructions pending. After three failures in a row the server stops and marks
the rest with the reason, as analysis does.

## Review

A **Proposed by the agent** card is the first card in the scroll area. It lists
the drafted actions and the model's note. A rewrite shows its text. A split shows
its parts, with **Adjust boundaries**.

- **Accept** merges the drafted actions into `actions` with the existing
  `withAction` rules and removes `instructions`.
- **Reject** removes `instructions`. Other decisions stay. With none left, the
  item is undecided.

When the draft splits a page that has a hand-edited text, the card says that
accepting drops the edit: split line numbers refer to the saved page.

The status filter gains **To review**, and the item list marks those pages.

`POST /apply` refuses while any instructions remain, pending or to review.

## Removed

`POST /items/:itemId/direction`, `directHandler`, `sendDirection` and
`DirectionBox`'s immediate call. `directItem` stays and does the drafting.

## Components

| Part                                        | Change                                                               |
| ------------------------------------------- | -------------------------------------------------------------------- |
| `curation-actions.ts`                       | `DecisionSchema` as above.                                           |
| `curation.handlers.ts`, `curation.route.ts` | Draft handler; apply and bulk rules; `drafting` in the view.         |
| `curation-analyzer.ts`                      | `directItem` takes a list of texts and an optional body.             |
| `ui/…/draft.ts`                             | Pure functions: add, remove, accept and reject; state of a decision. |
| `ui/…/item-header.tsx`                      | Instructions in the Decisions block.                                 |
| `ui/…/proposal-card.tsx` (new)              | The review card.                                                     |
| `ui/…/index.tsx`                            | Footer button states, filter.                                        |

## Testing

**API (Mocha):** the decision schema; draft saves a proposal and writes no page;
it drafts from the hand-edited body; a changed list of instructions drops the
result; failure and empty proposals set `error`; apply refuses pending and
unreviewed instructions; bulk decisions skip them.

**UI (Jest):** adding calls no model; accept and reject; each footer state.

**E2E (`013-WikiCuration.spec.ts`):** add an instruction, draft, review, accept,
apply, with the API mocked.

**Eval:** one new scenario in `wiki-curation` with two instructions at once,
written in `build-curation-suite.ts` so it fails first. The user runs it:
`npm run eval -- --suite wiki-curation --model <provider> --judge-model <provider>`.

## Docs

Update "Tell the agent what to do" and "Apply or discard" in
`docs-site/content/docs/wiki/curate-the-wiki.md`.

## Out of scope

Editing an instruction in place (remove it and add it again), showing drafting in
the Inbox, and instructions for source files or unregistered wikis.

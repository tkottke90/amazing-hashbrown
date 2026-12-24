# Curation detail: pinned header and split modal

Date: 2026-12-24
Status: design approved, spec awaiting review
Builds on: `2026-12-23-wiki-curation-design.md`

## Problem

The curation detail panel is one long scrolling column of cards. The page name,
the decisions and the direction box scroll out of view, and the split editor is a
small scrolling box inside the scrolling panel.

## Goals

- Keep the page's identity, its decisions and the main buttons in view.
- Scroll only the cards where the user makes changes.
- Give the split editor enough room for long pages.

## Scope

UI only (`ui/src/pages/curation/`). No API, schema, prompt or model behaviour
changes, so no eval scenarios. The item list, filters, bulk buttons, page header
and footer are unchanged.

## Layout

The detail panel (`main`, `data-testid="curation-detail"`) becomes a column with
two parts:

1. A pinned header that does not scroll.
2. A scroll area (`data-testid="curation-cards"`) holding the cards.

Both keep the current `max-w-3xl` centred column. Selecting another item starts
with the scroll area at the top and Decisions closed.

## Pinned header

In this order:

| Element                   | Behaviour                                                                                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Page path and wiki name   | As today.                                                                                                                                                     |
| **Show text**             | Opens a modal with the current text and a close button. For a source item the label is **Show file**. Hidden until the text has loaded, and when it is empty. |
| **Open page**             | A link styled as an outline button. Pages only. It stays an anchor so that opening in a new tab still works.                                                  |
| Status line               | "Waiting for a recommendation…", or the item's note when there is no recommendation.                                                                          |
| Recommendation line       | "Recommended: <actions>. <note>", at most three lines. Only when there is a recommendation.                                                                   |
| **Decisions**             | A `<details>` element, closed by default.                                                                                                                     |
| **Keep as is**            | On the Decisions summary row, outside the `<summary>`.                                                                                                        |
| **Accept recommendation** | Next to **Keep as is**. Only when there is a recommendation.                                                                                                  |
| Direction box             | Placeholder "Tell the agent what to do", button **Propose change**, "Thinking…" while it runs. Only for pages that have been analysed, as today.              |

**Decisions summary.** It reads "Decisions" with a badge holding the number of
chosen actions. A kept item shows the badge "Kept". An undecided item shows 0.

**Decisions body.** An unordered list of the chosen actions, each with an undo
button, as today. Its height is capped at about four rows (112px), then it
scrolls. With nothing chosen it says "Not decided yet." For a kept item it says
"Keep as is."

**Accept recommendation** replaces the chosen actions with the recommended ones,
which is what **Accept** does today. That includes overwriting a split the user
adjusted.

## Cards

The scroll area holds only things the user can act on, in this order:

1. A load error, if there is one.
2. **Proposed text**, when a rewrite is chosen or recommended. The user has to
   read it before accepting.
3. The split card, when a split is chosen or recommended, or the page is
   oversized.
4. One card per finding. The oversized finding gets no card of its own; its
   message moves into the split card.
5. **Other changes**, as today.

Removed: the **Recommended** card, the **Your decision** card and the **Current
text** card. Their contents are in the header.

## Split card

It shows:

- The oversized message, when there is one.
- One row per part: its name and line range. A dropped range reads "Dropped".
  With no chosen or recommended split there is one part, the whole page.
- **Adjust boundaries**, which opens the split modal.

The card has no accept button. A recommended split is accepted with **Accept
recommendation**. A split the user changes is accepted in the modal.

**Split page**, under Other changes, opens the same modal. It is hidden when the
split card is showing.

## Split modal

The modal fills nearly the whole window.

- **Left:** the numbered lines with the boundary controls (▲, ▼, **Merge**,
  **split here**), in one scrolling column.
- **Right:** one row per part with **Edit**. The column scrolls on its own.
- **Bottom, pinned:** **Cancel** and **Save and accept**.

Below the `md` breakpoint the two columns stack.

**Save and accept** records the split as a decision and closes the modal. It is
disabled with fewer than two parts.

**Cancel**, × and Escape close the modal and discard the changes, without asking.
Reopening starts from the chosen split, else the recommended one, else the whole
page.

**Edit** expands the part's form in place in the right column: name, type, tags,
first and last line, drop, and text. No second modal. One form is open at a time.
While it is open, the boundary controls and **Save and accept** are disabled, so
that a boundary move cannot throw away what is being typed.

## Components

| File                    | Change                                                                                        |
| ----------------------- | --------------------------------------------------------------------------------------------- |
| `index.tsx`             | `main` stops scrolling; the detail component owns the two regions.                            |
| `item-detail.tsx`       | Composes the header and the cards.                                                            |
| `item-header.tsx` (new) | Title row, Show text, Open page, status and recommendation lines, Decisions, direction box.   |
| `split-editor.tsx`      | Becomes the modal body: the two columns and the footer.                                       |
| `split-card.tsx` (new)  | Part rows and the button that opens the modal.                                                |
| `part-form.tsx` (new)   | `PartForm`, moved out of `split-editor.tsx`, with an `onCancel` prop in place of `useDialog`. |
| `finding-card.tsx`      | Drops the `page_size` hint.                                                                   |

`split-draft.ts` and `draft.ts` hold the logic and do not change. Modals use
`Modal` from `@tkottke90/preact-dialog`, as the editor does now.

## Error handling

Unchanged. A failed save of a decision shows a toast and reloads the run. A failed
direction request shows a toast. A failed page load shows its message in the
scroll area, and the header still allows **Keep as is** and **Accept
recommendation**.

## Testing

**Jest (`ui/test/`):**

- The header badge for undecided, kept and two chosen actions.
- **Accept recommendation** records the recommended actions, and is absent
  without a recommendation.
- The split modal: saving records the split, cancelling records nothing, and an
  open part form disables the boundary controls and saving.
- An oversized page renders no separate finding card.

**Playwright (`e2e/tests/013-WikiCuration.spec.ts`):**

- Update the steps that click **Accept** and **Accept split**.
- Add: after scrolling the cards, the page name and Decisions are still visible.
- Add: **Show text** opens a dialog with the page's text.
- Add: adjust a boundary in the modal, save, and see the split under Decisions.

## Docs

Update `docs-site/content/docs/wiki/curate-the-wiki.md`: where the buttons are,
**Show text**, the split modal and the direction box. It has no screenshots.

# Plan: settled curation cards

Spec: `../specs/2026-12-24-curation-settled-cards-design.md`

Each task: tests first, then code, then `npm run lint`, `npx prettier --check .`,
`npm test`, commit.

## 1. Deferrals in the API

- `api/src/services/curation-actions.ts`: accept branch gains
  `deferred: z.array(z.string().min(1).max(2000)).max(50).optional()`. The refine also
  passes when `deferred` is non-empty.
- `api/src/services/curation-apply.ts`: `acceptedItems` drops items with no actions, so
  a deferred-only page is neither hash-checked, backed up nor given a result.
- `api/src/routes/v1/curation.handlers.ts`: `bulkDecideHandler` skips items with
  deferrals. `saveAttempt` spreads the previous decision so `deferred` survives.
- `ui/src/services/curation-api.ts`: `deferred?: string[]` on `Decision`.

Tests: only-deferrals accepted; an empty one still refused; apply leaves the page and
records no result; bulk skips it; drafting keeps `deferred`.

Commit: `feat(curation): record deferred findings on a decision`

## 2. Card logic

New `ui/src/pages/curation/cards.ts`, pure:

- `cardsFor(item)`: one `{ key, finding? }` per card. Findings use `check:message`;
  `split` without an oversized finding; `proposed_text` when a `replace_content` is
  chosen or recommended. No split card for non-pages.
- `dealtWith(card, actions)`: the spec's table. Returns the settling actions.
- `cardState(card, decision)`: `undecided | accept | defer` and the headline.
- `deferCard(item, decision, card)` and `clearCard(item, decision, card)`, including
  the shared-action rules. On a `keep` decision the other cards become deferred.
- `prune(item, previous, next)`: drop deferred keys that `next.actions` now deals
  with; turn a choice made on a `keep` page into "others deferred".

`draft.ts`: **the trap.** `build`, `acceptActions`, `addInstruction`,
`removeInstruction`, `acceptDraft` and `rejectDraft` must all carry `deferred`.
`itemState` returns `keep` for a deferred-only decision.

Tests: one per table row; each shared rule; `keep`; `deferred` surviving every
`draft.ts` function.

Commit: `feat(curation): work out each card's state`

## 3. Settled cards

- New `settled-card.tsx`: a `<details>` in style B. Green or amber tint and border,
  icon, headline, "Accepted · …" or "Deferred · …", **Change**. The body is the card's
  own controls plus `CardFooter` (**Defer**, **Clear choice**). Undecided renders
  today's `Card` with the same footer. Key it by state so a new choice closes it.
- Used by `finding-card.tsx`, `split-card.tsx` and the Proposed text card, which gains
  **Use this text**. The chosen button is marked with a check and `aria-pressed`.
- `item-detail.tsx`: every `onDecide` goes through `prune`, including the header's.
- `item-header.tsx`: a "Deferred: …" row per key with undo; badge counts them.

Tests: collapses with the right headline for both states; Defer, Clear choice and
changing the choice call `onDecide` with the right decision.

Commit: `feat(curation): collapse settled cards`

## 4. End to end, docs

- `e2e/tests/013-WikiCuration.spec.ts`: accept one card, defer another, reload, both
  still settled; open one and change it. Update steps that expect a card to stay open.
- `docs-site/content/docs/wiki/curate-the-wiki.md`: accepting, deferring, changing.
- Screenshot at 1100×720 and check by eye.

Commit: `test(curation): cover settled cards; update the docs`

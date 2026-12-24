# Plan: link suggestions for orphan pages (stage 1)

Spec: `../specs/2026-12-24-curation-orphan-suggestions-design.md`. Each task ships with
its tests, passes lint, prettier and `npm test`, and is committed and pushed.

## 1. Shortlist

New `api/src/agents/orphan-shortlist.ts`: `shortlist(registry, isArchived, ref)` →
`{ ref, title, type, linkCount, excerpt }[]`, at most 12. One function per source
(linked from the orphan, title mentions, search, shared tags, other wikis), merged by
taking one from each in turn. No model.

Commit `feat(curation): shortlist pages that could link to an orphan`.

## 2. Model call and storage

- New `orphan-prompt.ts`: prompt and flat schema,
  `{ reason, suggestions: [{ page, role, why, best }] }`.
- New `orphan-suggester.ts`: the call and its filtering. Drop one by one: unknown page,
  duplicate, a fourth in a group, a **Hub** from another wiki. One `best` per group.
- `curation-analyzer.ts`: `analyseItem` makes this call for an orphan unless the item
  will be deleted, adds the best picks to the recommendation as `add_link`, and skips
  the old call when the item has no other finding. `orphans` leaves the old prompt's
  rules; directed drafting still allows `add_link`.
- `curation-store.ts`: migration adds `suggestions`; `setAnalysis` stores them. Take the
  next version number not used by any store.

Commit `feat(curation): suggest hub and related links for orphans`.

## 3. Card

- `curation-api.ts`: `suggestions` on the item.
- New `orphan-choices.tsx`: the two groups, **Other page…**, **Add links**.
- `cards.ts`: **Add links** replaces this card's links in one step; headline
  "Add N links".

Commit `feat(curation): tick the pages that should link to an orphan`.

## 4. Evals, E2E and docs

- `curation-eval-cases.ts`: clear hub and related picks; nothing fits; a lookalike.
  Replace the old orphan cases. Regenerate `suites/wiki-curation.yaml` with
  `build-curation-suite.ts`.
- `013-WikiCuration.spec.ts`: tick two, add, reload, apply.
- `curate-the-wiki.md`: orphan suggestions. Screenshot the card and check it.

Then the user runs the evals. Stage 2 waits for good picks.

Commit `test(curation): cover orphan suggestions; update the docs`.

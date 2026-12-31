# Curation instructions: implementation plan

Spec: `docs/superpowers/specs/2026-12-24-curation-instructions-design.md`. Read
it first. No code below has been run.

One branch, five tasks, in order. Test first. Each ends with a commit. Before
every commit: `npm run lint && npx prettier --check . && npm test`.

## The trap

A decision is rebuilt from its actions in several places
(`toDecision(withAction(actions, action))`, the undo buttons, bulk updates). Any
of them that forgets `instructions` silently deletes what the user typed. Task 3
makes `toDecision` take the old decision so this cannot be forgotten.

## Task 1: the decision shape and its rules

Files: `api/src/services/curation-actions.ts`, `curation-store.ts` (types only),
`api/src/routes/v1/curation.handlers.ts`, `ui/src/services/curation-api.ts`.

```ts
const InstructionsSchema = z.strictObject({
  texts: z.array(z.string().trim().min(1).max(2000)).min(1).max(20),
  draft: z
    .strictObject({ actions: z.array(CurationActionSchema).min(1), note: z.string() })
    .optional(),
  error: z.string().optional(),
});

// The accept branch of DecisionSchema. A discriminated union member cannot be
// refined in zod 3 or early zod 4; if `.refine` is rejected there, put the check
// on the union.
z.strictObject({
  kind: z.literal('accept'),
  actions: z.array(CurationActionSchema),
  instructions: InstructionsSchema.optional(),
}).refine((d) => d.actions.length > 0 || d.instructions, 'Choose an action or give an instruction');
```

- `decideHandler`: refuse instructions when `targetKind !== 'page'`, and run
  `actionsProblem` on `instructions.draft.actions` too.
- `bulkDecideHandler`: skip any item whose decision has instructions, for all
  three of `accept`, `keep` and `clear`.
- `applyHandler`: before the conflict check, fail with 409 when any item has
  instructions: `"N pages have instructions to draft or review."`

Tests (`curation.handlers.test.ts`): empty actions with instructions is saved;
empty with neither is refused; instructions on a source item are refused; each
bulk decision leaves instructions alone; apply refuses and writes nothing.

Commit: `feat(curation): hold instructions on a decision`

## Task 2: drafting

### 2.1 Analyzer

`directItem` takes an object, so the two new inputs are not positional:

```ts
export async function directItem(
  invoke,
  registry,
  isArchived,
  item,
  request: { texts: string[]; body?: string },
  signal,
): Promise<Recommendation>;

export const joinDirections = (texts: string[]) =>
  texts.length === 1 ? texts[0]! : texts.map((t, i) => `${i + 1}. ${t}`).join('\n');
```

`body` replaces `page.body` (and `truncated`) in the direction prompt only, and in
the context passed to `toRecommendation`. `proposeSplit` keeps the saved page,
because its line numbers must match the file.

Keep `directHandler` compiling by passing `{ texts: [text] }` until task 3.

### 2.2 Handler and route

```ts
const drafting = new Set<string>(); // run ids

export function draftHandler(deps): HandlerResult<{ view: RunView; drafted: Promise<void> }>;
```

- 409 unless the open run is `ready`, a model is available, something is pending
  and `drafting` does not hold the run.
- `drafted` mirrors `collectRun`: one `track()` controller, one page at a time,
  `announce` after each, `MAX_CONSECUTIVE_FAILURES`, `drafting.delete` in
  `finally` followed by a last `announce`.
- Body to draft from: the `replace_content` action in the decision, if any.
- Before saving, re-read the item. Save only if the run is still open and
  `JSON.stringify(texts)` is unchanged.
- Success: `instructions = { texts, draft: { actions, note } }`. No actions:
  `error: 'The agent proposed nothing: <note>'`. Thrown: `error: <message>`.
- `RunView` gains `drafting: boolean` everywhere it is built, the empty view
  included.
- Route: `POST /draft` with `asyncRoute`, returning `view` with 202.

Tests: saves a proposal and leaves the page file unchanged; two texts reach the
prompt numbered; a hand-edited body reaches the prompt; texts changed mid-call
drop the result (change them inside the fake invoker); failure and empty answer
set `error`; three failures stop the rest; second start refused; discard aborts.

Commit: `feat(curation): draft pending instructions on request`

## Task 3: adding instructions

### 3.1 `ui/…/draft.ts`

```ts
export type ItemState = 'undecided' | 'accept' | 'keep' | 'pending' | 'review';
export function itemState(decision: Decision | null): ItemState;
export function toDecision(actions, previous: Decision | null): Decision | null; // keeps instructions
export function addInstruction(decision, text): Decision; // drops draft and error
export function removeInstruction(decision, index): Decision | null; // same
export function acceptDraft(decision): Decision | null; // reduce draft.actions with withAction
export function rejectDraft(decision): Decision | null;
export function acceptActions(decision, actions): Decision; // the header button
```

Update every `toDecision` caller. Unit-test each function, including: undoing the
last action leaves the instructions; accepting a drafted delete removes the other
actions; accepting with no other change returns no `instructions` key.

### 3.2 Header

In `item-header.tsx`, inside `<details>`, under the scrolling list and outside it:
a form with the input and **Add**. Move it from `DirectionBox` (rename to
`InstructionInput`, no busy state). `onDirect` goes; adding is
`onDecide(addInstruction(item.decision, text))`. Show for every page item.

Each instruction is a list row, `Pending: "…"` or `To review: "…"`, with an undo
button. Badge: `actions.length + texts.length`. `error` sits under the list.

### 3.3 Remove the old path

Delete `directHandler`, its route and tests, `sendDirection`, `direct()` in
`index.tsx`, and the `onDirect` prop.

Commit: `feat(curation): add instructions as pending decisions`

## Task 4: draft and review

- `curation-api.ts`: `draftInstructions()`; `RunView.drafting`.
  `use-curation.ts` keeps `drafting` in a signal.
- `index.tsx` footer: the button table in the spec. `N` counts instruction texts
  across pages. Add `· N pending` and `· N to review` to the totals when above
  zero; `count()` uses `itemState`. Add **To review** to the status filter.
- `item-list.tsx`: mark `pending` as `…` / "Pending" and `review` as `?` /
  "To review".
- `proposal-card.tsx` (new): title "Proposed by the agent", the note, each
  drafted action by `describeAction`, the text for `replace_content`, the parts
  for `split`, **Accept** and **Reject**. First card in `item-detail.tsx`.
- **Adjust boundaries** there is a `SplitModal` whose `onAccept` replaces the
  split inside `draft.actions`; the user still has to press **Accept**.
- Warn "Accepting drops your edit to the text." when the draft has a split and the
  decision has a `replace_content`.

Jest: each footer state; the card's accept, reject and warning.

Commit: `feat(curation): review what the agent drafted`

## Task 5: eval, E2E, docs

- `curation-eval-cases.ts`: add `wcur-010-two-directions`, built with
  `joinDirections(['Remove the 2025 schedule, it was replaced.', 'Say that
restores are tested monthly.'])`; checks: `actions.0.type` equals `rewrite`,
  `actions.0.body` contains `02:00`, and contains `month`. Rename the two
  `direction` cases' wording only if the helper changes their prompt (it must
  not). Regenerate with `api/src/scripts/build-curation-suite.ts`.
- Hand the run to the user. Do not report a result:
  `npm run eval -- --suite wiki-curation --model <provider> --judge-model <provider>`
- E2E: add an instruction, assert no `/draft` call yet, draft, accept, apply.
  Replace the old **Propose change** steps. Open **Decisions** first.
- Docs: "Tell the agent what to do" and "Apply or discard".
- Screenshot at 1100×720: Decisions open with an instruction, and the review card.
  Jest and the role locators will not show overlap.

Commit: `test(curation): cover instructions; update the docs and eval suite`

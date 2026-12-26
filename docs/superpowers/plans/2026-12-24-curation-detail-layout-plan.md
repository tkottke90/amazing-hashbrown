# Curation detail layout: implementation plan

Spec: `docs/superpowers/specs/2026-12-24-curation-detail-layout-design.md`. Read
it first. No code below has been run.

One branch, four tasks, in order. Each task is test first and ends with a commit.
Before every commit: `npm run lint && npx prettier --check . && npm test`.

All paths are under `ui/src/pages/curation/` unless they start with another
directory.

## Facts that shape the code

- `test/__mocks__/preact-dialog.tsx` renders a modal's children always, ignores
  `title` and has no × button. `useDialog().close` does nothing there. It calls
  `onOpen` when the trigger is clicked.
- The real `Dialog` keeps children mounted while closed. A second copy of the
  page text in the DOM would break Playwright's strict text locators.

So both new modals render their body only after `onOpen`, and use an open counter
as the body's `key`. That also discards unsaved edits on the next open, whether
the user left with Cancel, × or Escape.

```tsx
const opens = useSignal(0);
<Modal trigger={trigger} onOpen={() => opens.value++}>
  {opens.value > 0 && <Body key={opens.value} />}
</Modal>;
```

Style the content through `contentClassName`, not `flex` on the `<dialog>`.

## Task 1: move `PartForm`

A move with one change, so it gets its own commit.

- Create `part-form.tsx` with `PartForm` from `split-editor.tsx`.
- Replace `useDialog()` with an `onCancel: () => void` prop. **Cancel** calls
  `onCancel()`. **Save** calls `onSave(edit.value)` only; the caller closes.
- Until task 3, `split-editor.tsx` wraps it so behaviour does not change:

```tsx
function ModalPartForm(props: Omit<PartFormProps, 'onCancel'>) {
  const { close } = useDialog();
  return (
    <PartForm
      {...props}
      onSave={(edit) => {
        props.onSave(edit);
        close();
      }}
      onCancel={() => close()}
    />
  );
}
```

Check: `npm test`. The existing E2E split test covers it.

Commit: `refactor(curation): move PartForm into its own file`

## Task 2: pinned header

### 2.1 Tests: `ui/test/curation-header.test.tsx`

Render `ItemHeader` directly with a small item factory. One `it` each:

- badge reads `0` for an undecided item
- badge reads `Kept` for a kept item, and the body says "Keep as is."
- badge reads `2` with two actions, and each has an undo button
- undoing one action calls `onDecide` with the other
- **Keep as is** calls `onDecide({ kind: 'keep' })`
- **Accept recommendation** calls `onDecide` with the recommended actions
- no **Accept recommendation** without a recommendation
- **Show text** is absent when `content` is empty, and reads **Show file** for a
  source item
- no **Open page** and no direction box for a source item

`<details>` content is in the DOM while closed, so no click is needed in Jest.

### 2.2 `item-header.tsx`

```tsx
export function ItemHeader({
  item,
  content,
  onDecide,
  onDirect,
}: {
  item: CurationItem;
  /** Empty until the page has loaded. */
  content: string;
  onDecide: (decision: Decision | null) => void;
  onDirect: (text: string) => Promise<void>;
});
```

Order and visibility are the table in the spec. Move the "Waiting for a
recommendation…" line, the note and the decision list here from
`item-detail.tsx`. Points that are easy to get wrong:

- The two buttons go **beside** `<details>`, not inside `<summary>`. Wrap both in
  a `relative` div and position the buttons `absolute right-0 top-0`.
- Badge: `item.decision?.kind === 'keep' ? 'Kept' : actions.length`.
- List: `max-h-28 overflow-y-auto`.
- Recommendation line: `line-clamp-3`,
  `Recommended: {item.recommendation.map(describeAction).join(', ')}. {item.note}`
- **Open page** is
  `<a className={buttonVariants({ variant: 'outline', size: 'sm' })}>`.
- **Show text** is a `Modal` as described above. Its body is the text in a `pre`
  with line numbers, scrolling within `max-h-[70vh]`.

In `controls.tsx`, change the `DirectionBox` placeholder to "Tell the agent what
to do".

### 2.3 Layout

`index.tsx`, the `main` element:

```tsx
<main className="flex min-h-0 flex-1 flex-col" data-testid="curation-detail">
```

The empty-state paragraph gets `p-6`.

`item-detail.tsx` returns two siblings:

```tsx
<>
  <div className="shrink-0 border-b border-border px-6 py-4 shadow-sm">
    <div className="mx-auto max-w-3xl">
      <ItemHeader … />
    </div>
  </div>
  <div className="min-h-0 flex-1 overflow-y-auto p-6" data-testid="curation-cards">
    <div className="mx-auto flex max-w-3xl flex-col gap-4">…cards…</div>
  </div>
</>
```

`main` is shared between items, but `ItemDetail` is keyed by `item.id`, so the
scroll position and `<details>` reset on their own.

Delete the **Recommended**, **Your decision** and **Current text** cards. Keep
**Proposed text**.

### 2.4 E2E

In `e2e/tests/013-WikiCuration.spec.ts`:

- `'Accept'` becomes `'Accept recommendation'`.
- Before asserting `Split into 2 pages`, click the `Decisions` summary. It is
  closed, so the list is not visible.

Commit: `feat(curation): pin the item details above the cards`

## Task 3: split card and modal

### 3.1 Tests: `ui/test/curation-split-modal.test.tsx`

- the card lists each part's name and line range, and a dropped range as
  "Dropped"
- the editor lines are not rendered before **Adjust boundaries** is clicked
- **Save and accept** calls `onAccept` with the parts
- **Save and accept** is disabled with one part
- **Cancel** does not call `onAccept`; reopening shows the starting parts
- while a part form is open, ▲, ▼, **Merge**, **split here** and **Save and
  accept** are disabled
- saving a part form changes the row and does not call `onAccept`

And in `ui/test/curation-finding-card.test.tsx`: a `page_size` finding is not
rendered as its own card. Test it through `ItemDetail` with `fetchItemDetail`
mocked, since that is where the filtering happens.

### 3.2 `split-editor.tsx`

Export `SplitModal`; `SplitEditor` becomes its private body.

```tsx
export function SplitModal(props: {
  trigger: JSX.Element;
  initial: Segment[];
  lines: string[];
  taxonomy: string[];
  onAccept: (parts: SplitPart[]) => void;
});
```

- Modal: `className="m-auto h-[94vh] w-[96vw] max-w-none p-0"`,
  `contentClassName="h-full"`, title `Split <path>`.
- Body: `flex min-h-0 flex-1 flex-col md:flex-row`. Lines on the left
  (`min-h-0 flex-1 overflow-auto`, no `max-h-96`), parts on the right
  (`md:w-72 overflow-y-auto`), footer below both.
- `const editing = useSignal<number | null>(null)`, holding the `start` of the
  part whose form is open. That part's row renders `PartForm` in place. Other
  rows' **Edit** buttons are disabled while `editing.value !== null`, as are the
  boundary controls and **Save and accept**.
- **Save and accept** calls `close()` and then `onAccept(toParts(list, total))`.
- Delete `ModalPartForm` from task 1.

### 3.3 `split-card.tsx`

```tsx
export function SplitCard(props: {
  message: string | null; // the page_size finding's message
  initial: Segment[];
  lines: string[];
  taxonomy: string[];
  onAccept: (parts: SplitPart[]) => void;
});
```

A `Card` titled "Split this page": the message, one row per segment
(`seg.drop ? 'Dropped' : seg.title`, `lines {start}–{endOf(…)}`), and a
`SplitModal` whose trigger is **Adjust boundaries**.

### 3.4 `item-detail.tsx`

- Remove the `splitting` signal.
- `showSplit = isPage && (split || item.findings.some((f) => f.check === 'page_size'))`
- Skip `page_size` when mapping findings to `FindingCard`.
- **Split page** under Other changes, shown when `!showSplit`, is a `SplitModal`
  trigger with `initial={whole()}`.
- Card order: error, Proposed text, split card, findings, Other changes.

Remove the `page_size` case from `finding-card.tsx`.

### 3.5 E2E

The split test becomes: **Split page** opens the dialog; inside it, **Split at
line 2**, **Edit Disks**, fill, **Save**, then **Save and accept**. Scope those
locators to the dialog.

Commit: `feat(curation): edit split boundaries in a full-size modal`

## Task 4: E2E coverage, docs, check by eye

- Add to the suite's `steps` and as a test: with enough finding cards to scroll,
  scroll `curation-cards` to the bottom, then assert the page heading and the
  `Decisions` summary are still in the viewport (`toBeInViewport`).
- Add: **Show text** opens a dialog containing the page's text.
- Update `docs-site/content/docs/wiki/curate-the-wiki.md`: **Accept
  recommendation** and **Keep as is** at the top of the item, **Decisions**,
  **Show text**, **Adjust boundaries** and **Save and accept**, and the direction
  box now at the top.
- Run `npx playwright test 013` from `e2e/`.
- Screenshot the real page at 1100×720 with a page of 200 or more lines, header
  closed and open, and the split modal. Jest cannot see layout.

Commit: `test(curation): cover the pinned header and dialogs; update the docs`

// Divide a page by lines. Text is moved, and only the user can change it.
import { useSignal } from '@preact/signals';
import { Modal, useDialog } from '@tkottke90/preact-dialog';
import { Fragment, type JSX } from 'preact';
import { Button } from '@/components/ui/button';
import type { SplitPart } from '@/services/curation-api';
import { PartForm } from './part-form';
import {
  cutAt,
  editPart,
  endOf,
  isLocked,
  mergeUp,
  moveStart,
  textOf,
  toParts,
  type Segment,
} from './split-draft';

export const PART_COLORS = [
  'border-violet-500',
  'border-sky-500',
  'border-emerald-500',
  'border-amber-500',
];
const SMALL = 'rounded border border-border px-2 text-xs disabled:opacity-40';

interface SplitProps {
  /** The footer's button; a proposal is saved, not accepted. */
  saveLabel?: string;
  initial: Segment[];
  lines: string[];
  taxonomy: string[];
  onAccept: (parts: SplitPart[]) => void;
}

/** A nearly full-screen editor, opened by `trigger`. */
export function SplitModal({
  name,
  trigger,
  ...props
}: SplitProps & { name: string; trigger: JSX.Element }) {
  // Each opening renders a fresh editor, so closing any way discards the edits.
  const opens = useSignal(0);
  return (
    <Modal
      title={`Split ${name}`}
      // The library caps modals at 60vw on large screens, and only a flex
      // dialog gives the editor a height to scroll within.
      className="my-auto flex h-[94vh] w-[96vw] max-w-none flex-col bg-background dark:bg-background lg:max-w-none"
      onOpen={() => opens.value++}
      trigger={trigger}
    >
      {opens.value > 0 && <SplitEditor key={opens.value} {...props} />}
    </Modal>
  );
}

function SplitEditor({
  initial,
  lines,
  taxonomy,
  onAccept,
  saveLabel = 'Save and accept',
}: SplitProps) {
  const { close } = useDialog();
  // The start of the part whose form is open. Boundaries are frozen meanwhile,
  // because moving one would throw away what is being typed.
  const editing = useSignal<number | null>(null);
  const segs = useSignal(initial);
  const list = segs.value;
  const total = lines.length;
  const set = (next: Segment[]) => (segs.value = next);
  const frozen = editing.value !== null;

  return (
    <div className="mt-2 flex min-h-0 flex-1 flex-col gap-3">
      <p className="text-xs text-muted-foreground">
        Move a boundary with ▲ ▼, cut a new one with “split here”, or merge two pages.
      </p>
      <div className="flex min-h-0 flex-1 flex-col gap-3 md:flex-row">
        <div className="min-h-0 flex-1 overflow-auto rounded-md border border-border py-1 font-mono text-xs">
          {list.map((seg, i) => {
            const locked = isLocked(list, i) || isLocked(list, i - 1);
            return (
              <Fragment key={seg.start}>
                {i > 0 && (
                  <div className="flex items-center gap-2 px-2 py-1 font-sans">
                    <span className="flex-1 border-t-2 border-dashed border-border" />
                    <span className="text-xs text-muted-foreground">
                      {locked ? 'locked: text was edited' : `boundary at line ${seg.start}`}
                    </span>
                    <button
                      type="button"
                      className={SMALL}
                      disabled={locked || frozen}
                      aria-label={`Move boundary at line ${seg.start} up`}
                      onClick={() => set(moveStart(list, i, seg.start - 1, total))}
                    >
                      ▲
                    </button>
                    <button
                      type="button"
                      className={SMALL}
                      disabled={locked || frozen}
                      aria-label={`Move boundary at line ${seg.start} down`}
                      onClick={() => set(moveStart(list, i, seg.start + 1, total))}
                    >
                      ▼
                    </button>
                    <button
                      type="button"
                      className={SMALL}
                      disabled={locked || frozen}
                      aria-label={`Merge at line ${seg.start}`}
                      onClick={() => set(mergeUp(list, i))}
                    >
                      Merge
                    </button>
                  </div>
                )}
                {lines.slice(seg.start - 1, endOf(list, i, total)).map((line, offset) => {
                  const n = seg.start + offset;
                  return (
                    <div
                      key={n}
                      className={`group flex gap-2 border-l-4 px-2 ${PART_COLORS[i % PART_COLORS.length]} ${seg.drop ? 'opacity-50' : ''}`}
                    >
                      <span className="w-6 shrink-0 text-right text-muted-foreground">{n}</span>
                      <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{line}</span>
                      {offset > 0 && seg.text === null && (
                        <button
                          type="button"
                          className={`${SMALL} font-sans opacity-60 group-hover:opacity-100`}
                          disabled={frozen}
                          aria-label={`Split at line ${n}`}
                          onClick={() => set(cutAt(list, n, lines))}
                        >
                          ✂ split here
                        </button>
                      )}
                    </div>
                  );
                })}
              </Fragment>
            );
          })}
        </div>

        <ul className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto md:w-80 md:flex-none">
          {list.map((seg, i) => {
            const end = endOf(list, i, total);
            const original = textOf(list, i, lines);
            const name = seg.drop ? `Dropped: ${seg.title}` : seg.title;
            return (
              <li
                key={seg.start}
                className={`shrink-0 rounded-md border-l-4 bg-muted/30 p-2 ${PART_COLORS[i % PART_COLORS.length]}`}
              >
                <p className="text-xs text-muted-foreground">
                  Lines {seg.start}–{end}
                  {i === 0 && ' · keeps the original path'}
                  {seg.text !== null && ' · text edited'}
                </p>
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {name} <span className="text-xs text-muted-foreground">({seg.type})</span>
                  </span>
                  {editing.value !== seg.start && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-label={`Edit ${name}`}
                      disabled={frozen}
                      onClick={() => (editing.value = seg.start)}
                    >
                      Edit
                    </Button>
                  )}
                </div>
                {editing.value === seg.start && (
                  <PartForm
                    first={i === 0}
                    taxonomy={taxonomy}
                    original={original}
                    initial={{
                      title: seg.title,
                      type: seg.type,
                      tags: seg.tags,
                      drop: seg.drop,
                      first: seg.start,
                      last: end,
                      text: seg.text ?? original,
                    }}
                    onSave={(edit) => {
                      set(editPart(list, i, edit, lines));
                      editing.value = null;
                    }}
                    onCancel={() => (editing.value = null)}
                  />
                )}
              </li>
            );
          })}
        </ul>
      </div>

      <div className="flex shrink-0 justify-end gap-2 border-t border-border pt-3">
        <Button type="button" variant="ghost" size="sm" onClick={() => close()}>
          Cancel
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={frozen || list.length < 2}
          onClick={() => {
            close();
            onAccept(toParts(list, total));
          }}
        >
          {saveLabel}
        </Button>
      </div>
    </div>
  );
}

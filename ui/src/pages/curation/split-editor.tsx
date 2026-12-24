// Divide a page by lines. Text is moved, and only the user can change it.
import { useSignal } from '@preact/signals';
import { Modal, useDialog } from '@tkottke90/preact-dialog';
import { Fragment } from 'preact';
import { Button } from '@/components/ui/button';
import type { SplitPart } from '@/services/curation-api';
import { Card } from './controls';
import { PartForm, type PartFormProps } from './part-form';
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

const COLORS = ['border-violet-500', 'border-sky-500', 'border-emerald-500', 'border-amber-500'];
const SMALL = 'rounded border border-border px-2 text-xs disabled:opacity-40';

/** Closes the dialog the form is in. */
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

/** Render with a key on `initial`, so a new proposal replaces the edits. */
export function SplitEditor({
  initial,
  lines,
  taxonomy,
  onAccept,
}: {
  initial: Segment[];
  lines: string[];
  taxonomy: string[];
  onAccept: (parts: SplitPart[]) => void;
}) {
  const segs = useSignal(initial);
  const list = segs.value;
  const total = lines.length;
  const set = (next: Segment[]) => (segs.value = next);

  return (
    <Card title="Split this page">
      <p className="text-xs text-muted-foreground">
        Move a boundary with ▲ ▼, cut a new one with “split here”, or merge two pages.
      </p>
      <div className="max-h-96 overflow-auto rounded-md border border-border py-1 font-mono text-xs">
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
                    disabled={locked}
                    aria-label={`Move boundary at line ${seg.start} up`}
                    onClick={() => set(moveStart(list, i, seg.start - 1, total))}
                  >
                    ▲
                  </button>
                  <button
                    type="button"
                    className={SMALL}
                    disabled={locked}
                    aria-label={`Move boundary at line ${seg.start} down`}
                    onClick={() => set(moveStart(list, i, seg.start + 1, total))}
                  >
                    ▼
                  </button>
                  <button
                    type="button"
                    className={SMALL}
                    disabled={locked}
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
                    className={`group flex gap-2 border-l-4 px-2 ${COLORS[i % COLORS.length]} ${seg.drop ? 'opacity-50' : ''}`}
                  >
                    <span className="w-6 shrink-0 text-right text-muted-foreground">{n}</span>
                    <span className="min-w-0 flex-1 truncate whitespace-pre">{line}</span>
                    {offset > 0 && seg.text === null && (
                      <button
                        type="button"
                        className={`${SMALL} font-sans opacity-60 group-hover:opacity-100`}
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

      <ul className="flex flex-col gap-2">
        {list.map((seg, i) => {
          const end = endOf(list, i, total);
          const original = textOf(list, i, lines);
          const name = seg.drop ? `Dropped: ${seg.title}` : seg.title;
          return (
            <li
              key={seg.start}
              className={`rounded-md border-l-4 bg-muted/30 p-2 ${COLORS[i % COLORS.length]}`}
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
                <Modal
                  title="Edit page"
                  className="mx-auto my-8 max-w-lg"
                  trigger={
                    <Button type="button" variant="outline" size="sm" aria-label={`Edit ${name}`}>
                      Edit
                    </Button>
                  }
                >
                  <ModalPartForm
                    key={JSON.stringify([seg, end])}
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
                    onSave={(edit) => set(editPart(list, i, edit, lines))}
                  />
                </Modal>
              </div>
            </li>
          );
        })}
      </ul>

      <Button
        type="button"
        size="sm"
        className="self-start"
        disabled={list.length < 2}
        onClick={() => onAccept(toParts(list, total))}
      >
        Accept split
      </Button>
    </Card>
  );
}

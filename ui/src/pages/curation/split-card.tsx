// The split in brief. The lines are edited in the modal.
import { Button } from '@/components/ui/button';
import type { SplitPart } from '@/services/curation-api';
import { DecisionCard, type Settling } from './settled-card';
import { endOf, type Segment } from './split-draft';
import { PART_COLORS, SplitModal } from './split-editor';

export function SplitCard({
  name,
  message,
  initial,
  lines,
  taxonomy,
  onAccept,
  settling,
}: {
  settling: Settling;
  name: string;
  /** Why the page is flagged as oversized, when it is. */
  message: string | null;
  initial: Segment[];
  lines: string[];
  taxonomy: string[];
  onAccept: (parts: SplitPart[]) => void;
}) {
  return (
    <DecisionCard title="Split this page" settling={settling}>
      {message && <p className="text-sm text-muted-foreground">{message}</p>}
      <ul className="flex flex-col gap-1 text-sm">
        {initial.map((seg, i) => (
          <li
            key={seg.start}
            className={`flex justify-between gap-2 rounded-md border-l-4 bg-muted/30 px-2 py-1 ${PART_COLORS[i % PART_COLORS.length]}`}
          >
            <span className="min-w-0 truncate">{seg.drop ? 'Dropped' : seg.title}</span>
            <span className="shrink-0 text-xs text-muted-foreground">
              lines {seg.start}–{endOf(initial, i, lines.length)}
            </span>
          </li>
        ))}
      </ul>
      <SplitModal
        name={name}
        initial={initial}
        lines={lines}
        taxonomy={taxonomy}
        onAccept={onAccept}
        trigger={
          <Button type="button" variant="outline" size="sm" className="self-start">
            Adjust boundaries
          </Button>
        }
      />
    </DecisionCard>
  );
}

// The footer's main button: draft what is waiting, or apply what is decided.
import { Button } from '@/components/ui/button';
import type { CurationItem, RunStatus } from '@/services/curation-api';
import { currentInstructions, itemState } from './draft';

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

export function RunActions({
  status,
  drafting,
  items,
  onDraft,
  onApply,
}: {
  status: RunStatus;
  drafting: boolean;
  items: CurationItem[];
  onDraft: () => void;
  onApply: () => void;
}) {
  const ready = status === 'ready';
  const pending = items
    .filter((i) => itemState(i.decision) === 'pending')
    .reduce((n, i) => n + currentInstructions(i.decision)!.texts.length, 0);
  const review = items.filter((i) => itemState(i.decision) === 'review').length;

  if (drafting || pending > 0) {
    return (
      <Button type="button" size="sm" disabled={drafting || !ready} onClick={onDraft}>
        {drafting ? 'Drafting…' : `Draft ${plural(pending, 'instruction')}`}
      </Button>
    );
  }
  return (
    <>
      {review > 0 && (
        <span className="text-sm text-muted-foreground">{plural(review, 'page')} to review</span>
      )}
      <Button type="button" size="sm" disabled={!ready || review > 0} onClick={onApply}>
        Apply &amp; close
      </Button>
    </>
  );
}

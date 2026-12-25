import { collectProgress } from '@/hooks/use-curation';
import type { CurationItem, RunStatus } from '@/services/curation-api';

/** The count comes first so a narrow browser tab still shows it. */
export function curationTitle(status: RunStatus | undefined, items: CurationItem[]) {
  if (status !== 'collecting') return 'Wiki curation';
  const { done, total } = collectProgress(items);
  return `(${total ? `${done}/${total}` : '…'}) Wiki curation`;
}

/** Open-ended until linting has said how many pages there are. */
export function CollectProgress({ items }: { items: CurationItem[] }) {
  const { done, total, current } = collectProgress(items);
  const label = total ? `Asking the model: ${done} of ${total} pages` : 'Checking your wikis…';
  return (
    <div role="status" className="mt-2 flex flex-col gap-1 text-sm">
      <span>{label}</span>
      <div
        role="progressbar"
        aria-label="Collection progress"
        aria-valuemin={0}
        aria-valuemax={total || undefined}
        aria-valuenow={total ? done : undefined}
        className="h-2 w-full overflow-hidden rounded-full bg-muted"
      >
        <div
          className={`h-full bg-primary ${total ? 'transition-all' : 'animate-pulse'}`}
          style={{ width: total ? `${(done / total) * 100}%` : '100%' }}
        />
      </div>
      {current && (
        <span className="truncate text-xs text-muted-foreground">
          Working on {current.wikiId}: {current.path}
        </span>
      )}
      <span className="text-xs text-muted-foreground">Apply is available when it finishes.</span>
    </div>
  );
}

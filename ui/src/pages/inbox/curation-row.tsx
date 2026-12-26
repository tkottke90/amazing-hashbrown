// A Curation Run shows in the Inbox only while it is collecting. It is not a
// task and never counts towards the badge.
import { useEffect } from 'preact/hooks';
import { curationRun, refreshCuration } from '@/hooks/use-curation';

export function CurationRow() {
  useEffect(() => {
    void refreshCuration();
  }, []);

  if (curationRun.value?.status !== 'collecting') return null;
  return (
    <div
      data-testid="inbox-curation-row"
      class="mb-6 flex items-center justify-between gap-4 rounded-xl border border-border px-4 py-3"
    >
      <p class="text-sm font-medium">Wiki curation</p>
      <p class="flex-1 text-sm text-amber-700 dark:text-amber-400">Collecting…</p>
      <a href="/wiki/curation" class="text-sm underline">
        Open
      </a>
    </div>
  );
}

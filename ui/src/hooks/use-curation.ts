// The open Curation Run, shared by the Wiki toolbar button, the Inbox row and
// the review page. Refreshed by the curation_updated broadcast.
import { signal } from '@preact/signals';
import { fetchOpenRun, type CurationItem, type CurationRun } from '@/services/curation-api';

export const curationRun = signal<CurationRun | null>(null);
export const curationItems = signal<CurationItem[]>([]);
export const curationLoaded = signal(false);
/** The server is drafting instructions. */
export const curationDrafting = signal(false);

/**
 * How far a collecting run has got through the pages the model is asked about.
 * Items that need no model are stamped as analysed when they are created, so
 * counting them would start the bar mostly full.
 */
export function collectProgress(items: CurationItem[]) {
  const asked = items.filter((i) => i.analysedAt !== i.createdAt);
  return {
    done: asked.filter((i) => i.analysedAt).length,
    total: asked.length,
    // The server takes them in list order.
    current: asked.find((i) => !i.analysedAt),
  };
}

export async function refreshCuration(): Promise<void> {
  try {
    const view = await fetchOpenRun();
    curationRun.value = view.run;
    curationItems.value = view.items;
    curationDrafting.value = view.drafting;
    curationLoaded.value = true;
  } catch {
    // best-effort: stays as it was until the next event or visit
  }
}

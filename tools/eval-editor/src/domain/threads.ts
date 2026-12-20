import { z } from 'zod';

// The local index of threads pulled from a harness API. It holds metadata and the review state
// only: message text is never part of it (see the thread import spec, "Cache").

export const DETECTOR_KINDS = [
  'retried-reply',
  'model-error',
  'loop-guard',
  'random-sample',
] as const;
export type DetectorKind = (typeof DETECTOR_KINDS)[number];

export const ReviewSchema = z.object({
  status: z.enum(['pending', 'accepted', 'dismissed']),
  dismissReason: z.string().optional(),
  acceptedEvalId: z.string().optional(),
  verdict: z.enum(['good', 'bad', 'unsure']).optional(),
  note: z.string().optional(),
  seconds: z.number().nonnegative().optional(),
});
export type Review = z.infer<typeof ReviewSchema>;

export const IndexEntrySchema = z.object({
  id: z.string().min(1),
  source: z.string().min(1),
  title: z.string(),
  updatedAt: z.string(),
  fetchedAt: z.string(),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  review: ReviewSchema,
  flags: z.array(z.enum(DETECTOR_KINDS)),
});
export type IndexEntry = z.infer<typeof IndexEntrySchema>;

export const SourceInfoSchema = z.object({
  baseUrl: z.string(),
  lastSyncAt: z.string(),
  scanned: z.number().int().nonnegative(),
  apiVersionNote: z.string().optional(),
});
export type SourceInfo = z.infer<typeof SourceInfoSchema>;

export const ThreadCacheSchema = z.object({
  version: z.literal(1),
  sources: z.record(z.string(), SourceInfoSchema),
  threads: z.record(z.string(), IndexEntrySchema),
  blind: z.boolean().default(false),
});
export type ThreadCache = z.infer<typeof ThreadCacheSchema>;

export const emptyCache = (): ThreadCache => ({
  version: 1,
  sources: {},
  threads: {},
  blind: false,
});

/** Thread ids are unique in practice; if one repeats under a second source it is keyed `source:id`. */
export function entryKey(source: string, id: string, cache: ThreadCache): string {
  const existing = cache.threads[id];
  return existing && existing.source !== source ? `${source}:${id}` : id;
}

/** Adds or refreshes entries. Fetch data is replaced; an existing entry's review is always kept. */
export function upsertEntries(cache: ThreadCache, entries: IndexEntry[]): ThreadCache {
  const threads = { ...cache.threads };
  for (const incoming of entries) {
    const key = entryKey(incoming.source, incoming.id, { ...cache, threads });
    const existing = threads[key];
    threads[key] = existing ? { ...incoming, review: existing.review } : incoming;
  }
  return { ...cache, threads };
}

import { randomUUID } from 'node:crypto';
import { redactValue, type Redaction } from '@tkottke90/evaluations/redact';
import { applyRandomSample, DETECTOR_LABELS } from '../domain/detectors.js';
import type { EvalDraft } from '../domain/draft.js';
import type { createThreadCache } from '../domain/thread-cache.js';
import { redactThreadDraft, ThreadDraftError, threadToDraft } from '../domain/thread-to-draft.js';
import type { ThreadDetail, ThreadMessage } from '../domain/thread-types.js';
import {
  upsertEntries,
  type DetectorKind,
  type IndexEntry,
  type Review,
  type ThreadCache,
} from '../domain/threads.js';
import {
  fetchThreadDetail,
  sourceOf,
  syncThreads,
  type SyncBatch,
} from '../integrations/threads-client.js';

// The import page's logic as plain functions over injected dependencies (cache, fetch, clock).
// In-memory only: the one-step undo and the one-time draft tokens. Thread text is fetched on demand
// and never stored.

const TOKEN_TTL_MS = 30 * 60 * 1000;
const SAMPLE_PER_MODEL = 3;
const SAMPLE_SEED = 'eval-editor';

export interface ImportQuery {
  status: string;
  model: string;
  provider: string;
  detector: string;
  q: string;
  selected: string;
}

export interface ImportRow extends IndexEntry {
  key: string;
  /** Plain-language reasons the thread was flagged. Empty in blind mode. */
  why: string[];
}

export interface ImportView {
  rows: ImportRow[];
  filters: ImportQuery;
  models: string[];
  providers: string[];
  sources: {
    source: string;
    baseUrl: string;
    lastSyncAt: string;
    scanned: number;
    apiVersionNote?: string;
  }[];
  counts: { pending: number; accepted: number; dismissed: number };
  selected: ImportRow | null;
  stats: { avgSeconds: number | null };
  blind: boolean;
  recovered: boolean;
}

export interface ReaderMessage {
  seq: number;
  kind: string;
  text: string;
  status?: string;
  model?: string;
  superseded: boolean;
  retryOf?: string;
  tool?: { name: string; args: string; result: string };
  selectable: boolean;
}

export type ReaderResult =
  | { ok: true; entry: ImportRow; messages: ReaderMessage[]; redactions: number }
  | { ok: false; message: string };

export type AcceptResult =
  { ok: true; token: string; redactions: Redaction[] } | { ok: false; message: string };

export interface ConsumedDraft {
  draft: EvalDraft;
  redactions: Redaction[];
}

type CacheStore = ReturnType<typeof createThreadCache>;

export interface ImportDeps {
  cache: CacheStore;
  fetch: typeof fetch;
  now?: () => number;
  newToken?: () => string;
}

const show = (value: unknown): string =>
  typeof value === 'string' ? value : JSON.stringify(value ?? null);

export function toReaderMessages(detail: ThreadDetail): ReaderMessage[] {
  return [...detail.messages]
    .sort((a, b) => a.seq - b.seq)
    .map((m: ThreadMessage) => ({
      seq: m.seq,
      kind: m.kind,
      text: m.content ?? '',
      ...(m.status ? { status: m.status } : {}),
      ...(m.model ? { model: m.model } : {}),
      superseded: m.superseded === true,
      ...(m.retryOf ? { retryOf: m.retryOf } : {}),
      ...(m.kind === 'tool_call'
        ? {
            tool: {
              name: m.toolName ?? '',
              args: show(m.inputs ?? {}),
              result: show(m.outputs),
            },
          }
        : {}),
      selectable: m.kind === 'assistant',
    }));
}

export function createImportService(deps: ImportDeps) {
  const now = deps.now ?? Date.now;
  const newToken = deps.newToken ?? randomUUID;
  const tokens = new Map<string, ConsumedDraft & { expires: number }>();
  let lastChange: { key: string; previous: Review } | null = null;
  let recovered = false;

  // Recomputed over the whole index after every batch, so the sample stays one per-model draw.
  const sampled = (threads: ThreadCache['threads']): ThreadCache['threads'] => {
    const keys = Object.keys(threads);
    const next = applyRandomSample(
      keys.map((k) => threads[k] as IndexEntry),
      { perModel: SAMPLE_PER_MODEL, seed: SAMPLE_SEED },
    );
    return Object.fromEntries(keys.map((k, i) => [k, next[i] as IndexEntry]));
  };

  async function load(): Promise<ThreadCache> {
    const loaded = await deps.cache.load();
    if (loaded.recovered) recovered = true;
    return loaded.cache;
  }

  const toRow = (key: string, e: IndexEntry, blind: boolean): ImportRow =>
    blind
      ? { ...e, key, model: null, flags: [], why: [] }
      : { ...e, key, why: e.flags.map((f) => DETECTOR_LABELS[f]) };

  const find = (cache: ThreadCache, keyOrId: string): ImportRow | null => {
    const direct = cache.threads[keyOrId];
    if (direct) return toRow(keyOrId, direct, cache.blind);
    const hit = Object.entries(cache.threads).find(([, e]) => e.id === keyOrId);
    return hit ? toRow(hit[0], hit[1], cache.blind) : null;
  };

  async function setReview(key: string, review: Review): Promise<void> {
    const cache = await load();
    const entry = cache.threads[key];
    if (!entry) return;
    lastChange = { key, previous: entry.review };
    await deps.cache.save({
      ...cache,
      threads: { ...cache.threads, [key]: { ...entry, review } },
    });
  }

  return {
    async view(query: ImportQuery): Promise<ImportView> {
      const cache = await load();
      // Filters read the real values; only what is returned is masked in blind mode.
      const all: ImportRow[] = Object.entries(cache.threads).map(([key, e]) =>
        toRow(key, e, false),
      );
      const status = query.status || 'pending';
      const text = query.q.trim().toLowerCase();
      const rows = all
        .filter((r) => status === 'all' || r.review.status === status)
        .filter((r) => !query.model || r.model === query.model)
        .filter((r) => !query.provider || r.provider === query.provider)
        .filter((r) => !query.detector || r.flags.includes(query.detector as DetectorKind))
        .filter((r) => !text || r.title.toLowerCase().includes(text))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      const distinct = (pick: (r: ImportRow) => string | null) =>
        [...new Set(all.map(pick).filter((v): v is string => !!v))].sort();
      const count = (s: Review['status']) => all.filter((r) => r.review.status === s).length;
      const timed = all.map((r) => r.review.seconds).filter((n): n is number => n !== undefined);
      const masked = (r: ImportRow): ImportRow => toRow(r.key, r, cache.blind);
      return {
        rows: rows.map(masked),
        filters: { ...query, status },
        models: cache.blind ? [] : distinct((r) => r.model),
        providers: distinct((r) => r.provider),
        stats: {
          avgSeconds: timed.length
            ? Math.round(timed.reduce((a, b) => a + b, 0) / timed.length)
            : null,
        },
        sources: Object.entries(cache.sources).map(([source, info]) => ({ source, ...info })),
        counts: {
          pending: count('pending'),
          accepted: count('accepted'),
          dismissed: count('dismissed'),
        },
        selected: query.selected ? find(cache, query.selected) : null,
        blind: cache.blind,
        recovered,
      };
    },

    /** Persists after every batch, so stopping a sync keeps what it already fetched. */
    async *sync(baseUrl: string, signal?: AbortSignal): AsyncGenerator<SyncBatch> {
      const source = sourceOf(baseUrl);
      let cache = await load();
      const known = new Map<string, IndexEntry>();
      for (const e of Object.values(cache.threads)) if (e.source === source) known.set(e.id, e);
      let note: string | undefined;
      for await (const batch of syncThreads({ baseUrl, fetch: deps.fetch, known, signal })) {
        cache = upsertEntries(cache, batch.entries);
        cache = { ...cache, threads: sampled(cache.threads) };
        note = batch.note ?? note;
        await deps.cache.save(cache);
        yield batch;
      }
      const scanned = Object.values(cache.threads).filter((e) => e.source === source).length;
      cache = {
        ...cache,
        sources: {
          ...cache.sources,
          [source]: {
            baseUrl: new URL(baseUrl).origin,
            lastSyncAt: new Date(now()).toISOString(),
            scanned,
            ...(note ? { apiVersionNote: note } : {}),
          },
        },
      };
      await deps.cache.save(cache);
    },

    async reader(key: string): Promise<ReaderResult> {
      const cache = await load();
      const entry = find(cache, key);
      if (!entry) return { ok: false, message: 'That thread is not in the index. Sync again.' };
      const info = cache.sources[entry.source];
      if (!info) return { ok: false, message: `Source ${entry.source} is unknown.` };
      try {
        const detail = await fetchThreadDetail(deps.fetch, info.baseUrl, entry.id);
        const messages = toReaderMessages(detail).map((m) => {
          if (!cache.blind) return m;
          const hidden = { ...m };
          delete hidden.model;
          return hidden;
        });
        const redacted = redactValue(messages);
        return {
          ok: true,
          entry,
          messages: redacted.value,
          redactions: redacted.redactions.length,
        };
      } catch (error) {
        return { ok: false, message: (error as Error).message };
      }
    },

    async accept(key: string, seq: number): Promise<AcceptResult> {
      const cache = await load();
      const entry = find(cache, key);
      const info = entry ? cache.sources[entry.source] : undefined;
      if (!entry || !info)
        return { ok: false, message: 'That thread is not in the index. Sync again.' };
      try {
        const detail = await fetchThreadDetail(deps.fetch, info.baseUrl, entry.id);
        const { draft, redactions } = redactThreadDraft(threadToDraft(detail, seq, entry.source));
        const token = newToken();
        tokens.set(token, { draft, redactions, expires: now() + TOKEN_TTL_MS });
        return { ok: true, token, redactions };
      } catch (error) {
        if (error instanceof ThreadDraftError) return { ok: false, message: error.message };
        return { ok: false, message: (error as Error).message };
      }
    },

    /** Single use: a token opens the editor once. */
    consumeDraft(token: string): ConsumedDraft | null {
      const held = tokens.get(token);
      tokens.delete(token);
      if (!held || held.expires < now()) return null;
      return { draft: held.draft, redactions: held.redactions };
    },

    async markAcceptedFromOrigin(originRef: string, evalId: string): Promise<void> {
      const match = /^([^/]+)\/(.+)#\d+$/.exec(originRef);
      if (!match) return;
      const cache = await load();
      const hit = Object.entries(cache.threads).find(
        ([, e]) => e.source === match[1] && e.id === match[2],
      );
      if (hit)
        await setReview(hit[0], { ...hit[1].review, status: 'accepted', acceptedEvalId: evalId });
    },

    async dismiss(key: string, reason: string): Promise<void> {
      const cache = await load();
      const entry = find(cache, key);
      if (!entry) return;
      await setReview(entry.key, {
        ...entry.review,
        status: 'dismissed',
        dismissReason: reason.trim() || undefined,
      });
    },

    async undo(): Promise<boolean> {
      if (!lastChange) return false;
      const { key, previous } = lastChange;
      const cache = await load();
      const entry = cache.threads[key];
      if (!entry) return false;
      lastChange = null;
      await deps.cache.save({
        ...cache,
        threads: { ...cache.threads, [key]: { ...entry, review: previous } },
      });
      return true;
    },

    async label(
      key: string,
      input: { verdict: string; note: string; seconds: number },
    ): Promise<void> {
      const cache = await load();
      const entry = find(cache, key);
      if (!entry) return;
      const verdict = (['good', 'bad', 'unsure'] as const).find((v) => v === input.verdict);
      const seconds =
        Number.isFinite(input.seconds) && input.seconds >= 0
          ? Math.round(input.seconds)
          : undefined;
      await setReview(entry.key, {
        ...entry.review,
        verdict,
        note: input.note.trim() || undefined,
        seconds,
      });
    },

    async blind(on: boolean): Promise<void> {
      const cache = await load();
      await deps.cache.save({ ...cache, blind: on });
    },
  };
}

export type ImportService = ReturnType<typeof createImportService>;

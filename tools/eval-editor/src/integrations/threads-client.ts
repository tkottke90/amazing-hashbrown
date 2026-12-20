import {
  ThreadDetailSchema,
  ThreadSummarySchema,
  type ThreadDetail,
  type ThreadSummary,
} from '../domain/thread-types.js';
import { detectFlags } from '../domain/detectors.js';
import type { IndexEntry } from '../domain/threads.js';

export class SyncError extends Error {}

export interface SyncBatch {
  /** Index entries built for this batch. */
  entries: IndexEntry[];
  /** Threads whose detail could not be fetched; they are not added to the index. */
  failures: { id: string; message: string }[];
  done: number;
  total: number;
  /** Set on the final batch only, when the server's answers are missing fields the tool relies on. */
  note?: string;
}

export interface SyncOptions {
  baseUrl: string;
  /** Injected so tests never touch a network. */
  fetch: typeof fetch;
  /** Index entries already held, keyed by thread id; unchanged ones are skipped. */
  known: ReadonlyMap<string, IndexEntry>;
  batchSize?: number;
  signal?: AbortSignal;
}

const OLD_API_NOTE =
  'This server does not expose model or retry info; retried-reply detection and model filters are unavailable.';

export function normalizeBaseUrl(input: string): string {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new SyncError(`"${input}" is not a valid URL.`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new SyncError(`Only http and https URLs are supported, got "${url.protocol}".`);
  return url.origin;
}

export const sourceOf = (baseUrl: string): string => new URL(baseUrl).host;

async function getJson(fetchFn: typeof fetch, url: string, signal?: AbortSignal): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchFn(url, { signal, headers: { accept: 'application/json' } });
  } catch (error) {
    throw new SyncError(`Could not reach ${url}: ${(error as Error).message}`);
  }
  if (!response.ok) throw new SyncError(`${url} answered ${response.status}.`);
  try {
    return await response.json();
  } catch {
    throw new SyncError(`${url} did not return JSON.`);
  }
}

/** One thread's full detail, for the reader and for accept. Held in memory only, never cached. */
export async function fetchThreadDetail(
  fetchFn: typeof fetch,
  baseUrl: string,
  id: string,
  signal?: AbortSignal,
): Promise<ThreadDetail> {
  const body = await getJson(
    fetchFn,
    `${normalizeBaseUrl(baseUrl)}/api/v1/threads/${encodeURIComponent(id)}`,
    signal,
  );
  const parsed = ThreadDetailSchema.safeParse(body);
  if (!parsed.success) throw new SyncError(`Thread ${id} came back in an unexpected shape.`);
  return parsed.data;
}

/**
 * Pulls thread summaries once, then thread details `batchSize` at a time, yielding after each
 * batch so a page can show progress. A failed detail is reported, never fatal. An unreachable host
 * or an unreadable list throws a SyncError before anything is yielded.
 */
export async function* syncThreads(options: SyncOptions): AsyncGenerator<SyncBatch> {
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const source = sourceOf(baseUrl);
  const batchSize = options.batchSize ?? 20;

  const listUrl = `${baseUrl}/api/v1/threads?type=all`;
  const raw = await getJson(options.fetch, listUrl, options.signal);
  if (!Array.isArray(raw)) throw new SyncError(`${listUrl} did not return a list of threads.`);
  const summaries: ThreadSummary[] = [];
  for (const item of raw) {
    const parsed = ThreadSummarySchema.safeParse(item);
    if (parsed.success) summaries.push(parsed.data);
  }

  const work = summaries.filter((s) => options.known.get(s.id)?.updatedAt !== s.updatedAt);
  let done = 0;
  let sawMessages = false;
  let sawModelInfo = false;

  for (let start = 0; start < work.length; start += batchSize) {
    if (options.signal?.aborted) return;
    const slice = work.slice(start, start + batchSize);
    const results = await Promise.all(
      slice.map(async (s) => {
        try {
          const body = await getJson(
            options.fetch,
            `${baseUrl}/api/v1/threads/${s.id}`,
            options.signal,
          );
          const detail = ThreadDetailSchema.parse(body);
          return { s, detail };
        } catch (error) {
          return { s, error: (error as Error).message };
        }
      }),
    );
    const entries: IndexEntry[] = [];
    const failures: SyncBatch['failures'] = [];
    for (const r of results) {
      if ('error' in r) {
        failures.push({ id: r.s.id, message: r.error ?? 'failed' });
        continue;
      }
      sawMessages = true;
      if (hasModelInfo(r.detail)) sawModelInfo = true;
      entries.push(buildEntry(r.s, r.detail, source));
    }
    done += slice.length;
    const last = start + batchSize >= work.length;
    yield {
      entries,
      failures,
      done,
      total: work.length,
      ...(last && sawMessages && !sawModelInfo ? { note: OLD_API_NOTE } : {}),
    };
  }
}

const hasModelInfo = (detail: ThreadDetail): boolean =>
  detail.messages.some((m) => m.model !== undefined || m.retryOf !== undefined);

function buildEntry(summary: ThreadSummary, detail: ThreadDetail, source: string): IndexEntry {
  const lastModel = [...detail.messages].reverse().find((m) => m.model)?.model;
  return {
    id: summary.id,
    source,
    title: summary.title || detail.title,
    updatedAt: summary.updatedAt,
    fetchedAt: new Date().toISOString(),
    provider: summary.provider ?? null,
    model: summary.model ?? lastModel ?? null,
    review: { status: 'pending' },
    flags: detectFlags(detail),
  };
}

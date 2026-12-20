import { expect } from 'chai';
import {
  normalizeBaseUrl,
  sourceOf,
  syncThreads,
  SyncError,
  type SyncBatch,
} from './threads-client.js';
import type { IndexEntry } from '../domain/threads.js';
import { TestTypes } from '../test-support/tags.js';

// Targets the harness threads API as of commit 3539761: GET /api/v1/threads?type=all returns an
// unpaginated array of summaries; GET /api/v1/threads/:id returns { id, title, messages[] }.

const summary = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  title: `Thread ${id}`,
  updatedAt: '2026-12-01T00:00:00.000Z',
  provider: 'ollama',
  model: 'gpt-oss:20b',
  ...over,
});
const detail = (id: string, withModel = true) => ({
  id,
  title: `Thread ${id}`,
  messages: [
    { id: 'm1', kind: 'user', seq: 1, content: 'hi' },
    {
      id: 'm2',
      kind: 'assistant',
      seq: 2,
      status: 'done',
      content: 'hello',
      ...(withModel ? { model: 'gpt-oss:20b' } : {}),
    },
  ],
});

interface Call {
  url: string;
  signal?: AbortSignal | null;
}

function fakeFetch(routes: Record<string, () => Response>) {
  const calls: Call[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, signal: init?.signal });
    const route = routes[url];
    if (!route) return new Response('not found', { status: 404 });
    return route();
  }) as typeof fetch;
  return { fn, calls };
}
const json =
  (body: unknown, status = 200) =>
  () =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function collect(gen: AsyncGenerator<SyncBatch>): Promise<SyncBatch[]> {
  const batches: SyncBatch[] = [];
  for await (const batch of gen) batches.push(batch);
  return batches;
}

const BASE = 'http://prod.test:3000';

describe('normalizeBaseUrl / sourceOf', () => {
  it(`strips trailing slashes and paths ${TestTypes.UNIT}`, () => {
    expect(normalizeBaseUrl('http://prod.test:3000/')).to.equal('http://prod.test:3000');
  });
  it(`rejects schemes other than http and https ${TestTypes.UNIT}`, () => {
    expect(() => normalizeBaseUrl('file:///etc/passwd')).to.throw(SyncError);
  });
  it(`rejects text that is not a URL ${TestTypes.UNIT}`, () => {
    expect(() => normalizeBaseUrl('not a url')).to.throw(SyncError);
  });
  it(`names the source by host and port ${TestTypes.UNIT}`, () => {
    expect(sourceOf('http://prod.test:3000')).to.equal('prod.test:3000');
  });
});

describe('syncThreads', () => {
  it(`asks for the whole list once with type=all, then each thread by id ${TestTypes.EXTERNAL}`, async () => {
    const { fn, calls } = fakeFetch({
      [`${BASE}/api/v1/threads?type=all`]: json([summary('a'), summary('b')]),
      [`${BASE}/api/v1/threads/a`]: json(detail('a')),
      [`${BASE}/api/v1/threads/b`]: json(detail('b')),
    });
    await collect(syncThreads({ baseUrl: BASE, fetch: fn, known: new Map() }));
    expect(calls.map((c) => c.url)).to.deep.equal([
      `${BASE}/api/v1/threads?type=all`,
      `${BASE}/api/v1/threads/a`,
      `${BASE}/api/v1/threads/b`,
    ]);
  });

  it(`yields one batch per batchSize threads with running counts ${TestTypes.EXTERNAL}`, async () => {
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const routes: Record<string, () => Response> = {
      [`${BASE}/api/v1/threads?type=all`]: json(ids.map((i) => summary(i))),
    };
    for (const id of ids) routes[`${BASE}/api/v1/threads/${id}`] = json(detail(id));
    const { fn } = fakeFetch(routes);
    const batches = await collect(
      syncThreads({ baseUrl: BASE, fetch: fn, known: new Map(), batchSize: 2 }),
    );
    expect(batches.map((b) => [b.entries.length, b.done, b.total])).to.deep.equal([
      [2, 2, 5],
      [2, 4, 5],
      [1, 5, 5],
    ]);
  });

  it(`fetches the threads of one batch concurrently ${TestTypes.EXTERNAL}`, async () => {
    let inFlight = 0;
    let peak = 0;
    const fn = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('type=all'))
        return new Response(JSON.stringify([summary('a'), summary('b'), summary('c')]));
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight -= 1;
      return new Response(JSON.stringify(detail(url.split('/').pop() ?? '')));
    }) as typeof fetch;
    await collect(syncThreads({ baseUrl: BASE, fetch: fn, known: new Map(), batchSize: 3 }));
    expect(peak).to.equal(3);
  });

  it(`skips threads already known with an unchanged updatedAt ${TestTypes.EXTERNAL}`, async () => {
    const known = new Map<string, IndexEntry>([
      [
        'a',
        {
          id: 'a',
          source: 'prod.test:3000',
          title: 't',
          updatedAt: '2026-12-01T00:00:00.000Z',
          fetchedAt: 'f',
          provider: null,
          model: null,
          review: { status: 'pending' },
          flags: [],
        },
      ],
    ]);
    const { fn, calls } = fakeFetch({
      [`${BASE}/api/v1/threads?type=all`]: json([summary('a'), summary('b')]),
      [`${BASE}/api/v1/threads/b`]: json(detail('b')),
    });
    const batches = await collect(syncThreads({ baseUrl: BASE, fetch: fn, known }));
    expect(calls.map((c) => c.url)).to.not.include(`${BASE}/api/v1/threads/a`);
    expect(batches[0]?.total).to.equal(1);
  });

  it(`re-fetches a known thread whose updatedAt changed ${TestTypes.EXTERNAL}`, async () => {
    const known = new Map<string, IndexEntry>([
      [
        'a',
        {
          id: 'a',
          source: 'prod.test:3000',
          title: 't',
          updatedAt: '2026-11-01T00:00:00.000Z',
          fetchedAt: 'f',
          provider: null,
          model: null,
          review: { status: 'pending' },
          flags: [],
        },
      ],
    ]);
    const { fn, calls } = fakeFetch({
      [`${BASE}/api/v1/threads?type=all`]: json([summary('a')]),
      [`${BASE}/api/v1/threads/a`]: json(detail('a')),
    });
    await collect(syncThreads({ baseUrl: BASE, fetch: fn, known }));
    expect(calls.map((c) => c.url)).to.include(`${BASE}/api/v1/threads/a`);
  });

  it(`records a missing thread as a failure and carries on ${TestTypes.EXTERNAL}`, async () => {
    const { fn } = fakeFetch({
      [`${BASE}/api/v1/threads?type=all`]: json([summary('a'), summary('b')]),
      [`${BASE}/api/v1/threads/b`]: json(detail('b')),
    });
    const batches = await collect(syncThreads({ baseUrl: BASE, fetch: fn, known: new Map() }));
    const all = batches.flatMap((b) => b.failures);
    expect(all).to.have.length(1);
    expect(all[0]).to.include({ id: 'a' });
    expect(batches.flatMap((b) => b.entries).map((e) => e.id)).to.deep.equal(['b']);
  });

  it(`builds entries with the source domain and no message text ${TestTypes.EXTERNAL}`, async () => {
    const { fn } = fakeFetch({
      [`${BASE}/api/v1/threads?type=all`]: json([summary('a')]),
      [`${BASE}/api/v1/threads/a`]: json(detail('a')),
    });
    const [batch] = await collect(syncThreads({ baseUrl: BASE, fetch: fn, known: new Map() }));
    const entry = batch?.entries[0];
    expect(entry).to.deep.include({
      id: 'a',
      source: 'prod.test:3000',
      title: 'Thread a',
      provider: 'ollama',
      model: 'gpt-oss:20b',
    });
    expect(JSON.stringify(entry)).to.not.include('hello');
  });

  it(`fails up front when the list request returns a server error ${TestTypes.EXTERNAL}`, async () => {
    const { fn } = fakeFetch({ [`${BASE}/api/v1/threads?type=all`]: json({ error: 'boom' }, 500) });
    let error: unknown;
    try {
      await collect(syncThreads({ baseUrl: BASE, fetch: fn, known: new Map() }));
    } catch (e) {
      error = e;
    }
    expect(error).to.be.instanceOf(SyncError);
    expect((error as Error).message).to.include(BASE);
  });

  it(`fails up front when the list is not JSON ${TestTypes.EXTERNAL}`, async () => {
    const { fn } = fakeFetch({
      [`${BASE}/api/v1/threads?type=all`]: () => new Response('<html>login</html>'),
    });
    let error: unknown;
    try {
      await collect(syncThreads({ baseUrl: BASE, fetch: fn, known: new Map() }));
    } catch (e) {
      error = e;
    }
    expect(error).to.be.instanceOf(SyncError);
  });

  it(`fails up front when the host is unreachable ${TestTypes.EXTERNAL}`, async () => {
    const fn = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    let error: unknown;
    try {
      await collect(syncThreads({ baseUrl: BASE, fetch: fn, known: new Map() }));
    } catch (e) {
      error = e;
    }
    expect(error).to.be.instanceOf(SyncError);
    expect((error as Error).message).to.include(BASE);
  });

  it(`stops between batches when aborted ${TestTypes.EXTERNAL}`, async () => {
    const ids = ['a', 'b', 'c', 'd'];
    const routes: Record<string, () => Response> = {
      [`${BASE}/api/v1/threads?type=all`]: json(ids.map((i) => summary(i))),
    };
    for (const id of ids) routes[`${BASE}/api/v1/threads/${id}`] = json(detail(id));
    const { fn } = fakeFetch(routes);
    const controller = new AbortController();
    const batches: SyncBatch[] = [];
    for await (const batch of syncThreads({
      baseUrl: BASE,
      fetch: fn,
      known: new Map(),
      batchSize: 2,
      signal: controller.signal,
    })) {
      batches.push(batch);
      controller.abort();
    }
    expect(batches).to.have.length(1);
  });

  it(`reports that the server does not expose model or retry info when no message carries them ${TestTypes.EXTERNAL}`, async () => {
    const { fn } = fakeFetch({
      [`${BASE}/api/v1/threads?type=all`]: json([summary('a', { model: null, provider: null })]),
      [`${BASE}/api/v1/threads/a`]: json(detail('a', false)),
    });
    const batches = await collect(syncThreads({ baseUrl: BASE, fetch: fn, known: new Map() }));
    expect(batches[batches.length - 1]?.note).to.match(/does not expose model or retry/);
  });

  it(`gives no note when messages carry model info ${TestTypes.EXTERNAL}`, async () => {
    const { fn } = fakeFetch({
      [`${BASE}/api/v1/threads?type=all`]: json([summary('a')]),
      [`${BASE}/api/v1/threads/a`]: json(detail('a')),
    });
    const batches = await collect(syncThreads({ baseUrl: BASE, fetch: fn, known: new Map() }));
    expect(batches[batches.length - 1]?.note).to.equal(undefined);
  });
});

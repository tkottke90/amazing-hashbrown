import { expect } from 'chai';
import { createImportService, type ImportQuery } from './import.js';
import { createThreadCache } from '../domain/thread-cache.js';
import { createMemoryFs } from '../test-support/memory-fs.js';
import { TestTypes } from '../test-support/tags.js';
import type { SyncBatch } from '../integrations/threads-client.js';

const BASE = 'http://prod.test:3000';
const PATH = '/cache/threads.js';

const summary = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  title: `Thread ${id}`,
  updatedAt: '2026-12-01T00:00:00.000Z',
  provider: 'ollama',
  model: 'gpt-oss:20b',
  ...over,
});
const detail = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  title: `Thread ${id}`,
  messages: [
    { id: 'u1', kind: 'user', seq: 1, content: 'Save a note.' },
    { id: 'a1', kind: 'assistant', seq: 2, status: 'done', model: 'gpt-oss:20b', content: 'ok' },
    {
      id: 'c1',
      kind: 'tool_call',
      seq: 3,
      toolName: 'wiki_create_page',
      inputs: { t: 1 },
      outputs: 'ok',
    },
  ],
  ...over,
});

function setup(summaries = [summary('aaaaaaaa-1'), summary('bbbbbbbb-2', { model: 'glm-5' })]) {
  const fs = createMemoryFs();
  const details: Record<string, unknown> = {};
  for (const s of summaries) details[s.id] = detail(s.id);
  const fetchFn = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith('type=all')) return new Response(JSON.stringify(summaries));
    const id = decodeURIComponent(url.split('/').pop() ?? '');
    return details[id]
      ? new Response(JSON.stringify(details[id]))
      : new Response('no', { status: 404 });
  }) as typeof fetch;
  let tick = 0;
  const service = createImportService({
    cache: createThreadCache(fs, PATH),
    fetch: fetchFn,
    now: () => 1_000_000 + tick,
    newToken: () => `tok-${++tick}`,
  });
  return { fs, service, details, advance: (ms: number) => (tick += ms) };
}

async function runSync(service: ReturnType<typeof setup>['service']): Promise<SyncBatch[]> {
  const out: SyncBatch[] = [];
  for await (const b of service.sync(BASE)) out.push(b);
  return out;
}

const retriedDetail = (id: string) => ({
  id,
  title: `Thread ${id}`,
  messages: [
    { id: 'u1', kind: 'user', seq: 1, content: 'Go' },
    { id: 'a1', kind: 'assistant', seq: 2, status: 'error', superseded: true, model: 'glm-5' },
    {
      id: 'a2',
      kind: 'assistant',
      seq: 3,
      status: 'done',
      retryOf: 'a1',
      model: 'glm-5',
      content: 'ok',
    },
  ],
});

const q = (over: Partial<ImportQuery> = {}): ImportQuery => ({
  status: '',
  model: '',
  provider: '',
  detector: '',
  q: '',
  selected: '',
  ...over,
});

describe('import service: sync and list', () => {
  it(`persists each batch so a stopped sync keeps what it fetched ${TestTypes.ORCHESTRATION}`, async () => {
    const { service } = setup();
    await runSync(service);
    const view = await service.view(q());
    expect(view.rows.map((r) => r.id).sort()).to.deep.equal(['aaaaaaaa-1', 'bbbbbbbb-2']);
  });

  it(`records the source with its base URL and thread count ${TestTypes.ORCHESTRATION}`, async () => {
    const { service } = setup();
    await runSync(service);
    const view = await service.view(q());
    expect(view.sources).to.deep.equal([
      {
        source: 'prod.test:3000',
        baseUrl: BASE,
        scanned: 2,
        lastSyncAt: view.sources[0]?.lastSyncAt,
      },
    ]);
  });

  it(`does not re-fetch unchanged threads on the next sync ${TestTypes.ORCHESTRATION}`, async () => {
    const { service } = setup();
    await runSync(service);
    const second = await runSync(service);
    expect(second).to.deep.equal([]);
  });

  it(`lists pending threads by default, newest first ${TestTypes.UNIT}`, async () => {
    const { service } = setup([
      summary('old-1', { updatedAt: '2026-01-01T00:00:00.000Z' }),
      summary('new-2', { updatedAt: '2026-12-01T00:00:00.000Z' }),
    ]);
    await runSync(service);
    const view = await service.view(q());
    expect(view.rows.map((r) => r.id)).to.deep.equal(['new-2', 'old-1']);
    expect(view.filters.status).to.equal('pending');
  });

  it(`filters by model ${TestTypes.UNIT}`, async () => {
    const { service } = setup();
    await runSync(service);
    const view = await service.view(q({ model: 'glm-5' }));
    expect(view.rows.map((r) => r.id)).to.deep.equal(['bbbbbbbb-2']);
  });

  it(`filters by title text, ignoring case ${TestTypes.UNIT}`, async () => {
    const { service } = setup([
      summary('x-1', { title: 'Wiki notes' }),
      summary('y-2', { title: 'Other' }),
    ]);
    await runSync(service);
    expect((await service.view(q({ q: 'WIKI' }))).rows.map((r) => r.id)).to.deep.equal(['x-1']);
  });

  it(`offers the models present as filter options ${TestTypes.UNIT}`, async () => {
    const { service } = setup();
    await runSync(service);
    expect((await service.view(q())).models).to.deep.equal(['glm-5', 'gpt-oss:20b']);
  });

  it(`flags a corrupt cache that was set aside ${TestTypes.ORCHESTRATION}`, async () => {
    const { fs, service } = setup();
    fs.files.set(PATH, 'garbage');
    expect((await service.view(q())).recovered).to.equal(true);
  });
});

describe('import service: review', () => {
  it(`dismisses with a reason and hides it from pending ${TestTypes.UNIT}`, async () => {
    const { service } = setup();
    await runSync(service);
    await service.dismiss('aaaaaaaa-1', 'duplicate');
    expect((await service.view(q())).rows.map((r) => r.id)).to.deep.equal(['bbbbbbbb-2']);
    const dismissed = await service.view(q({ status: 'dismissed' }));
    expect(dismissed.rows[0]?.review.dismissReason).to.equal('duplicate');
  });

  it(`undo restores the previous review ${TestTypes.UNIT}`, async () => {
    const { service } = setup();
    await runSync(service);
    await service.dismiss('aaaaaaaa-1', 'duplicate');
    expect(await service.undo()).to.equal(true);
    expect((await service.view(q())).rows).to.have.length(2);
  });

  it(`undo with nothing to undo says so ${TestTypes.UNIT}`, async () => {
    const { service } = setup();
    expect(await service.undo()).to.equal(false);
  });

  it(`a re-sync keeps a dismissal ${TestTypes.ORCHESTRATION}`, async () => {
    const { service, details } = setup();
    await runSync(service);
    await service.dismiss('aaaaaaaa-1', 'duplicate');
    void details;
    // Same updatedAt is skipped entirely, so the review is untouched.
    await runSync(service);
    expect((await service.view(q({ status: 'dismissed' }))).rows).to.have.length(1);
  });
});

describe('import service: reader', () => {
  it(`fetches the thread on demand and marks assistant replies selectable ${TestTypes.ORCHESTRATION}`, async () => {
    const { service } = setup();
    await runSync(service);
    const reader = await service.reader('aaaaaaaa-1');
    expect(reader.ok).to.equal(true);
    if (!reader.ok) return;
    expect(reader.messages.map((m) => [m.seq, m.kind, m.selectable])).to.deep.equal([
      [1, 'user', false],
      [2, 'assistant', true],
      [3, 'tool_call', false],
    ]);
  });

  it(`shows redacted text, not raw credentials ${TestTypes.UNIT}`, async () => {
    const { service, details } = setup();
    await runSync(service);
    const secret = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';
    (details['aaaaaaaa-1'] as ReturnType<typeof detail>).messages[0]!.content = `token ${secret}`;
    const reader = await service.reader('aaaaaaaa-1');
    expect(JSON.stringify(reader)).to.not.include(secret);
  });

  it(`reports an unknown thread ${TestTypes.UNIT}`, async () => {
    const { service } = setup();
    expect((await service.reader('nope')).ok).to.equal(false);
  });

  it(`never writes the fetched thread text into the cache file ${TestTypes.ORCHESTRATION}`, async () => {
    const { service, fs } = setup();
    await runSync(service);
    await service.reader('aaaaaaaa-1');
    expect(fs.files.get(PATH)).to.not.include('Save a note.');
  });
});

describe('import service: accept', () => {
  it(`produces a one-time token for a prefilled draft ${TestTypes.ORCHESTRATION}`, async () => {
    const { service } = setup();
    await runSync(service);
    const accepted = await service.accept('aaaaaaaa-1', 2);
    expect(accepted.ok).to.equal(true);
    if (!accepted.ok) return;
    const first = service.consumeDraft(accepted.token);
    expect(first?.draft.originRef).to.equal('prod.test:3000/aaaaaaaa-1#2');
    expect(first?.draft.tool).to.equal('wiki_create_page');
    expect(service.consumeDraft(accepted.token)).to.equal(null);
  });

  it(`expires a token after thirty minutes ${TestTypes.UNIT}`, async () => {
    const { service, advance } = setup();
    await runSync(service);
    const accepted = await service.accept('aaaaaaaa-1', 2);
    if (!accepted.ok) throw new Error('expected ok');
    advance(31 * 60 * 1000);
    expect(service.consumeDraft(accepted.token)).to.equal(null);
  });

  it(`refuses a message that is not an assistant reply ${TestTypes.UNIT}`, async () => {
    const { service } = setup();
    await runSync(service);
    const accepted = await service.accept('aaaaaaaa-1', 1);
    expect(accepted.ok).to.equal(false);
  });

  it(`does not mark the thread accepted until the eval is saved ${TestTypes.UNIT}`, async () => {
    const { service } = setup();
    await runSync(service);
    await service.accept('aaaaaaaa-1', 2);
    expect((await service.view(q())).rows).to.have.length(2);
  });

  it(`marks the thread accepted from the saved eval's origin ${TestTypes.ORCHESTRATION}`, async () => {
    const { service } = setup();
    await runSync(service);
    await service.markAcceptedFromOrigin('prod.test:3000/aaaaaaaa-1#2', 'my-eval');
    const view = await service.view(q({ status: 'accepted' }));
    expect(view.rows[0]?.review).to.deep.include({ status: 'accepted', acceptedEvalId: 'my-eval' });
  });

  it(`ignores an origin that is not an imported thread ${TestTypes.UNIT}`, async () => {
    const { service } = setup();
    await runSync(service);
    await service.markAcceptedFromOrigin('', 'x');
    await service.markAcceptedFromOrigin('other/zzz#1', 'x');
    expect((await service.view(q({ status: 'accepted' }))).rows).to.have.length(0);
  });
});

describe('import service: detectors and sampling', () => {
  it(`stores detector flags from each fetched thread ${TestTypes.ORCHESTRATION}`, async () => {
    const { service, details } = setup();
    details['bbbbbbbb-2'] = retriedDetail('bbbbbbbb-2');
    await runSync(service);
    const row = (await service.view(q({ detector: 'retried-reply' }))).rows[0];
    expect(row?.id).to.equal('bbbbbbbb-2');
    expect(row?.flags).to.include('model-error');
  });

  it(`explains each flag in plain words ${TestTypes.ORCHESTRATION}`, async () => {
    const { service, details } = setup();
    details['bbbbbbbb-2'] = retriedDetail('bbbbbbbb-2');
    await runSync(service);
    const row = (await service.view(q({ detector: 'retried-reply' }))).rows[0];
    expect(row?.why.join(' ')).to.match(/retried/);
  });

  it(`marks a random sample per model after each sync ${TestTypes.ORCHESTRATION}`, async () => {
    const { service } = setup();
    await runSync(service);
    const view = await service.view(q({ detector: 'random-sample' }));
    expect(view.rows).to.have.length(2);
  });

  it(`filters out threads without the chosen flag ${TestTypes.UNIT}`, async () => {
    const { service } = setup();
    await runSync(service);
    expect((await service.view(q({ detector: 'loop-guard' }))).rows).to.have.length(0);
  });
});

describe('import service: labeling, blind mode and stats', () => {
  it(`saves a verdict and note on the thread ${TestTypes.UNIT}`, async () => {
    const { service } = setup();
    await runSync(service);
    await service.label('aaaaaaaa-1', { verdict: 'bad', note: 'Wrong wiki.', seconds: 12 });
    const row = (await service.view(q())).rows.find((r) => r.id === 'aaaaaaaa-1');
    expect(row?.review).to.deep.include({
      verdict: 'bad',
      note: 'Wrong wiki.',
      seconds: 12,
      status: 'pending',
    });
  });

  it(`ignores a verdict that is not good, bad or unsure ${TestTypes.UNIT}`, async () => {
    const { service } = setup();
    await runSync(service);
    await service.label('aaaaaaaa-1', { verdict: 'meh', note: '', seconds: 1 });
    const row = (await service.view(q())).rows.find((r) => r.id === 'aaaaaaaa-1');
    expect(row?.review.verdict).to.equal(undefined);
  });

  it(`undo reverts a label ${TestTypes.UNIT}`, async () => {
    const { service } = setup();
    await runSync(service);
    await service.label('aaaaaaaa-1', { verdict: 'good', note: '', seconds: 3 });
    await service.undo();
    const row = (await service.view(q())).rows.find((r) => r.id === 'aaaaaaaa-1');
    expect(row?.review.verdict).to.equal(undefined);
  });

  it(`averages seconds per label across labeled threads ${TestTypes.UNIT}`, async () => {
    const { service } = setup();
    await runSync(service);
    await service.label('aaaaaaaa-1', { verdict: 'good', note: '', seconds: 10 });
    await service.label('bbbbbbbb-2', { verdict: 'bad', note: '', seconds: 20 });
    expect((await service.view(q())).stats.avgSeconds).to.equal(15);
  });

  it(`reports no average before anything is labeled with a time ${TestTypes.UNIT}`, async () => {
    const { service } = setup();
    await runSync(service);
    expect((await service.view(q())).stats.avgSeconds).to.equal(null);
  });

  it(`blind mode hides model, flags and why from the list and the filters ${TestTypes.UNIT}`, async () => {
    const { service } = setup();
    await runSync(service);
    await service.blind(true);
    const view = await service.view(q());
    expect(view.blind).to.equal(true);
    expect(
      view.rows.every((r) => r.model === null && r.flags.length === 0 && r.why.length === 0),
    ).to.equal(true);
    expect(view.models).to.deep.equal([]);
  });

  it(`blind mode hides the model in the reader ${TestTypes.UNIT}`, async () => {
    const { service } = setup();
    await runSync(service);
    await service.blind(true);
    const reader = await service.reader('aaaaaaaa-1');
    expect(reader.ok && reader.messages.every((m) => m.model === undefined)).to.equal(true);
  });

  it(`remembers blind mode between page loads ${TestTypes.ORCHESTRATION}`, async () => {
    const { service } = setup();
    await service.blind(true);
    expect((await service.view(q())).blind).to.equal(true);
    await service.blind(false);
    expect((await service.view(q())).blind).to.equal(false);
  });
});

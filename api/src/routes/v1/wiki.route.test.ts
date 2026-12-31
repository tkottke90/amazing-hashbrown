import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { describe, it, before, after, beforeEach, afterEach } from 'mocha';
import { expect } from 'chai';
import { createWikiRegistry, type WikiRegistry } from '@tkottke90/llm-wiki';
import { startTestServer } from '@/tests/utilities/http-test-server.js';
import {
  buildMergedGraph,
  deleteWikiDomain,
  deleteWikiPageResponse,
  wikiRouter,
} from './wiki.route.js';
import { openDatabase } from '@tkottke90/llm-common-types/db';
import { WorkspaceStore } from '../../services/workspace-store.js';
import { setActiveSseWriter, clearActiveSseWriter } from '../../agents/active-sse-writer.js';

describe('routes/v1/wiki.route deleteWikiDomain', () => {
  let dir: string;
  let registry: WikiRegistry;
  let store: WorkspaceStore;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'wiki-route-delete-test-'));
    registry = await createWikiRegistry({ wikiRoot: join(dir, 'wikiroot') });
    store = new WorkspaceStore(openDatabase(join(dir, 'test.db')));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('removes an unbound domain so it no longer appears in the domain list [orchestration]', async () => {
    await registry.create({ id: 'old-notes', domain: 'Old Notes' });
    const result = await deleteWikiDomain(registry, store, 'old-notes');
    expect(result).to.deep.equal({ status: 200, body: { deleted: true } });
    expect(registry.list().map((d) => d.id)).to.not.include('old-notes');
  });

  it('returns 404 for an unknown domain [unit]', async () => {
    const result = await deleteWikiDomain(registry, store, 'nope');
    expect(result.status).to.equal(404);
  });

  it('refuses with 409 while a workspace is bound to the domain [orchestration]', async () => {
    // Deleting a bound wiki would leave that workspace locked to a wiki
    // that no longer exists — its notes would have nowhere to go.
    await registry.create({ id: 'image-archive', domain: 'Image Archive' });
    store.createWorkspace({
      name: 'Image Archive',
      location: join(dir, 'ws'),
      wikiId: 'image-archive',
    });
    const result = await deleteWikiDomain(registry, store, 'image-archive');
    expect(result).to.deep.equal({
      status: 409,
      body: { error: 'Wiki "image-archive" is bound to a workspace; unbind it first.' },
    });
    expect(registry.list().map((d) => d.id)).to.include('image-archive');
  });
});

describe('routes/v1/wiki.route deleteWikiPageResponse', () => {
  let dir: string;
  let registry: WikiRegistry;
  let store: WorkspaceStore;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'wiki-route-page-delete-test-'));
    registry = await createWikiRegistry({ wikiRoot: join(dir, 'wikiroot') });
    store = new WorkspaceStore(openDatabase(join(dir, 'test.db')));
    await registry.create({ id: 'lab', domain: 'lab' });
    await (
      await registry.load('lab')
    ).commitPage({ type: 'entity', title: 'Old', body: 'x', tags: [], sources: [] });
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  for (const [wikiId, path, status] of [
    ['lab', 'entities/old.md', 200],
    ['lab', 'index.md', 400],
    ['lab', 'entities/nope.md', 404],
    ['ghost', 'entities/old.md', 404],
  ] as const) {
    it(`answers ${status} for ${wikiId}/${path} [orchestration]`, async () => {
      const result = await deleteWikiPageResponse(registry, store, wikiId, path);
      expect(result.status).to.equal(status);
    });
  }

  it('answers 409 for an archived wiki [orchestration]', async () => {
    await (await registry.load('lab')).archive();
    store.createProject({
      id: 'p1',
      name: 'Done',
      location: join(dir, 'ws'),
      winCondition: 'done',
      wikiId: 'lab',
    });
    store.closeProject('p1', 'close');
    store.completeClose('p1', 'closed');

    const result = await deleteWikiPageResponse(registry, store, 'lab', 'entities/old.md');

    expect(result.status).to.equal(409);
  });
});

describe('routes/v1/wiki.route buildMergedGraph', () => {
  let dir: string;
  let registry: WikiRegistry;

  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'wiki-route-test-'));
    registry = await createWikiRegistry({ wikiRoot: join(dir, 'wikiroot') });
    await registry.create({ id: 'homelab', domain: 'infrastructure' });
    await registry.create({ id: 'other-wiki', domain: 'other' });

    const homelab = await registry.load('homelab');
    await homelab.commitPage({
      type: 'entity',
      title: 'A',
      tags: [],
      sources: [],
      body: 'Local link [[b]] and cross-wiki [[other-wiki:entities/target]]',
    });
    await homelab.commitPage({
      type: 'entity',
      title: 'B',
      tags: [],
      sources: [],
      body: 'no links',
    });

    const other = await registry.load('other-wiki');
    await other.commitPage({
      type: 'entity',
      title: 'Target',
      tags: [],
      sources: [],
      body: 'no links',
    });
  });

  after(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('includes a cross-wiki edge connecting nodes in different domains', async () => {
    const graph = await buildMergedGraph(registry);
    const crossEdge = graph.edges.find(
      (e) => e.source === 'homelab:entities/a' && e.target === 'other-wiki:entities/target',
    );
    expect(crossEdge).to.not.equal(undefined);
    expect(crossEdge?.type).to.equal('references');
  });

  it('still includes intra-wiki edges and excludes metadata-type nodes', async () => {
    const graph = await buildMergedGraph(registry);
    expect(
      graph.edges.some(
        (e) => e.source === 'homelab:entities/a' && e.target === 'homelab:entities/b',
      ),
    ).to.equal(true);
    expect(graph.nodes.some((n) => n.type === 'index' || n.type === 'log')).to.equal(false);
  });

  it('tags every node with its owning domainId', async () => {
    const graph = await buildMergedGraph(registry);
    const targetNode = graph.nodes.find((n) => n.id === 'other-wiki:entities/target');
    expect(targetNode?.domainId).to.equal('other-wiki');
  });

  it('skips a domain that fails to load without failing the whole merge', async () => {
    const brokenRegistry = {
      list: () => [
        {
          id: 'homelab',
          path: 'homelab',
          domain: 'infrastructure',
          tags: [],
          status: 'active' as const,
        },
        { id: 'missing', path: 'missing', domain: 'x', tags: [], status: 'active' as const },
      ],
      load: (id: string) => {
        if (id === 'missing') return Promise.reject(new Error('boom'));
        return registry.load(id);
      },
    } as unknown as WikiRegistry;

    const graph = await buildMergedGraph(brokenRegistry);
    expect(graph.nodes.some((n) => n.domainId === 'homelab')).to.equal(true);
    expect(graph.nodes.some((n) => n.domainId === 'missing')).to.equal(false);
  });
});

// Covers the pooled attachment/wiki-reference cap on a fresh message — see
// docs/superpowers/specs/2026-11-01-wiki-reference-chat-staging-design.md.
describe('routes/v1/wiki.route — wiki reference cap validation', () => {
  let baseUrl: string;
  let close: () => Promise<void>;

  before(async () => {
    ({ baseUrl, close } = await startTestServer(wikiRouter, '/api/v1/wiki'));
  });

  after(async () => {
    await close();
  });

  it('rejects more than 2 wiki references with 400, independent of the shared pool', async () => {
    const res = await fetch(`${baseUrl}/chat/${randomUUID()}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        content: 'hello',
        wikiReferences: [
          { wikiId: 'homelab', path: 'a.md', title: 'A' },
          { wikiId: 'homelab', path: 'b.md', title: 'B' },
          { wikiId: 'homelab', path: 'c.md', title: 'C' },
        ],
      }),
    });
    expect(res.status).to.equal(400);
    expect(await res.json()).to.deep.equal({
      error: 'A message may carry at most 2 wiki references',
    });
  });

  it('rejects when attachments and wiki references individually fit their own sub-limits but exceed the shared pool of 4', async () => {
    const res = await fetch(`${baseUrl}/chat/${randomUUID()}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        content: 'hello',
        attachmentIds: ['a1', 'a2', 'a3'],
        wikiReferences: [
          { wikiId: 'homelab', path: 'a.md', title: 'A' },
          { wikiId: 'homelab', path: 'b.md', title: 'B' },
        ],
      }),
    });
    expect(res.status).to.equal(400);
    expect(await res.json()).to.deep.equal({
      error: 'A message may carry at most 4 attachments/wiki references combined',
    });
  });
});

// Covers the new POST /chat/:threadId/stop route — see
// docs/superpowers/specs/2026-09-21-interactive-chat-cancel-design.md. Thin
// wiring around active-sse-writer.ts's stopTurnResponse(), which already
// has exhaustive unit coverage in active-sse-writer.test.ts; this proves
// the actual registered Express route delegates to it correctly.
describe('routes/v1/wiki.route — POST /chat/:threadId/stop', () => {
  let baseUrl: string;
  let close: () => Promise<void>;
  let threadId: string;

  before(async () => {
    ({ baseUrl, close } = await startTestServer(wikiRouter, '/api/v1/wiki'));
  });

  after(async () => {
    await close();
  });

  afterEach(() => {
    clearActiveSseWriter(threadId);
  });

  it('returns 409 when nothing is active for the thread', async () => {
    threadId = randomUUID();
    const res = await fetch(`${baseUrl}/chat/${threadId}/stop`, { method: 'POST' });
    expect(res.status).to.equal(409);
    expect(await res.json()).to.deep.equal({ error: 'No active turn for this thread' });
  });

  it('returns 409 for a task-owned thread (writer set, no controller)', async () => {
    threadId = randomUUID();
    setActiveSseWriter(threadId, () => {});
    const res = await fetch(`${baseUrl}/chat/${threadId}/stop`, { method: 'POST' });
    expect(res.status).to.equal(409);
  });

  it('returns 202 and aborts the controller for a chat-owned thread', async () => {
    threadId = randomUUID();
    const controller = new AbortController();
    setActiveSseWriter(threadId, () => {}, controller);

    const res = await fetch(`${baseUrl}/chat/${threadId}/stop`, { method: 'POST' });

    expect(res.status).to.equal(202);
    expect(await res.json()).to.deep.equal({ ok: true });
    expect(controller.signal.aborted).to.equal(true);
  });
});

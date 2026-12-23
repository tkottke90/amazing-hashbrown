import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, before, after } from 'mocha';
import { expect } from 'chai';
import matter from 'gray-matter';
import { openDatabase } from '@tkottke90/llm-common-types/db';
import { createWikiRegistry, type WikiRegistry } from '@tkottke90/llm-wiki';
import { makeWikiRebaselineSourceTool } from './wiki-rebaseline-source.tool.js';
import { wikiWriteForbiddenMessage } from './wiki-write-guard.js';
import { wikiArchivedMessage } from '../../services/wiki-archive-guard.js';
import { WorkspaceStore } from '../../services/workspace-store.js';
import { ThreadStore } from '../../services/thread-store.js';

const LOCKED_THREAD = 'locked-thread';

// A workspace-chat thread whose workspace is bound to test-wiki, so the
// tool's write scope is locked to it.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function lockedConfig(): any {
  return { configurable: { thread_id: LOCKED_THREAD } };
}

async function rawSha256(registry: WikiRegistry, wikiId: string, relPath: string) {
  const wiki = await registry.load(wikiId);
  const raw = readFileSync(join(wiki.basePath, relPath), 'utf8');
  return String(matter(raw).data.sha256 ?? '');
}

// Makes a saved source look modified, so a test can tell whether it was rebaselined.
async function plantStaleSha(registry: WikiRegistry, wikiId: string, relPath: string) {
  const wiki = await registry.load(wikiId);
  const file = join(wiki.basePath, relPath);
  const { data, content } = matter(readFileSync(file, 'utf8'));
  writeFileSync(file, matter.stringify(content, { ...data, sha256: 'stale-placeholder' }));
}

describe('agents/tools/wiki-rebaseline-source', () => {
  let dir: string;
  let registry: WikiRegistry;
  let store: WorkspaceStore;
  let threadStore: ThreadStore;

  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'wiki-rebaseline-source-test-'));
    const db = openDatabase(join(dir, 'test.db'));
    store = new WorkspaceStore(db);
    threadStore = new ThreadStore(db);
    const bound = store.createWorkspace({
      name: 'bound',
      location: join(dir, 'bound-ws'),
      wikiId: 'test-wiki',
    });
    threadStore.upsertThreadOnFirstMessage(LOCKED_THREAD, 'bound', 'workspace-chat');
    store.patchWorkspace(bound.id, { threadId: LOCKED_THREAD });
    registry = await createWikiRegistry({ wikiRoot: join(dir, 'wikiroot') });
    await registry.create({ id: 'test-wiki', domain: 'testing', tags: ['test'] });
    await registry.create({ id: 'other-wiki', domain: 'other', tags: [] });
    await registry.create({ id: 'archived-wiki', domain: 'archived', tags: [] });

    const wiki = await registry.load('test-wiki');
    await wiki.saveRawSource({
      path: 'raw/note.md',
      sourceUrl: 'https://example.com/note',
      content: 'raw body',
    });
    await plantStaleSha(registry, 'test-wiki', 'raw/note.md');

    const archivedWiki = await registry.load('archived-wiki');
    await archivedWiki.saveRawSource({
      path: 'raw/note.md',
      sourceUrl: 'https://example.com/note',
      content: 'raw body',
    });
    await plantStaleSha(registry, 'archived-wiki', 'raw/note.md');
    const archivedId = randomUUID();
    store.createProject({
      id: archivedId,
      name: 'Archived Project',
      location: join(dir, 'archived-ws'),
      winCondition: 'done',
      wikiId: 'archived-wiki',
    });
    store.closeProject(archivedId, 'close');
    store.completeClose(archivedId, 'closed');
  });

  after(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('rejects a wiki outside a locked workspace scope before rebaselining', async () => {
    const tool = makeWikiRebaselineSourceTool(registry, store, threadStore);
    const result = await tool.invoke(
      { wikiId: 'other-wiki', rawFilePath: 'raw/note.md' },
      lockedConfig(),
    );
    expect(result).to.equal(wikiWriteForbiddenMessage('other-wiki', 'test-wiki'));
    expect(await rawSha256(registry, 'test-wiki', 'raw/note.md')).to.equal('stale-placeholder');
  });

  it('rebaselines when the wiki is the locked one', async () => {
    const tool = makeWikiRebaselineSourceTool(registry, store, threadStore);
    const result = await tool.invoke(
      { wikiId: 'test-wiki', rawFilePath: 'raw/note.md' },
      lockedConfig(),
    );
    expect(result).to.contain('Rebaselined raw source');
    expect(await rawSha256(registry, 'test-wiki', 'raw/note.md')).to.not.equal('stale-placeholder');
  });

  it('applies no restriction when invoked without a thread (evals/tests)', async () => {
    const wiki = await registry.load('test-wiki');
    await wiki.saveRawSource({
      path: 'raw/other-note.md',
      sourceUrl: 'https://example.com/other',
      content: 'raw body two',
    });

    const tool = makeWikiRebaselineSourceTool(registry, store, threadStore);
    const result = await tool.invoke({ wikiId: 'test-wiki', rawFilePath: 'raw/other-note.md' });
    expect(result).to.contain('Rebaselined raw source');
  });

  it('still reports a missing raw file once the wiki is allowed', async () => {
    const tool = makeWikiRebaselineSourceTool(registry, store, threadStore);
    const result = await tool.invoke(
      { wikiId: 'test-wiki', rawFilePath: 'raw/nope.md' },
      lockedConfig(),
    );
    expect(result).to.equal('Raw file not found: raw/nope.md');
  });

  it('rejects an archived domain before rebaselining', async () => {
    const tool = makeWikiRebaselineSourceTool(registry, store, threadStore);
    const result = await tool.invoke({ wikiId: 'archived-wiki', rawFilePath: 'raw/note.md' });
    expect(result).to.equal(wikiArchivedMessage('archived-wiki'));
    expect(await rawSha256(registry, 'archived-wiki', 'raw/note.md')).to.equal('stale-placeholder');
  });
});

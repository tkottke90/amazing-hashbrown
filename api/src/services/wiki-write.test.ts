import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, before, after, beforeEach, afterEach } from 'mocha';
import { expect } from 'chai';
import { openDatabase } from '@tkottke90/llm-common-types/db';
import { createWikiRegistry, type WikiRegistry } from '@tkottke90/llm-wiki';
import { createWikiPage, deleteWikiPage, previewWikiDelete, updateWikiPage } from './wiki-write.js';
import { WorkspaceStore } from './workspace-store.js';

describe('services/wiki-write', () => {
  let dir: string;
  let registry: WikiRegistry;
  let store: WorkspaceStore;

  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'wiki-write-test-'));
    registry = await createWikiRegistry({ wikiRoot: join(dir, 'wikiroot') });
    await registry.create({ id: 'test-wiki', domain: 'testing', tags: ['test'] });

    store = new WorkspaceStore(openDatabase(join(dir, 'test.db')));
    await registry.create({ id: 'archived-wiki', domain: 'archived', tags: [] });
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

  describe('createWikiPage()', () => {
    it('writes a new page', async () => {
      const result = await createWikiPage(
        {
          wikiId: 'test-wiki',
          title: 'Router',
          content: 'A router at home. See [[dns]] and [[network]].',
          section: 'entity',
          tags: ['router'],
        },
        registry,
        undefined,
        store,
      );
      expect(result.status).to.equal('written');
      if (result.status !== 'written') return;
      expect(result.result.created).to.equal(true);
      expect(result.result.path).to.equal('entities/router.md');
      expect(result.result.title).to.equal('Router');

      const wiki = await registry.load('test-wiki');
      const page = await wiki.readPage('entities/router.md');
      expect(page.content).to.contain('A router at home.');
    });

    it('returns duplicate without writing when a matching page already exists', async () => {
      await createWikiPage(
        {
          wikiId: 'test-wiki',
          title: 'Proxy Service Notes',
          content: 'The proxy service handles traffic routing. See [[dns]] and [[gateway]].',
          section: 'entity',
          tags: ['proxy'],
        },
        registry,
        undefined,
        store,
      );

      // "Proxy Service Details" shares 2 of 3 significant title words with "Proxy
      // Service Notes" (proxy, service), meeting the title-shortlist's ≥60%
      // threshold (ceil(1.8) = 2) without being an exact title match — so this
      // also needs body-content confirmation (no embeddingProvider is configured
      // for this registry, so that's the lexical-overlap path): the second body
      // shares "the, proxy, service, and, traffic, routing" with the first body's
      // significant words (6 of its own 10 — well over the ≥50% coverage floor),
      // a clear duplicate either way.
      const second = await createWikiPage(
        {
          wikiId: 'test-wiki',
          title: 'Proxy Service Details',
          content: 'More details about the proxy service configuration and traffic routing setup.',
          section: 'entity',
          tags: ['proxy'],
        },
        registry,
        undefined,
        store,
      );

      expect(second.status).to.equal('duplicate');
      if (second.status !== 'duplicate') return;
      expect(second.existingPath).to.equal('entities/proxy-service-notes.md');
    });

    it('dry-run does not write and reports title/wikiId/section, not a path', async () => {
      const result = await createWikiPage(
        {
          wikiId: 'test-wiki',
          title: 'DryRun Entity',
          content: 'Some unique content about a widget.',
          section: 'concept',
          tags: ['widget'],
          dryRun: true,
        },
        registry,
        undefined,
        store,
      );
      expect(result).to.deep.equal({
        status: 'dry_run',
        title: 'DryRun Entity',
        wikiId: 'test-wiki',
        section: 'concept',
      });

      const wiki = await registry.load('test-wiki');
      let threw = false;
      try {
        await wiki.readPage('concepts/dryrun-entity.md');
      } catch {
        threw = true;
      }
      expect(threw, 'dry run must not write a file').to.equal(true);
    });

    it('returns unknown_wiki for an unregistered wikiId', async () => {
      const result = await createWikiPage(
        { wikiId: 'does-not-exist', title: 'X', content: 'x', section: 'entity' },
        registry,
        undefined,
        store,
      );
      expect(result).to.deep.equal({ status: 'unknown_wiki', wikiId: 'does-not-exist' });
    });

    it('returns unknown_wiki (not wiki_forbidden) for an unregistered wikiId even when the scope is locked elsewhere', async () => {
      const result = await createWikiPage(
        { wikiId: 'does-not-exist', title: 'X', content: 'x', section: 'entity' },
        registry,
        { kind: 'locked', wikiId: 'test-wiki' },
        store,
      );
      expect(result).to.deep.equal({ status: 'unknown_wiki', wikiId: 'does-not-exist' });
    });

    it('returns wiki_forbidden (locked) when wikiId is not the locked wiki', async () => {
      await registry.create({ id: 'other-wiki', domain: 'other', tags: [] });
      const result = await createWikiPage(
        {
          wikiId: 'other-wiki',
          title: 'Forbidden Page',
          content: 'Should not be written.',
          section: 'entity',
        },
        registry,
        { kind: 'locked', wikiId: 'test-wiki' },
        store,
      );
      expect(result).to.deep.equal({
        status: 'wiki_forbidden',
        wikiId: 'other-wiki',
        reason: 'locked',
        allowedWikiId: 'test-wiki',
      });

      const wiki = await registry.load('other-wiki');
      let threw = false;
      try {
        await wiki.readPage('entities/forbidden-page.md');
      } catch {
        threw = true;
      }
      expect(threw, 'a forbidden write must not create the page').to.equal(true);
    });

    it('writes normally when wikiId is the locked wiki', async () => {
      const result = await createWikiPage(
        {
          wikiId: 'test-wiki',
          title: 'Allowed Page',
          content: 'This is fine. See [[dns]] and [[network]].',
          section: 'entity',
        },
        registry,
        { kind: 'locked', wikiId: 'test-wiki' },
        store,
      );
      expect(result.status).to.equal('written');
    });

    it('returns wiki_forbidden (owned-by-another-workspace) for an excluded wiki in an open scope [unit]', async () => {
      // An unbound workspace must not write into a wiki another workspace
      // owns (#202) — and must not get a "use X instead" hint, since there
      // is no single right answer.
      await registry.create({ id: 'owned-wiki', domain: 'owned', tags: [] });
      const result = await createWikiPage(
        { wikiId: 'owned-wiki', title: 'Leak', content: 'x', section: 'entity' },
        registry,
        { kind: 'open', excludedWikiIds: ['owned-wiki'] },
        store,
      );
      expect(result).to.deep.equal({
        status: 'wiki_forbidden',
        wikiId: 'owned-wiki',
        reason: 'owned-by-another-workspace',
      });
    });

    it('writes to a non-excluded wiki in an open scope [unit]', async () => {
      const result = await createWikiPage(
        {
          wikiId: 'test-wiki',
          title: 'Open Scope Page',
          content: 'Fine. See [[dns]] and [[network]].',
          section: 'entity',
        },
        registry,
        { kind: 'open', excludedWikiIds: ['owned-wiki'] },
        store,
      );
      expect(result.status).to.equal('written');
    });

    it('returns wiki_forbidden (unresolved) for any wiki when the scope is unresolved [unit]', async () => {
      const result = await createWikiPage(
        { wikiId: 'test-wiki', title: 'Nowhere', content: 'x', section: 'entity' },
        registry,
        { kind: 'unresolved' },
        store,
      );
      expect(result).to.deep.equal({
        status: 'wiki_forbidden',
        wikiId: 'test-wiki',
        reason: 'unresolved',
      });
    });

    it('still returns wiki_archived for an archived wiki the scope allows [unit]', async () => {
      // Scope and archive are independent guards: being locked to a closed
      // project's wiki must not reopen it for writes.
      const result = await createWikiPage(
        { wikiId: 'archived-wiki', title: 'Late', content: 'x', section: 'entity' },
        registry,
        { kind: 'locked', wikiId: 'archived-wiki' },
        store,
      );
      expect(result).to.deep.equal({ status: 'wiki_archived', wikiId: 'archived-wiki' });
    });

    it('returns wiki_archived and does not write when the target domain is archived', async () => {
      const result = await createWikiPage(
        {
          wikiId: 'archived-wiki',
          title: 'Too Late',
          content: 'Should not be written.',
          section: 'entity',
        },
        registry,
        undefined,
        store,
      );
      expect(result).to.deep.equal({ status: 'wiki_archived', wikiId: 'archived-wiki' });

      const wiki = await registry.load('archived-wiki');
      let threw = false;
      try {
        await wiki.readPage('entities/too-late.md');
      } catch {
        threw = true;
      }
      expect(threw, 'an archived-domain write must not create the page').to.equal(true);
    });
  });

  describe('updateWikiPage()', () => {
    it('updates an existing page', async () => {
      const created = await createWikiPage(
        {
          wikiId: 'test-wiki',
          title: 'Host',
          content: 'v1. See [[dns]] and [[network]].',
          section: 'entity',
          tags: ['host'],
        },
        registry,
        undefined,
        store,
      );
      expect(created.status).to.equal('written');
      if (created.status !== 'written') return;

      const updated = await updateWikiPage(
        {
          wikiId: 'test-wiki',
          path: created.result.path,
          content: 'v2. See [[dns]] and [[network]].',
        },
        registry,
        undefined,
        store,
      );
      expect(updated.status).to.equal('written');
      if (updated.status !== 'written') return;
      expect(updated.result.created).to.equal(false);
      expect(updated.result.title).to.equal('Host');

      const wiki = await registry.load('test-wiki');
      const page = await wiki.readPage(created.result.path);
      expect(page.content).to.contain('v2.');
    });

    it('carries forward tags and sources when omitted', async () => {
      const created = await createWikiPage(
        {
          wikiId: 'test-wiki',
          title: 'Carry Forward',
          content: 'Original body. See [[dns]] and [[network]].',
          section: 'entity',
          tags: ['alpha', 'beta'],
          sources: ['raw/original.md'],
        },
        registry,
        undefined,
        store,
      );
      expect(created.status).to.equal('written');
      if (created.status !== 'written') return;

      await updateWikiPage(
        {
          wikiId: 'test-wiki',
          path: created.result.path,
          content: 'Updated body. See [[dns]] and [[network]].',
          // tags/sources omitted deliberately
        },
        registry,
        undefined,
        store,
      );

      const wiki = await registry.load('test-wiki');
      const page = await wiki.readPage(created.result.path);
      expect(page.frontmatter.tags).to.have.members(['alpha', 'beta']);
      expect(page.frontmatter.sources).to.include('raw/original.md');
    });

    it('returns not_found for a nonexistent path', async () => {
      const result = await updateWikiPage(
        { wikiId: 'test-wiki', path: 'entities/does-not-exist.md', content: 'x' },
        registry,
        undefined,
        store,
      );
      expect(result).to.deep.equal({ status: 'not_found' });
    });

    it('returns invalid_path for a traversal attempt', async () => {
      const result = await updateWikiPage(
        { wikiId: 'test-wiki', path: '../../../etc/passwd', content: 'x' },
        registry,
        undefined,
        store,
      );
      expect(result).to.deep.equal({ status: 'invalid_path' });
    });

    it('dry-run returns both bodies and does not write', async () => {
      const created = await createWikiPage(
        {
          wikiId: 'test-wiki',
          title: 'Diff Target',
          content: 'line one\nline two',
          section: 'entity',
          tags: ['difftarget'],
        },
        registry,
        undefined,
        store,
      );
      expect(created.status).to.equal('written');
      if (created.status !== 'written') return;

      const dry = await updateWikiPage(
        {
          wikiId: 'test-wiki',
          path: created.result.path,
          content: 'line one\nline TWO changed',
          dryRun: true,
        },
        registry,
        undefined,
        store,
      );
      expect(dry.status).to.equal('dry_run');
      if (dry.status !== 'dry_run') return;
      expect(dry.existingBody).to.contain('line two');
      expect(dry.proposedBody).to.contain('line TWO changed');

      const wiki = await registry.load('test-wiki');
      const page = await wiki.readPage(created.result.path);
      expect(page.content).to.contain('line two'); // unchanged on disk
    });

    it('returns unknown_wiki for an unregistered wikiId', async () => {
      const result = await updateWikiPage(
        { wikiId: 'does-not-exist', path: 'entities/x.md', content: 'x' },
        registry,
        undefined,
        store,
      );
      expect(result).to.deep.equal({ status: 'unknown_wiki', wikiId: 'does-not-exist' });
    });

    it('returns wiki_forbidden (locked) when wikiId is not the locked wiki', async () => {
      const created = await createWikiPage(
        {
          wikiId: 'test-wiki',
          title: 'Thermostat Settings',
          content: 'v1. See [[dns]] and [[network]].',
          section: 'entity',
          tags: ['thermostat'],
        },
        registry,
        undefined,
        store,
      );
      expect(created.status).to.equal('written');
      if (created.status !== 'written') return;

      // Same page path, but requested against a wiki other than the
      // session's allowed one — the mismatch is caught before path/existence
      // is even considered.
      const result = await updateWikiPage(
        { wikiId: 'test-wiki', path: created.result.path, content: 'v2.' },
        registry,
        { kind: 'locked', wikiId: 'some-other-allowed-wiki' },
        store,
      );
      expect(result).to.deep.equal({
        status: 'wiki_forbidden',
        wikiId: 'test-wiki',
        reason: 'locked',
        allowedWikiId: 'some-other-allowed-wiki',
      });

      const wiki = await registry.load('test-wiki');
      const page = await wiki.readPage(created.result.path);
      expect(page.content).to.contain('v1.'); // unchanged
    });

    it('writes normally when wikiId is the locked wiki', async () => {
      const created = await createWikiPage(
        {
          wikiId: 'test-wiki',
          title: 'Recycling Pickup Schedule',
          content: 'v1. See [[dns]] and [[network]].',
          section: 'entity',
          tags: ['recycling'],
        },
        registry,
        undefined,
        store,
      );
      expect(created.status).to.equal('written');
      if (created.status !== 'written') return;

      const result = await updateWikiPage(
        { wikiId: 'test-wiki', path: created.result.path, content: 'v2.' },
        registry,
        { kind: 'locked', wikiId: 'test-wiki' },
        store,
      );
      expect(result.status).to.equal('written');
    });

    it('returns wiki_forbidden (owned-by-another-workspace) for an excluded wiki [unit]', async () => {
      const result = await updateWikiPage(
        { wikiId: 'test-wiki', path: 'entities/anything.md', content: 'v2.' },
        registry,
        { kind: 'open', excludedWikiIds: ['test-wiki'] },
        store,
      );
      expect(result).to.deep.equal({
        status: 'wiki_forbidden',
        wikiId: 'test-wiki',
        reason: 'owned-by-another-workspace',
      });
    });

    it('returns wiki_archived and does not write when the target domain is archived', async () => {
      const result = await updateWikiPage(
        { wikiId: 'archived-wiki', path: 'entities/anything.md', content: 'v2.' },
        registry,
        undefined,
        store,
      );
      expect(result).to.deep.equal({ status: 'wiki_archived', wikiId: 'archived-wiki' });
    });
  });

  describe('episodes, Git Anchors and supersession', () => {
    let repoDir: string;
    let gitWorkspaceId: string;
    let plainWorkspaceId: string;
    let headCommit: string;

    const git = (...args: string[]) =>
      execFileSync('git', args, { cwd: repoDir, encoding: 'utf8' }).trim();

    before(() => {
      repoDir = join(dir, 'anchored-repo');
      mkdirSync(join(repoDir, 'src'), { recursive: true });
      writeFileSync(join(repoDir, 'src', 'auth.ts'), 'export {};\n');
      git('init', '-q');
      git('add', '.');
      git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'init');
      headCommit = git('rev-parse', 'HEAD');
      gitWorkspaceId = store.createWorkspace({
        name: 'Anchored',
        location: repoDir,
        git: true,
      }).id;
      plainWorkspaceId = store.createWorkspace({
        name: 'Plain',
        location: join(dir, 'plain-ws'),
        git: false,
      }).id;
    });

    const create = (title: string, extra: Partial<Parameters<typeof createWikiPage>[0]> = {}) =>
      createWikiPage(
        {
          wikiId: 'test-wiki',
          title,
          content: `${title} body.`,
          section: 'entity',
          ...extra,
        },
        registry,
        undefined,
        store,
      );

    it('stamps the Git Anchor with only git-recognized paths [orchestration]', async () => {
      const result = await create('Anchored Fact', {
        workspaceId: gitWorkspaceId,
        gitPaths: ['src/auth.ts', 'src/invented.ts'],
      });
      expect(result.status).to.equal('written');
      if (result.status !== 'written') return;
      const page = await (await registry.load('test-wiki')).readPage(result.result.path);
      expect(page.frontmatter.git).to.deep.equal({
        repo: { location: repoDir },
        commit: headCommit,
        paths: ['src/auth.ts'],
      });
    });

    it('stamps no anchor for a workspace that is not git-backed [orchestration]', async () => {
      const result = await create('Unanchored Fact', {
        workspaceId: plainWorkspaceId,
        gitPaths: ['src/auth.ts'],
      });
      if (result.status !== 'written') throw new Error('expected written');
      const page = await (await registry.load('test-wiki')).readPage(result.result.path);
      expect(page.frontmatter.git).to.equal(undefined);
    });

    it('writes an episode under a date-prefixed filename using as_of [orchestration]', async () => {
      const result = await create('Tried Cache Fix', { section: 'episode', asOf: '2026-11-20' });
      if (result.status !== 'written') throw new Error('expected written');
      expect(result.result.path).to.equal('episodes/2026-11-20-tried-cache-fix.md');
      const page = await (await registry.load('test-wiki')).readPage(result.result.path);
      expect(page.frontmatter.as_of).to.equal('2026-11-20');
    });

    it('does not treat two similar episodes as duplicates [orchestration]', async () => {
      const first = await create('Retry Strategy Attempt', {
        section: 'episode',
        asOf: '2026-11-21',
        content: 'Tried exponential backoff on the retry strategy for the sync job.',
      });
      const second = await create('Retry Strategy Attempt Again', {
        section: 'episode',
        asOf: '2026-11-22',
        content: 'Tried exponential backoff on the retry strategy for the sync job.',
      });
      expect(first.status).to.equal('written');
      expect(second.status).to.equal('written');
    });

    it('records supersedes for pages that exist, with or without .md [orchestration]', async () => {
      const older = await create('Old Episode', { section: 'episode', asOf: '2026-11-01' });
      if (older.status !== 'written') throw new Error('expected written');
      const newer = await create('New Episode', {
        section: 'episode',
        asOf: '2026-11-25',
        supersedes: [older.result.path.replace(/\.md$/, '')],
      });
      if (newer.status !== 'written') throw new Error('expected written');
      const page = await (await registry.load('test-wiki')).readPage(newer.result.path);
      expect(page.frontmatter.supersedes).to.deep.equal([older.result.path]);
    });

    it('rejects supersedes naming a missing page, an outside path, or a non-content dir [unit]', async () => {
      const result = await create('Bad Supersedes', {
        section: 'episode',
        supersedes: ['episodes/nope.md', '../outside.md', 'index.md'],
      });
      expect(result).to.deep.equal({
        status: 'invalid_supersedes',
        paths: ['episodes/nope.md', '../outside.md', 'index.md'],
      });
    });

    it('rewrite re-stamps the anchor to the current HEAD [orchestration]', async () => {
      const created = await create('Rewritten Fact', {
        workspaceId: gitWorkspaceId,
        gitPaths: ['src/auth.ts'],
      });
      if (created.status !== 'written') throw new Error('expected written');
      writeFileSync(join(repoDir, 'src', 'other.ts'), 'export {};\n');
      git('add', '.');
      git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'more');
      const newHead = git('rev-parse', 'HEAD');

      const updated = await updateWikiPage(
        {
          wikiId: 'test-wiki',
          path: created.result.path,
          content: 'Rewritten body.',
          mode: 'replace',
          workspaceId: gitWorkspaceId,
          gitPaths: ['src/other.ts'],
        },
        registry,
        undefined,
        store,
      );
      expect(updated.status).to.equal('written');
      const page = await (await registry.load('test-wiki')).readPage(created.result.path);
      expect(page.frontmatter.git).to.deep.equal({
        repo: { location: repoDir },
        commit: newHead,
        paths: ['src/other.ts'],
      });
    });

    it('append keeps the original anchor, since the old claims were not rechecked [orchestration]', async () => {
      const created = await create('Appended Fact', {
        workspaceId: gitWorkspaceId,
        gitPaths: ['src/auth.ts'],
      });
      if (created.status !== 'written') throw new Error('expected written');
      const before = (await (await registry.load('test-wiki')).readPage(created.result.path))
        .frontmatter.git;

      await updateWikiPage(
        {
          wikiId: 'test-wiki',
          path: created.result.path,
          content: '## More\nAdded later.',
          mode: 'append',
          workspaceId: gitWorkspaceId,
          gitPaths: ['src/other.ts'],
        },
        registry,
        undefined,
        store,
      );
      const after = (await (await registry.load('test-wiki')).readPage(created.result.path))
        .frontmatter.git;
      expect(after).to.deep.equal(before);
    });

    it('keeps as_of, anchor and supersedes of an episode through an update [orchestration]', async () => {
      const older = await create('Superseded Ep', { section: 'episode', asOf: '2026-10-01' });
      if (older.status !== 'written') throw new Error('expected written');
      const created = await create('Immutable Ep', {
        section: 'episode',
        asOf: '2026-11-10',
        workspaceId: gitWorkspaceId,
        gitPaths: ['src/auth.ts'],
        supersedes: [older.result.path],
      });
      if (created.status !== 'written') throw new Error('expected written');
      const wiki = await registry.load('test-wiki');
      const before = (await wiki.readPage(created.result.path)).frontmatter;

      await updateWikiPage(
        {
          wikiId: 'test-wiki',
          path: created.result.path,
          content: 'Corrected wording.',
          mode: 'replace',
          workspaceId: gitWorkspaceId,
        },
        registry,
        undefined,
        store,
      );
      const after = (await wiki.readPage(created.result.path)).frontmatter;
      expect(after.as_of).to.equal('2026-11-10');
      expect(after.git).to.deep.equal(before.git);
      expect(after.supersedes).to.deep.equal([older.result.path]);
    });
  });
});

describe('services/wiki-write delete', () => {
  let dir: string;
  let registry: WikiRegistry;
  let store: WorkspaceStore;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'wiki-delete-service-test-'));
    registry = await createWikiRegistry({ wikiRoot: join(dir, 'wikiroot') });
    await registry.create({ id: 'lab', domain: 'lab', tags: [] });
    await registry.create({ id: 'other', domain: 'other', tags: [] });
    store = new WorkspaceStore(openDatabase(join(dir, 'test.db')));
    const write = (wikiId: string, title: string, content: string) =>
      createWikiPage(
        { wikiId, title, content, section: 'entity', force: true },
        registry,
        undefined,
        store,
      );
    await write('lab', 'Old NAS', 'Retired.');
    await write('other', 'Notes', 'See [[lab:entities/old-nas]].');
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const target = { wikiId: 'lab', path: 'entities/old-nas.md' };

  it('deletes and reports, without editing, links from other wikis [orchestration]', async () => {
    const outcome = await deleteWikiPage(target, registry, undefined, store);

    expect(outcome.status).to.equal('deleted');
    if (outcome.status !== 'deleted') return;
    expect(outcome.result.externalLinks).to.deep.equal([
      { wikiId: 'other', path: 'entities/notes.md' },
    ]);
    const notes = await (await registry.load('other')).readPage('entities/notes.md');
    expect(notes.content).to.include('[[lab:entities/old-nas]]');
  });

  for (const [name, params, status] of [
    ['a missing page', { wikiId: 'lab', path: 'entities/nope.md' }, 'not_found'],
    ['a metadata file', { wikiId: 'lab', path: 'index.md' }, 'invalid_path'],
    ['a path escape', { wikiId: 'lab', path: '../other/entities/notes.md' }, 'invalid_path'],
    ['an unknown wiki', { wikiId: 'ghost', path: 'entities/x.md' }, 'unknown_wiki'],
  ] as const) {
    it(`returns ${status} for ${name} [unit]`, async () => {
      const outcome = await deleteWikiPage(params, registry, undefined, store);
      expect(outcome.status).to.equal(status);
    });
  }

  it('refuses a wiki outside the write scope [unit]', async () => {
    const outcome = await deleteWikiPage(
      target,
      registry,
      { kind: 'locked', wikiId: 'other' },
      store,
    );
    expect(outcome.status).to.equal('wiki_forbidden');
  });

  it('previews without deleting [orchestration]', async () => {
    const outcome = await previewWikiDelete(target, registry, undefined, store);

    expect(outcome.status).to.equal('ok');
    const lab = await registry.load('lab');
    expect((await lab.listPages()).map((p) => p.filename)).to.include(target.path);
  });
});

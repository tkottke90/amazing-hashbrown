import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, beforeEach, afterEach } from 'mocha';
import { expect } from 'chai';
import { openDatabase } from '@tkottke90/llm-common-types/db';
import { createWikiRegistry, type LlmWiki, type PageType } from '@tkottke90/llm-wiki';
import {
  addPageHandler,
  applyHandler,
  bulkDecideHandler,
  decideHandler,
  discardHandler,
  draftHandler,
  getOpenRunHandler,
  itemDetailHandler,
  listPagesHandler,
  moveTargetsHandler,
  recoverRuns,
  startRunHandler,
  type CurationDeps,
} from './curation.handlers.js';
import { CurationStore, type CurationItem } from '../../services/curation-store.js';
import { ThreadStore } from '../../services/thread-store.js';

describe('routes/v1/curation.handlers', () => {
  let dir: string;
  let deps: CurationDeps;
  let homelab: LlmWiki;
  let other: LlmWiki;
  let archived: Set<string>;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'curation-test-'));
    const db = openDatabase(join(dir, 'test.db'));
    const registry = await createWikiRegistry({ wikiRoot: join(dir, 'wikis') });
    homelab = await registry.create({ id: 'homelab', domain: 'infrastructure', tags: ['dns'] });
    other = await registry.create({ id: 'other', domain: 'other', tags: ['dns'] });
    archived = new Set();
    deps = {
      store: new CurationStore(db),
      threads: new ThreadStore(db),
      registry,
      isArchived: (id) => archived.has(id),
      broadcast: () => {},
    };
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  async function page(wiki: LlmWiki, title: string, body = 'text', type: PageType = 'entity') {
    await wiki.commitPage({ type, title, tags: [], sources: [], body });
  }

  const read = (wiki: LlmWiki, rel: string) => readFileSync(join(wiki.basePath, rel), 'utf8');

  async function start(): Promise<CurationItem[]> {
    const result = startRunHandler(deps, {});
    if (!result.ok) throw new Error(result.error);
    await result.data.collected;
    const open = getOpenRunHandler(deps);
    return open.ok ? open.data.items : [];
  }

  const item = (items: CurationItem[], path: string, wikiId = 'homelab') => {
    const found = items.find((i) => i.path === path && i.wikiId === wikiId);
    if (!found) throw new Error(`no item for ${wikiId}:${path}`);
    return found;
  };

  const accept = (target: CurationItem, ...actions: unknown[]) => {
    const result = decideHandler(deps, target.id, { decision: { kind: 'accept', actions } });
    if (!result.ok) throw new Error(result.error);
  };

  async function apply() {
    const result = await applyHandler(deps);
    if (!result.ok) throw new Error(`${result.error} ${result.conflicts?.join(' ') ?? ''}`);
    return result.data;
  }

  const ref = (path: string, wikiId = 'homelab') => ({ wikiId, path });

  it('starts a run with its own curation thread and ends up ready [orchestration]', async () => {
    await page(homelab, 'Router');
    const items = await start();
    const run = deps.store.getOpenRun()!;
    expect(run.status).to.equal('ready');
    expect(deps.threads.getThreadMeta(run.threadId)?.type).to.equal('curation');
    expect(item(items, 'entities/router.md').findings.map((f) => f.check)).to.include('orphans');
  });

  it('refuses a second run while one is open [unit]', async () => {
    await start();
    expect(startRunHandler(deps, {})).to.include({ ok: false, status: 409 });
  });

  it('allows a new run once the last one is discarded [unit]', async () => {
    await start();
    discardHandler(deps);
    expect(startRunHandler(deps, {}).ok).to.equal(true);
  });

  it('skips archived wikis [orchestration]', async () => {
    await page(other, 'Lonely');
    archived.add('other');
    expect((await start()).filter((i) => i.wikiId === 'other')).to.have.length(0);
  });

  it('adds nothing to a run discarded while collecting [orchestration]', async () => {
    await page(homelab, 'Router');
    const result = startRunHandler(deps, {});
    discardHandler(deps);
    if (result.ok) await result.data.collected;
    expect(result.ok && deps.store.listItems(result.data.run.id)).to.have.length(0);
  });

  it('writes nothing until apply [orchestration]', async () => {
    await page(homelab, 'Gone', '');
    const items = await start();
    accept(item(items, 'entities/gone.md'), { type: 'delete' });
    expect(await homelab.pageHash('entities/gone.md')).to.not.equal(null);
  });

  it('accept all selects only items that have a recommendation [orchestration]', async () => {
    await page(homelab, 'Gone', '');
    await page(homelab, 'Router');
    const items = await start();
    bulkDecideHandler(deps, { itemIds: items.map((i) => i.id), decision: 'accept' });
    const after = deps.store.listItems(deps.store.getOpenRun()!.id);
    expect(item(after, 'entities/gone.md').decision?.kind).to.equal('accept');
    expect(item(after, 'entities/router.md').decision).to.equal(null);
  });

  it('rejects an action that does not fit the item [unit]', async () => {
    await page(homelab, 'Router');
    const router = item(await start(), 'entities/router.md');
    const result = decideHandler(deps, router.id, {
      decision: { kind: 'accept', actions: [{ type: 'accept_source' }] },
    });
    expect(result).to.include({ ok: false, status: 400 });
  });

  it('rejects a page path outside the wiki [unit]', async () => {
    await page(homelab, 'Router');
    const router = item(await start(), 'entities/router.md');
    const result = decideHandler(deps, router.id, {
      decision: {
        kind: 'accept',
        actions: [{ type: 'add_link', from: ref('../x.md'), to: ref('entities/router.md') }],
      },
    });
    expect(result).to.include({ ok: false, status: 400 });
  });

  it('blocks apply on a conflict and writes nothing [orchestration]', async () => {
    await page(homelab, 'Gone', '');
    await page(homelab, 'Router');
    const items = await start();
    accept(item(items, 'entities/gone.md'), { type: 'delete' });
    accept(item(items, 'entities/router.md'), {
      type: 'add_link',
      from: ref('entities/router.md'),
      to: ref('entities/gone.md'),
    });
    const result = await applyHandler(deps);
    expect(result).to.include({ ok: false, status: 409 });
    expect(await homelab.pageHash('entities/gone.md')).to.not.equal(null);
    expect(deps.store.getOpenRun()?.status).to.equal('ready');
  });

  it('deletes a page, repoints links in every wiki and keeps a backup [orchestration]', async () => {
    await page(homelab, 'Old', '');
    await page(homelab, 'New');
    await page(homelab, 'Ref', 'see [[entities/old]]');
    await page(other, 'Remote', 'see [[homelab:entities/old]]');
    const items = await start();
    const old = item(items, 'entities/old.md');
    accept(old, { type: 'delete', replacement: ref('entities/new.md') });
    const { run } = await apply();

    expect(await homelab.pageHash('entities/old.md')).to.equal(null);
    expect(read(homelab, 'entities/ref.md')).to.contain('[[entities/new]]');
    expect(read(other, 'entities/remote.md')).to.contain('[[homelab:entities/new]]');
    expect(run?.status).to.equal('applied');
    const backup = `.trash/curation-${old.runId}/entities/remote.md`;
    expect(read(other, backup)).to.contain('[[homelab:entities/old]]');
  });

  it('skips a page that changed after it was analysed [orchestration]', async () => {
    await page(homelab, 'Gone', '');
    const gone = item(await start(), 'entities/gone.md');
    accept(gone, { type: 'delete' });
    await homelab.updatePage('entities/gone.md', { body: 'revived' });
    await apply();
    expect(deps.store.getItem(gone.id)?.result?.status).to.equal('skipped');
    expect(await homelab.pageHash('entities/gone.md')).to.not.equal(null);
  });

  it('carries on after one change fails [orchestration]', async () => {
    await page(homelab, 'Router');
    await page(homelab, 'Gone', '');
    const items = await start();
    const router = item(items, 'entities/router.md');
    accept(router, { type: 'retarget_link', link: 'no-such-link', to: null });
    accept(item(items, 'entities/gone.md'), { type: 'delete' });
    await apply();
    expect(deps.store.getItem(router.id)?.result?.status).to.equal('failed');
    expect(await homelab.pageHash('entities/gone.md')).to.equal(null);
    expect(deps.store.getRun(router.runId)?.status).to.equal('applied');
  });

  it('adds a link to an orphan from another wiki [orchestration]', async () => {
    await page(homelab, 'Router');
    await page(other, 'Remote');
    const router = item(await start(), 'entities/router.md');
    accept(router, {
      type: 'add_link',
      from: ref('entities/remote.md', 'other'),
      to: ref('entities/router.md'),
    });
    await apply();
    expect(read(other, 'entities/remote.md')).to.contain('[[homelab:entities/router]]');
  });

  it('moves a page when its type changes, before adding it to the index [orchestration]', async () => {
    // The unknown tag is what puts this linked, indexed page into the run.
    await homelab.commitPage({
      type: 'entity',
      title: 'Dns',
      tags: ['bogus'],
      sources: [],
      body: 'text',
    });
    await page(homelab, 'Ref', 'see [[entities/dns]]');
    const dns = item(await start(), 'entities/dns.md');
    accept(dns, { type: 'set_metadata', metadata: { type: 'concept' } }, { type: 'add_to_index' });
    await apply();
    expect(deps.store.getItem(dns.id)?.result?.status).to.equal('applied');
    expect(read(homelab, 'entities/ref.md')).to.contain('[[concepts/dns]]');
    expect(read(homelab, 'index.md')).to.contain('[[concepts/dns|Dns]]');
  });

  it('merges a duplicate pair into one page [orchestration]', async () => {
    await page(homelab, 'Proxy', 'first half');
    await page(homelab, 'Proxy', 'second half', 'concept');
    const items = await start();
    accept(item(items, 'concepts/proxy.md'), { type: 'replace_content', body: 'both halves' });
    accept(item(items, 'entities/proxy.md'), {
      type: 'delete',
      replacement: ref('concepts/proxy.md'),
    });
    await apply();
    expect(read(homelab, 'concepts/proxy.md')).to.contain('both halves');
    expect(await homelab.pageHash('entities/proxy.md')).to.equal(null);
  });

  it('keeps the run and its decisions when the backup fails [orchestration]', async () => {
    await page(homelab, 'Gone', '');
    const gone = item(await start(), 'entities/gone.md');
    accept(gone, { type: 'delete' });
    // A file where the backup folder belongs makes the backup throw.
    writeFileSync(join(homelab.basePath, '.trash'), '');
    expect(await applyHandler(deps)).to.include({ ok: false, status: 409 });
    expect(deps.store.getOpenRun()?.status).to.equal('ready');
    expect(deps.store.getItem(gone.id)?.decision?.kind).to.equal('accept');
  });

  it('returns the page and the taxonomy for an item [orchestration]', async () => {
    await page(homelab, 'Router', 'the box');
    const router = item(await start(), 'entities/router.md');
    const result = await itemDetailHandler(deps, router.id);
    expect(result.ok && result.data.content.trim()).to.equal('the box');
    expect(result.ok && result.data.taxonomy).to.deep.equal(['dns']);
  });

  it('lists pages from every wiki that is not archived [orchestration]', async () => {
    await page(homelab, 'Router');
    await page(other, 'Remote');
    archived.add('other');
    const result = await listPagesHandler(deps);
    expect(result.ok && result.data.map((p) => p.path)).to.deep.equal(['entities/router.md']);
  });

  it('accepts a drifted source [orchestration]', async () => {
    await homelab.saveRawSource({ path: 'raw/a.md', sourceUrl: 'https://x.test', content: 'one' });
    writeFileSync(join(homelab.basePath, 'raw/a.md'), `${read(homelab, 'raw/a.md')}edited\n`);
    const items = await start();
    bulkDecideHandler(deps, { itemIds: items.map((i) => i.id), decision: 'accept' });
    await apply();
    const report = await deps.registry.lint('homelab');
    expect(report.checks.filter((c) => c.check === 'source_drift')).to.have.length(0);
  });

  it('registers a wiki folder once, however many lints report it [orchestration]', async () => {
    mkdirSync(join(dir, 'wikis', 'stray'));
    writeFileSync(join(dir, 'wikis', 'stray', 'SCHEMA.md'), '# Wiki Schema\n');
    const items = await start();
    const stray = items.filter((i) => i.targetKind === 'wiki');
    expect(stray).to.have.length(1);
    expect(stray[0]?.findings).to.have.length(1);
    bulkDecideHandler(deps, { itemIds: [stray[0]!.id], decision: 'accept' });
    await apply();
    expect(deps.registry.list().map((w) => w.id)).to.include('stray');
  });

  it('closes a run that a restart interrupted while applying [orchestration]', async () => {
    await start();
    const run = deps.store.getOpenRun()!;
    deps.store.setStatus(run.id, ['ready'], 'applying');
    await recoverRuns(deps);
    expect(deps.store.getRun(run.id)?.status).to.equal('failed');
  });

  it('finishes collecting a run that a restart interrupted [orchestration]', async () => {
    await page(homelab, 'Router');
    const run = deps.store.createRun({ threadId: 't' })!;
    await recoverRuns(deps);
    expect(deps.store.getRun(run.id)?.status).to.equal('ready');
    expect(deps.store.listItems(run.id)).to.not.have.length(0);
  });

  describe('with a model', () => {
    const answers = (...actions: unknown[]) => ({ reason: 'because', actions });
    let prompts: string[];

    const useModel = (reply: (prompt: string) => unknown) => {
      deps.createInvoker = () => async (prompt) => {
        prompts.push(prompt);
        return reply(prompt);
      };
    };

    beforeEach(() => {
      prompts = [];
    });

    // Orphans are asked about on their own, so the answer depends on the prompt.
    const isOrphanCall = (prompt: string) => prompt.startsWith('You are finding the pages');
    const links = (...suggestions: unknown[]) => ({ reason: 'nothing fits', suggestions });
    const link = (path: string, role = 'related', best = true) => ({
      page: path,
      role,
      why: `why ${path}`,
      best,
    });
    const forUps = (reply: unknown) => (prompt: string) =>
      isOrphanCall(prompt)
        ? prompt.includes('## Page homelab:entities/ups.md')
          ? reply
          : links()
        : answers();

    it('suggests links for an orphan and recommends the best ones [orchestration]', async () => {
      await page(homelab, 'Rack', 'The rack is powered by the UPS.');
      await page(homelab, 'Power', 'Power gear.', 'summary');
      await page(homelab, 'Ups', 'UPS unit for the rack.');
      useModel(
        forUps(
          links(link('homelab:entities/rack.md'), link('homelab:concepts/power.md', 'hub', false)),
        ),
      );
      const ups = item(await start(), 'entities/ups.md');
      expect(ups.suggestions).to.deep.equal([
        {
          from: ref('entities/rack.md'),
          role: 'related',
          reason: 'why homelab:entities/rack.md',
          best: true,
        },
        {
          from: ref('concepts/power.md'),
          role: 'hub',
          reason: 'why homelab:concepts/power.md',
          best: false,
        },
      ]);
      expect(ups.recommendation).to.deep.equal([
        { type: 'add_link', from: ref('entities/rack.md'), to: ref('entities/ups.md') },
      ]);
    });

    it('asks once about an orphan with nothing else wrong [unit]', async () => {
      await page(homelab, 'Rack', 'The rack is powered by the UPS.');
      await page(homelab, 'Ups', 'UPS unit for the rack.');
      useModel(forUps(links()));
      const ups = item(await start(), 'entities/ups.md');
      const about = prompts.filter((p) => p.includes('## Page homelab:entities/ups.md'));
      expect(about).to.have.length(1);
      expect(ups.suggestions).to.equal(null);
      expect(ups.note).to.equal('nothing fits');
    });

    it('rejects a page the model was not shown [unit]', async () => {
      await page(homelab, 'Ups', 'UPS unit.');
      await page(homelab, 'Rack', 'Holds the UPS.');
      useModel(forUps(links(link('homelab:entities/invented.md'))));
      const ups = item(await start(), 'entities/ups.md');
      expect(ups.recommendation).to.equal(null);
      expect(ups.suggestions).to.equal(null);
    });

    it('rejects a delete that would keep the page being deleted [unit]', async () => {
      await page(homelab, 'Proxy', 'first half');
      await page(homelab, 'Proxy', 'second half', 'concept');
      useModel((prompt) => {
        const self = prompt.includes('## Page homelab:concepts/proxy.md')
          ? 'homelab:concepts/proxy.md'
          : 'homelab:entities/proxy.md';
        return answers({ type: 'delete_this_page', keep: self });
      });
      const items = await start();
      expect(items.some((i) => i.recommendation?.some((a) => a.type === 'delete'))).to.equal(false);
      expect(prompts[0]).to.contain('duplicate of homelab:entities/proxy.md');
    });

    it('never turns an empty tag list into removing every tag [unit]', async () => {
      await page(homelab, 'Switch', 'a switch');
      await homelab.updatePage('entities/switch.md', { metadata: { tags: ['networking'] } });
      useModel(() => answers({ type: 'set_tags', tags: [], body: '{"tags":["dns"]}' }));
      const found = item(await start(), 'entities/switch.md');
      expect(found.findings.map((f) => f.check)).to.include('tag_audit');
      expect(found.recommendation).to.equal(null);
    });

    it('accepts a page id that lacks its extension [unit]', async () => {
      await page(homelab, 'Proxy', 'first half');
      await page(homelab, 'Proxy', 'second half', 'concept');
      useModel((prompt) => {
        const other = prompt.includes('## Page homelab:concepts/proxy.md')
          ? 'homelab:entities/proxy'
          : 'homelab:concepts/proxy';
        return answers({ type: 'delete_this_page', keep: other });
      });
      const items = await start();
      expect(items.some((i) => i.recommendation?.some((a) => a.type === 'delete'))).to.equal(true);
    });

    it('splits a page on apply and keeps every part [orchestration]', async () => {
      await page(homelab, 'Nas');
      await homelab.updatePage('entities/nas.md', {
        body: 'intro\ndisks',
        metadata: { contested: true },
      });
      const target = item(await start(), 'entities/nas.md');
      accept(target, {
        type: 'split',
        parts: [
          { start: 1, end: 1, title: 'Nas', type: 'entity', tags: [] },
          { start: 2, end: 2, title: 'Disks', type: 'concept', tags: [] },
        ],
      });
      await apply();
      expect(read(homelab, 'concepts/disks.md')).to.contain('disks');
      expect(read(homelab, 'entities/nas.md')).to.match(/\[\[(concepts\/)?disks/);
    });

    describe('splits, instructions and added pages', () => {
      const long = `intro\n## Disks\n${'x'.repeat(8100)}`;
      const splitAnswer = () => ({
        reason: 'two subjects',
        pages: [{ first_line: 2, title: 'Disks', type: 'concept', tags: ['bogus', 'dns'] }],
      });

      async function added(body = 'see [[gone]]') {
        await page(homelab, 'Nas');
        await start();
        await page(homelab, 'Later', body);
        const result = await addPageHandler(deps, { wikiId: 'homelab', path: 'entities/later.md' });
        if (!result.ok) throw new Error(result.error);
        return result.data;
      }

      it('proposes a split that covers every line [orchestration]', async () => {
        await page(homelab, 'Nas', long);
        useModel(splitAnswer);
        const found = item(await start(), 'entities/nas.md');
        const split = found.recommendation!.find((a) => a.type === 'split');
        expect(split).to.deep.include({
          parts: [
            { start: 1, end: 1, title: 'Nas', type: 'entity', tags: [] },
            { start: 2, end: 3, title: 'Disks', type: 'concept', tags: ['dns'] },
          ],
        });
      });

      describe('instructions on a decision', () => {
        const instructed = (texts = ['tidy it'], actions: unknown[] = []) => ({
          decision: { kind: 'accept', actions, instructions: { texts } },
        });

        async function target() {
          useModel(() => answers());
          return added();
        }

        it('saves an instruction with no other action [unit]', async () => {
          const { id } = await target();
          expect(decideHandler(deps, id, instructed()).ok).to.equal(true);
          expect(deps.store.getItem(id)!.decision).to.deep.include({ actions: [] });
        });

        it('refuses a decision with neither an action nor an instruction [unit]', async () => {
          const { id } = await target();
          const result = decideHandler(deps, id, { decision: { kind: 'accept', actions: [] } });
          expect(result).to.include({ ok: false, status: 400 });
        });

        it('refuses an instruction on something that is not a page [unit]', async () => {
          const { id, runId } = await target();
          deps.store.addItem(runId, {
            wikiId: 'loose',
            targetKind: 'wiki',
            path: '',
            contentHash: '',
            findings: [],
            recommendation: null,
          });
          const wiki = deps.store.listItems(runId).find((i) => i.targetKind === 'wiki')!;
          expect(wiki.id).to.not.equal(id);
          expect(decideHandler(deps, wiki.id, instructed())).to.include({ status: 400 });
        });

        for (const decision of ['accept', 'keep', 'clear'] as const) {
          it(`leaves an instruction alone on bulk ${decision} [unit]`, async () => {
            const { id } = await target();
            decideHandler(deps, id, instructed());
            deps.store.setAnalysis(id, [{ type: 'add_to_index' }], '');
            bulkDecideHandler(deps, { itemIds: [id], decision });
            expect(deps.store.getItem(id)!.decision).to.deep.equal(instructed().decision);
          });
        }

        it('applies nothing while an instruction is waiting [orchestration]', async () => {
          const { id } = await target();
          decideHandler(deps, id, instructed(['tidy it'], [{ type: 'delete' }]));
          const result = await applyHandler(deps);
          expect(result).to.include({ ok: false, status: 409 });
          expect(read(homelab, 'entities/later.md')).to.contain('see');
        });
      });

      describe('deferred findings', () => {
        const deferred = { kind: 'accept', actions: [], deferred: ['index:not listed'] };

        async function setAside() {
          useModel(() => answers());
          const { id } = await added();
          expect(decideHandler(deps, id, { decision: deferred }).ok).to.equal(true);
          return id;
        }

        it('records a decision made only of deferrals [unit]', async () => {
          const id = await setAside();
          expect(deps.store.getItem(id)!.decision).to.deep.equal(deferred);
          const empty = { decision: { kind: 'accept', actions: [], deferred: [] } };
          expect(decideHandler(deps, id, empty)).to.include({ ok: false, status: 400 });
        });

        it('writes nothing for a page that only has deferrals [orchestration]', async () => {
          const id = await setAside();
          const before = read(homelab, 'entities/later.md');
          expect((await applyHandler(deps)).ok).to.equal(true);
          expect(read(homelab, 'entities/later.md')).to.equal(before);
          expect(deps.store.getItem(id)!.result).to.equal(null);
        });

        it('is not overwritten by a bulk choice [unit]', async () => {
          const id = await setAside();
          bulkDecideHandler(deps, { itemIds: [id], decision: 'keep' });
          expect(deps.store.getItem(id)!.decision).to.deep.equal(deferred);
        });

        it('survives drafting an instruction [orchestration]', async () => {
          const id = await setAside();
          decideHandler(deps, id, {
            decision: { ...deferred, instructions: { texts: ['tidy it'] } },
          });
          useModel(() => answers({ type: 'rewrite', body: 'tidied' }));
          const result = draftHandler(deps);
          if (result.ok) await result.data.drafted;
          expect(deps.store.getItem(id)!.decision).to.have.deep.property('deferred', [
            'index:not listed',
          ]);
        });
      });

      describe('drafting instructions', () => {
        async function instructed(texts = ['tidy it'], actions: unknown[] = []) {
          useModel(() => answers());
          const { id } = await added();
          const decision = { kind: 'accept', actions, instructions: { texts } };
          expect(decideHandler(deps, id, { decision }).ok).to.equal(true);
          prompts = [];
          return id;
        }

        async function draft() {
          const result = draftHandler(deps);
          if (!result.ok) throw new Error(result.error);
          await result.data.drafted;
        }

        const instructions = (id: string) => {
          const decision = deps.store.getItem(id)!.decision;
          return decision?.kind === 'accept' ? decision.instructions! : null;
        };

        it('saves a proposal and writes nothing [orchestration]', async () => {
          const id = await instructed();
          useModel(() => answers({ type: 'rewrite', body: 'tidied' }));
          await draft();
          expect(instructions(id)!.draft).to.deep.equal({
            actions: [{ type: 'replace_content', body: 'tidied' }],
            note: 'because',
          });
          expect(read(homelab, 'entities/later.md')).to.not.contain('tidied');
        });

        it('asks for the lines when an instruction needs a split [orchestration]', async () => {
          useModel(() => answers());
          const { id } = await added('intro\ndisks');
          decideHandler(deps, id, {
            decision: { kind: 'accept', actions: [], instructions: { texts: ['cut it'] } },
          });
          useModel((prompt) =>
            prompt.startsWith('You are dividing') ? splitAnswer() : answers({ type: 'split' }),
          );
          await draft();
          expect(instructions(id)!.draft!.actions.map((a) => a.type)).to.deep.equal(['split']);
        });

        it('puts several instructions to the model at once, numbered [orchestration]', async () => {
          await instructed(['tidy it', 'date it']);
          useModel(() => answers());
          await draft();
          expect(prompts).to.have.length(1);
          expect(prompts[0]).to.contain('1. tidy it\n2. date it');
        });

        it('drafts from the text the user edited by hand [orchestration]', async () => {
          await instructed(['tidy it'], [{ type: 'replace_content', body: 'my own words' }]);
          useModel(() => answers());
          await draft();
          expect(prompts[0]).to.contain('my own words');
        });

        it('drops a result for instructions that changed meanwhile [orchestration]', async () => {
          const id = await instructed();
          useModel(() => {
            decideHandler(deps, id, {
              decision: { kind: 'accept', actions: [], instructions: { texts: ['other'] } },
            });
            return answers({ type: 'rewrite', body: 'tidied' });
          });
          await draft();
          expect(instructions(id)).to.deep.equal({ texts: ['other'] });
        });

        it('says why when the model fails or proposes nothing [unit]', async () => {
          const id = await instructed();
          useModel(() => {
            throw new Error('connection refused');
          });
          await draft();
          expect(instructions(id)!.error).to.equal('connection refused');
          useModel(() => answers());
          await draft();
          expect(instructions(id)!.error).to.contain('proposed nothing');
        });

        it('stops asking after three failures in a row [unit]', async () => {
          await instructed();
          const runId = deps.store.getOpenRun()!.id;
          for (const title of ['Alpha', 'Bravo', 'Charlie', 'Delta']) {
            await page(homelab, title);
            const path = `entities/${title.toLowerCase()}.md`;
            const result = await addPageHandler(deps, { wikiId: 'homelab', path });
            if (!result.ok) throw new Error(result.error);
            decideHandler(deps, result.data.id, {
              decision: { kind: 'accept', actions: [], instructions: { texts: ['x'] } },
            });
          }
          useModel(() => {
            throw new Error('down');
          });
          await draft();
          expect(prompts).to.have.length(3);
          const errors = deps.store
            .listItems(runId)
            .flatMap((i) => instructions(i.id)?.error ?? []);
          expect(errors).to.have.length(5);
        });

        it('refuses a second start while one is going [unit]', async () => {
          await instructed();
          useModel(() => answers());
          const first = draftHandler(deps);
          expect(first.ok && first.data.view.drafting).to.equal(true);
          expect(draftHandler(deps)).to.include({ ok: false, status: 409 });
          if (first.ok) await first.data.drafted;
          const after = getOpenRunHandler(deps);
          expect(after.ok && after.data.drafting).to.equal(false);
        });

        it('has nothing to start without a pending instruction [unit]', async () => {
          useModel(() => answers());
          await added();
          expect(draftHandler(deps)).to.include({ ok: false, status: 409 });
        });

        it('cancels the call in flight on discard [orchestration]', async () => {
          await instructed();
          let aborted = false;
          let asked: () => void;
          const called = new Promise<void>((resolve) => (asked = resolve));
          deps.createInvoker = () => (_prompt, _schema, signal) =>
            new Promise((_resolve, reject) => {
              signal.addEventListener('abort', () => {
                aborted = true;
                reject(new Error('aborted'));
              });
              asked();
            });
          const result = draftHandler(deps);
          await called;
          discardHandler(deps);
          if (result.ok) await result.data.drafted;
          expect(aborted).to.equal(true);
        });
      });

      it('refuses a page already in the run [unit]', async () => {
        useModel(() => answers());
        const target = await added();
        const again = await addPageHandler(deps, { wikiId: 'homelab', path: target.path });
        expect(again).to.include({ ok: false, status: 409 });
      });

      it('refuses a page outside the wiki [unit]', async () => {
        useModel(() => answers());
        await page(homelab, 'Nas');
        await start();
        const result = await addPageHandler(deps, { wikiId: 'homelab', path: '../x.md' });
        expect(result).to.include({ ok: false, status: 400 });
      });
    });

    it('rejects a rewrite that carries no text [unit]', async () => {
      await page(homelab, 'Proxy', 'first half');
      await page(homelab, 'Proxy', 'second half', 'concept');
      useModel(() => answers({ type: 'rewrite', body: '' }, { type: 'clear_flags' }));
      const items = await start();
      expect(items.every((i) => i.recommendation === null)).to.equal(true);
    });

    it('answers a duplicate pair with one call [orchestration]', async () => {
      await page(homelab, 'Proxy', 'first half');
      await page(homelab, 'Proxy', 'second half', 'concept');
      useModel(() => answers({ type: 'rewrite', body: 'both halves' }));
      const items = await start();
      expect(prompts.filter((p) => !isOrphanCall(p))).to.have.length(1);
      expect(item(items, 'entities/proxy.md').recommendation).to.deep.equal([
        { type: 'delete', replacement: ref('concepts/proxy.md') },
      ]);
    });

    it('does not offer to delete both halves of a pair [orchestration]', async () => {
      await page(homelab, 'Proxy', 'first half');
      await page(homelab, 'Proxy', 'second half', 'concept');
      useModel((prompt) => {
        const other = prompt.includes('## Page homelab:concepts/proxy.md')
          ? 'homelab:entities/proxy.md'
          : 'homelab:concepts/proxy.md';
        return answers({ type: 'delete_this_page', keep: other });
      });
      const items = await start();
      const deletes = items.filter((i) => i.recommendation?.some((a) => a.type === 'delete'));
      expect(deletes).to.have.length(1);
    });

    it('stops asking a model that keeps failing [unit]', async () => {
      for (const title of ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo']) {
        await page(homelab, title);
      }
      useModel(() => {
        throw new Error('connection refused');
      });
      const items = await start();
      expect(prompts).to.have.length(3);
      expect(items.every((i) => i.analysedAt)).to.equal(true);
      expect(deps.store.getOpenRun()).to.include({ status: 'ready' });
      expect(deps.store.getOpenRun()?.error).to.contain('connection refused');
    });

    it('does not ask again about an analysed item after a restart [orchestration]', async () => {
      await page(homelab, 'Ups');
      await page(homelab, 'Rack', 'holds the Ups');
      useModel(() => answers());
      await start();
      const asked = prompts.length;
      expect(asked).to.be.greaterThan(0);
      const run = deps.store.getOpenRun()!;
      deps.store.setStatus(run.id, ['ready'], 'collecting');
      await recoverRuns(deps);
      expect(prompts).to.have.length(asked);
    });

    it('cancels the call in flight when the run is discarded [orchestration]', async () => {
      await page(homelab, 'Ups');
      await page(homelab, 'Rack', 'holds the Ups');
      let aborted = false;
      let asked: () => void;
      const called = new Promise<void>((resolve) => (asked = resolve));
      deps.createInvoker = () => (_prompt, _schema, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            aborted = true;
            reject(new Error('aborted'));
          });
          asked();
        });
      const started = startRunHandler(deps, {});
      await called;
      discardHandler(deps);
      if (started.ok) await started.data.collected;
      expect(aborted).to.equal(true);
    });
  });

  describe('moving a page', () => {
    const move = (to: string, dropTags: string[] = []) => ({ type: 'move', to, dropTags });
    const decide = (target: CurationItem, decision: unknown) =>
      decideHandler(deps, target.id, { decision });

    async function nas() {
      await homelab.editTaxonomy({ op: 'add', tag: 'keep-me' });
      await homelab.editTaxonomy({ op: 'add', tag: 'junk' });
      await page(homelab, 'Rack');
      await homelab.commitPage({
        type: 'entity',
        title: 'Nas',
        tags: ['dns', 'keep-me', 'junk'],
        sources: [],
        body: 'on the [[entities/rack]]',
      });
      await page(homelab, 'Ref', 'see [[entities/nas]]');
      await page(other, 'Remote', 'see [[homelab:entities/nas]]');
    }

    // Nothing is wrong with the page, so the user adds it to the run.
    async function startWithNas() {
      const items = await start();
      const added = await addPageHandler(deps, { wikiId: 'homelab', path: 'entities/nas.md' });
      if (!added.ok) throw new Error(added.error);
      return { items, target: added.data };
    }

    it('lists where a page can go and what it would bring [orchestration]', async () => {
      await nas();
      const { target } = await startWithNas();
      const result = await moveTargetsHandler(deps, target.id);
      expect(result).to.deep.equal({
        ok: true,
        data: {
          targets: [{ wikiId: 'other', unknownTags: ['keep-me', 'junk'], problem: null }],
        },
      });
      archived.add('other');
      const none = await moveTargetsHandler(deps, target.id);
      expect(none.ok && none.data.targets).to.deep.equal([]);
    });

    it('moves the page, its kept tags and every link to it [orchestration]', async () => {
      await nas();
      const { target } = await startWithNas();
      accept(target, move('other', ['junk']));
      const { run } = await apply();

      expect(run?.status).to.equal('applied');
      expect(deps.store.getItem(target.id)?.result).to.deep.equal({ status: 'applied' });
      expect(await homelab.pageHash('entities/nas.md')).to.equal(null);
      expect(read(other, 'entities/nas.md')).to.contain('[[homelab:entities/rack]]');
      expect(read(other, 'entities/nas.md')).to.not.contain('junk');
      expect((await deps.registry.load('other')).tags())
        .to.include('keep-me')
        .and.not.include('junk');
      expect(read(homelab, 'entities/ref.md')).to.contain('[[other:entities/nas]]');
      expect(read(other, 'entities/remote.md')).to.contain('[[entities/nas]]');
      expect(read(other, 'index.md')).to.contain('[[entities/nas|Nas]]');
      expect(read(homelab, 'index.md')).to.not.contain('[[entities/nas|');
    });

    it('writes nothing when the destination already has the page [orchestration]', async () => {
      await nas();
      await page(other, 'Nas', 'theirs');
      const { target } = await startWithNas();
      accept(target, move('other'));
      await apply();

      expect(deps.store.getItem(target.id)?.result?.status).to.equal('failed');
      expect(read(other, 'entities/nas.md')).to.contain('theirs');
      expect(await homelab.pageHash('entities/nas.md')).to.not.equal(null);
      expect((await deps.registry.load('other')).tags()).to.not.include('keep-me');
    });

    it('refuses a move with nowhere to go, or with anything beside it [unit]', async () => {
      await nas();
      const { target } = await startWithNas();
      const alone = (action: unknown) => ({ kind: 'accept', actions: [action] });
      for (const decision of [
        alone(move('homelab')),
        alone(move('nowhere')),
        { kind: 'accept', actions: [move('other'), { type: 'add_to_index' }] },
        { kind: 'accept', actions: [move('other')], deferred: ['index:x'] },
        { kind: 'accept', actions: [move('other')], instructions: { texts: ['x'] } },
      ]) {
        expect(decide(target, decision), JSON.stringify(decision)).to.include({ status: 400 });
      }
      archived.add('other');
      expect(decide(target, alone(move('other')))).to.include({ status: 400 });
    });

    it('blocks apply when another decision links to the moving page [orchestration]', async () => {
      await nas();
      const { items, target } = await startWithNas();
      accept(target, move('other'));
      accept(item(items, 'entities/ref.md'), {
        type: 'add_link',
        from: ref('entities/nas.md'),
        to: ref('entities/ref.md'),
      });
      const result = await applyHandler(deps);
      expect(result).to.include({ ok: false, status: 409 });
    });
  });
});

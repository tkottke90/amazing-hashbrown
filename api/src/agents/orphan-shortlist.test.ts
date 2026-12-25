import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, beforeEach, afterEach } from 'mocha';
import { expect } from 'chai';
import { createWikiRegistry, type LlmWiki, type WikiRegistry } from '@tkottke90/llm-wiki';
import { MAX_SHORTLIST, orphanShortlist } from './orphan-shortlist.js';

describe('agents/orphan-shortlist', () => {
  let dir: string;
  let registry: WikiRegistry;
  let homelab: LlmWiki;
  let other: LlmWiki;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'shortlist-test-'));
    registry = await createWikiRegistry({ wikiRoot: join(dir, 'wikis') });
    homelab = await registry.create({ id: 'homelab', domain: 'infrastructure', tags: ['power'] });
    other = await registry.create({ id: 'other', domain: 'other', tags: ['power'] });
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const add = (wiki: LlmWiki, title: string, body: string, tags: string[] = []) =>
    wiki.commitPage({ type: 'entity', title, tags, sources: [], body });

  const list = async (archived: string[] = []) =>
    (
      await orphanShortlist(registry, (id) => archived.includes(id), {
        wikiId: 'homelab',
        path: 'entities/battery.md',
      })
    ).map((c) => `${c.ref.wikiId}:${c.ref.path}`);

  it('finds linked, naming, tagged and other-wiki pages, never itself [unit]', async () => {
    await add(homelab, 'Battery', 'Charged from [[entities/solar]].', ['power']);
    await add(homelab, 'Solar', 'panels');
    await add(homelab, 'Shed', 'The battery lives here.');
    await add(homelab, 'Meter', 'kWh', ['power']);
    await add(other, 'Garage', 'A battery charger.');

    const found = await list();

    expect(found).to.include.members([
      'homelab:entities/solar.md',
      'homelab:entities/shed.md',
      'homelab:entities/meter.md',
      'other:entities/garage.md',
    ]);
    expect(found).to.not.include('homelab:entities/battery.md');
    expect(found).to.have.length(new Set(found).size);
    expect(await list(['other'])).to.not.include('other:entities/garage.md');
  });

  it('stops at the cap without one source taking it all [unit]', async () => {
    await add(homelab, 'Battery', 'battery', ['power']);
    for (let i = 0; i < MAX_SHORTLIST + 4; i++) await add(homelab, `Cell${i}`, 'battery pack');
    await add(homelab, 'Meter', 'kWh', ['power']);

    const found = await list();

    expect(found).to.have.length(MAX_SHORTLIST);
    expect(found).to.include('homelab:entities/meter.md');
  });
});

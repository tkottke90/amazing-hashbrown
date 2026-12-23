import { expect } from 'chai';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LlmWiki } from '../src/index.js';

async function newWiki(): Promise<LlmWiki> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'curation-edits-'));
  return LlmWiki.create({
    path: path.join(dir, 'homelab'),
    name: 'homelab',
    domain: 'infrastructure',
    tags: ['dns', 'host'],
  });
}

async function add(wiki: LlmWiki, title: string, body = 'text', tags: string[] = []) {
  await wiki.commitPage({ type: 'entity', title, tags, sources: [], body });
}

const read = (wiki: LlmWiki, rel: string) => fs.readFile(path.join(wiki.basePath, rel), 'utf8');

async function rejects(run: () => Promise<unknown>): Promise<boolean> {
  return run().then(
    () => false,
    () => true,
  );
}

describe('LlmWiki curation edits', () => {
  it('refuses to read a path outside the wiki [unit]', async () => {
    const wiki = await newWiki();
    expect(await rejects(() => wiki.readPage('../other/index.md'))).to.equal(true);
  });

  it('refuses to edit anything that is not a content page [unit]', async () => {
    const wiki = await newWiki();
    expect(await rejects(() => wiki.updatePage('index.md', { body: 'x' }))).to.equal(true);
  });

  it('keeps unknown frontmatter keys and removes a null one [unit]', async () => {
    const wiki = await newWiki();
    await add(wiki, 'Router');
    await wiki.updatePage('entities/router.md', { metadata: { owner: 'me', contested: true } });
    await wiki.updatePage('entities/router.md', { metadata: { contested: null }, body: 'new' });
    const { frontmatter, content } = await wiki.readPage('entities/router.md');
    expect(frontmatter).to.include({ owner: 'me' });
    expect(frontmatter).to.not.have.property('contested');
    expect(content.trim()).to.equal('new');
  });

  it('shows a new title in the index [unit]', async () => {
    const wiki = await newWiki();
    await add(wiki, 'Router');
    await wiki.updatePage('entities/router.md', { metadata: { title: 'Gateway' } });
    expect(await read(wiki, 'index.md')).to.contain('[[entities/router|Gateway]]');
  });

  it('retargets links and keeps their aliases [unit]', async () => {
    const wiki = await newWiki();
    await add(wiki, 'Old');
    await add(wiki, 'New');
    await add(wiki, 'Ref', 'see [[entities/old|the box]]');
    const pages = (await wiki.listPages()).map((p) => p.filename);
    await wiki.rewriteLinks(
      { wikiId: 'homelab', path: 'entities/old.md', pages },
      { wikiId: 'homelab', path: 'entities/new.md' },
    );
    expect(await read(wiki, 'entities/ref.md')).to.contain('[[entities/new|the box]]');
  });

  it('turns links into plain text when there is no replacement [unit]', async () => {
    const wiki = await newWiki();
    await add(wiki, 'Ref', 'see [[other:entities/old|the box]]');
    await wiki.rewriteLinks(
      { wikiId: 'other', path: 'entities/old.md', pages: ['entities/old.md'] },
      null,
    );
    expect(await read(wiki, 'entities/ref.md')).to.contain('see the box');
  });

  it('fails when the link to retarget is not there [unit]', async () => {
    const wiki = await newWiki();
    await add(wiki, 'Ref', 'no links');
    expect(await rejects(() => wiki.retargetLink('entities/ref.md', 'gone', null))).to.equal(true);
  });

  it('moves a page and its index entry [unit]', async () => {
    const wiki = await newWiki();
    await add(wiki, 'Dns');
    await wiki.movePage('entities/dns.md', 'concepts/dns.md');
    const index = await read(wiki, 'index.md');
    expect(index).to.contain('[[concepts/dns|Dns]]');
    expect(index).to.not.contain('[[entities/dns|');
  });

  it('will not move a page over another [unit]', async () => {
    const wiki = await newWiki();
    await add(wiki, 'A');
    await add(wiki, 'B');
    expect(await rejects(() => wiki.movePage('entities/a.md', 'entities/b.md'))).to.equal(true);
  });

  it('adds a tag to the taxonomy [unit]', async () => {
    const wiki = await newWiki();
    await wiki.editTaxonomy({ op: 'add', tag: 'vlan' });
    await add(wiki, 'Net', 'x', ['vlan']);
    const report = await wiki.lint();
    expect(report.checks.filter((c) => c.check === 'tag_audit')).to.have.length(0);
  });

  it('retags pages when a tag is renamed or removed [unit]', async () => {
    const wiki = await newWiki();
    await add(wiki, 'Net', 'x', ['dns', 'host']);
    await wiki.editTaxonomy({ op: 'rename', from: 'dns', to: 'resolver' });
    await wiki.editTaxonomy({ op: 'remove', tag: 'host' });
    expect((await wiki.readPage('entities/net.md')).frontmatter.tags).to.deep.equal(['resolver']);
    const schema = await read(wiki, 'SCHEMA.md');
    expect(schema).to.contain('- resolver');
    expect(schema).to.not.contain('- host');
  });

  it('backs up the wiki without backing up earlier backups [unit]', async () => {
    const wiki = await newWiki();
    await add(wiki, 'Router');
    await wiki.backup('one');
    const rel = await wiki.backup('two');
    expect(await read(wiki, `${rel}/entities/router.md`)).to.contain('Router');
    expect(await rejects(() => read(wiki, `${rel}/.trash`))).to.equal(true);
  });
});

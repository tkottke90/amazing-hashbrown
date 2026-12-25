import { expect } from 'chai';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LlmWiki } from '../src/index.js';

async function wikis() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'move-page-'));
  const make = (name: string) =>
    LlmWiki.create({ path: path.join(dir, name), name, domain: name, tags: ['host'] });
  return { from: await make('work'), to: await make('homelab') };
}

const read = (wiki: LlmWiki, rel: string) => fs.readFile(path.join(wiki.basePath, rel), 'utf8');
const write = async (wiki: LlmWiki, rel: string, content: string) => {
  await fs.mkdir(path.dirname(path.join(wiki.basePath, rel)), { recursive: true });
  await fs.writeFile(path.join(wiki.basePath, rel), content);
};
const add = (wiki: LlmWiki, title: string, body: string, sources: string[] = []) =>
  wiki.commitPage({ type: 'entity', title, tags: ['host', 'junk'], sources, body });

const NAS = 'entities/nas.md';

describe('LlmWiki moving a page', () => {
  it('keeps its links pointing where they did [unit]', async () => {
    const { from } = await wikis();
    await add(from, 'Rack', 'text');
    await add(
      from,
      'Nas',
      '[[rack|The rack]] [[nas]] [[homelab:entities/pi]] [[other:entities/x]] [[missing]]',
    );
    await from.updatePage(NAS, { metadata: { supersedes: ['entities/rack'] } });

    const page = await from.exportPage(NAS, 'homelab');

    expect(page.content).to.contain(
      '[[work:entities/rack|The rack]] [[entities/nas]] [[entities/pi]] [[other:entities/x]] [[missing]]',
    );
    expect(page.content).to.contain('work:entities/rack');
  });

  it('leaves out the dropped tags [unit]', async () => {
    const { from } = await wikis();
    await add(from, 'Nas', 'text');
    const page = await from.exportPage(NAS, 'homelab', ['Junk']);
    expect(page.tags).to.deep.equal(['host']);
    expect(page.content).to.not.contain('junk');
  });

  it('writes the page, its index entry and its sources [unit]', async () => {
    const { from, to } = await wikis();
    await write(from, 'raw/articles/a.md', 'source');
    await add(from, 'Nas', 'text', ['raw/articles/a.md', '../outside.md']);

    const page = await from.exportPage(NAS, 'homelab');
    await to.importPage(page);

    expect(page.sources.map((s) => s.path)).to.deep.equal(['raw/articles/a.md']);
    expect(await read(to, 'raw/articles/a.md')).to.equal('source');
    expect(await read(to, 'index.md')).to.contain('[[entities/nas|Nas]]');
  });

  it('reuses an identical source file [unit]', async () => {
    const { from, to } = await wikis();
    await write(from, 'raw/articles/a.md', 'source');
    await write(to, 'raw/articles/a.md', 'source');
    await add(from, 'Nas', 'text', ['raw/articles/a.md']);
    expect(await to.importProblem(await from.exportPage(NAS, 'homelab'))).to.equal(null);
  });

  it('refuses to overwrite, and writes nothing [unit]', async () => {
    const { from, to } = await wikis();
    await write(from, 'raw/articles/a.md', 'source');
    await write(to, 'raw/articles/a.md', 'different');
    await add(from, 'Nas', 'text', ['raw/articles/a.md']);
    const page = await from.exportPage(NAS, 'homelab');

    expect(await to.importProblem(page)).to.contain('raw/articles/a.md');
    const failed = await to.importPage(page).then(
      () => false,
      () => true,
    );
    expect(failed).to.equal(true);
    expect(await to.pageHash(NAS)).to.equal(null);

    await add(to, 'Nas', 'mine');
    expect(await to.importProblem(page)).to.contain('already exists');
  });
});

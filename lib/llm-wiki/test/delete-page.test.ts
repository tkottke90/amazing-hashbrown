import { expect } from 'chai';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LlmWiki } from '../src/index.js';
import type { PageInput } from '../src/index.js';

async function newWiki(): Promise<LlmWiki> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'llm-wiki-delete-'));
  return LlmWiki.create({ path: path.join(dir, 'lab'), name: 'lab', domain: 'lab' });
}

const page = (title: string, body: string, extra: Partial<PageInput> = {}): PageInput => ({
  type: 'entity',
  title,
  body,
  tags: [],
  sources: [],
  ...extra,
});

const read = (wiki: LlmWiki, rel: string) => fs.readFile(path.join(wiki.basePath, rel), 'utf8');

async function expectRejects(promise: Promise<unknown>, code: string): Promise<void> {
  try {
    await promise;
  } catch (err) {
    expect((err as NodeJS.ErrnoException).code).to.equal(code);
    return;
  }
  expect.fail(`expected a ${code} rejection`);
}

async function seed(): Promise<LlmWiki> {
  const wiki = await newWiki();
  await wiki.commitPage(page('Old NAS', 'A retired box.'));
  await wiki.commitPage(
    page('Backups', 'Ran on [[entities/old-nas|the NAS]].\n\n## Related Pages\n- [[old-nas]]\n', {
      contradictions: ['entities/old-nas'],
    }),
  );
  return wiki;
}

describe('LlmWiki.deletePage', () => {
  it('moves the file to .trash with its content intact [unit]', async () => {
    const wiki = await seed();
    const before = await read(wiki, 'entities/old-nas.md');

    const result = await wiki.deletePage('entities/old-nas.md');

    expect(result.trashPath).to.match(/^\.trash\/entities\/old-nas\..+\.md$/);
    expect(await read(wiki, result.trashPath)).to.equal(before);
    expect((await wiki.listPages()).map((p) => p.filename)).to.deep.equal(['entities/backups.md']);
    expect(await wiki.search(['retired box'])).to.deep.equal([]);
  });

  it('unlinks backlinking pages without bumping their updated date [unit]', async () => {
    const wiki = await seed();
    const rel = 'entities/backups.md';
    const aged = (await read(wiki, rel)).replace(/^updated: .*$/m, 'updated: 2020-01-01');
    await fs.writeFile(path.join(wiki.basePath, rel), aged);

    const result = await wiki.deletePage('entities/old-nas.md');

    const after = await wiki.readPage(rel);
    expect(result.editedPages).to.deep.equal([rel]);
    expect(after.content).to.include('Ran on the NAS.');
    expect(after.content).to.not.include('[[');
    expect(after.content).to.not.include('Related Pages');
    expect(after.frontmatter.contradictions ?? []).to.deep.equal([]);
    expect(await read(wiki, rel)).to.include('2020-01-01');
  });

  it('updates index.md and records the delete in log.md [unit]', async () => {
    const wiki = await seed();

    await wiki.deletePage('entities/old-nas.md');

    const index = await read(wiki, 'index.md');
    expect(index).to.not.include('[[entities/old-nas');
    expect(index).to.include('Total pages: 1');
    expect(await read(wiki, 'log.md')).to.include('delete | Old NAS');
  });

  it('removes the episode pointer with the last episode [unit]', async () => {
    const wiki = await newWiki();
    const { path: rel } = await wiki.commitPage(page('Outage', 'x', { type: 'episode' }));

    await wiki.deletePage(rel);

    expect(await read(wiki, 'index.md')).to.not.include('**Episodes:**');
  });

  it('keeps a separate trash copy when the same title is deleted twice [unit]', async () => {
    const wiki = await newWiki();
    await wiki.commitPage(page('Temp', 'one'));
    const first = await wiki.deletePage('entities/temp.md');
    await new Promise((resolve) => setTimeout(resolve, 5));
    await wiki.commitPage(page('Temp', 'two'));
    const second = await wiki.deletePage('entities/temp.md');

    expect(second.trashPath).to.not.equal(first.trashPath);
    expect(await read(wiki, first.trashPath)).to.include('one');
  });

  it('previews backlinks without writing anything [unit]', async () => {
    const wiki = await seed();
    const before = await read(wiki, 'entities/backups.md');

    const preview = await wiki.previewDelete('entities/old-nas.md');

    expect(preview).to.deep.equal({
      path: 'entities/old-nas.md',
      title: 'Old NAS',
      backlinks: ['entities/backups.md'],
    });
    expect(await read(wiki, 'entities/backups.md')).to.equal(before);
    expect(await read(wiki, 'entities/old-nas.md')).to.include('retired');
  });

  for (const rel of [
    'SCHEMA.md',
    'index.md',
    'raw/articles/x.md',
    'entities/../index.md',
    'entities/_x.md',
  ]) {
    it(`refuses to delete ${rel} [unit]`, async () => {
      await expectRejects((await newWiki()).deletePage(rel), 'EINVAL');
    });
  }

  it('rejects a missing page with ENOENT [unit]', async () => {
    await expectRejects((await newWiki()).deletePage('entities/nope.md'), 'ENOENT');
  });

  it('leaves the file in place on an archived wiki [unit]', async () => {
    const wiki = await seed();
    await wiki.archive();

    let message = '';
    await wiki.deletePage('entities/old-nas.md').catch((e: Error) => (message = e.message));

    expect(message).to.include('archived');
    expect(await read(wiki, 'entities/old-nas.md')).to.include('retired');
  });
});

describe('LlmWiki.findExternalReferences', () => {
  it('finds links to the named wiki only [unit]', async () => {
    const wiki = await newWiki();
    await wiki.commitPage(page('A', 'See [[other:entities/old-nas]].'));
    await wiki.commitPage(page('B', 'See [[third:entities/old-nas]].'));

    const found = await wiki.findExternalReferences('other', 'entities/old-nas.md', [
      'entities/old-nas.md',
    ]);

    expect(found).to.deep.equal(['entities/a.md']);
  });
});

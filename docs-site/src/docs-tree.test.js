import { expect } from 'chai';
import { branchContains, breadcrumbs, buildDocsTree, neighbours } from './docs-tree.js';

/** @param {string} path under content/docs, @param {object} [data] */
const page = (path, data = {}) => ({
  url: path.endsWith('index.md') ? `/docs/${path.slice(0, -8)}` : `/docs/${path.slice(0, -3)}/`,
  inputPath: `./content/docs/${path}`,
  data: { title: path, ...data },
});

const SAMPLE = [
  page('index.md', { title: 'Docs' }),
  page('settings/index.md', { title: 'Settings' }),
  page('settings/general.md', { title: 'General', order: 2 }),
  page('settings/storage.md', { title: 'Storage', order: 1 }),
  page('settings/model-providers/index.md', { title: 'Model providers', order: 3 }),
  page('settings/model-providers/add-an-ollama-provider.md', { title: 'Add an Ollama provider' }),
  page('get-started/index.md', { title: 'Get started' }),
  page('get-started/install.md', { title: 'Install' }),
  page('reference/index.md', { title: 'Reference' }),
];

describe('buildDocsTree', () => {
  it(`nests a page under its folder's index three levels deep [unit]`, () => {
    const tree = buildDocsTree(SAMPLE);
    const leaf = tree.nodes.get('/docs/settings/model-providers/add-an-ollama-provider/');
    expect(leaf?.depth).to.equal(3);
    expect(leaf?.parent?.title).to.equal('Model providers');
    expect(leaf?.parent?.parent?.title).to.equal('Settings');
  });

  it(`orders top-level areas by the area list, not alphabetically [unit]`, () => {
    const tree = buildDocsTree(SAMPLE);
    expect(tree.root.children.map((n) => n.title)).to.deep.equal([
      'Get started',
      'Settings',
      'Reference',
    ]);
  });

  it(`sorts siblings by order, then by title [unit]`, () => {
    const tree = buildDocsTree(SAMPLE);
    const settings = tree.nodes.get('/docs/settings/');
    expect(settings?.children.map((n) => n.title)).to.deep.equal([
      'Storage',
      'General',
      'Model providers',
    ]);
  });

  it(`lists pages depth-first so previous/next follow the sidebar [unit]`, () => {
    const tree = buildDocsTree(SAMPLE);
    expect(tree.flat.map((n) => n.title)).to.deep.equal([
      'Docs',
      'Get started',
      'Install',
      'Settings',
      'Storage',
      'General',
      'Model providers',
      'Add an Ollama provider',
      'Reference',
    ]);
  });

  it(`fails when a folder has no index.md, naming the folder [unit]`, () => {
    const pages = SAMPLE.filter((p) => p.inputPath !== './content/docs/settings/index.md');
    expect(() => buildDocsTree(pages)).to.throw(
      /Folder "content\/docs\/settings" has no index\.md/,
    );
  });

  it(`fails when the docs home page is missing [unit]`, () => {
    const pages = SAMPLE.filter((p) => p.inputPath !== './content/docs/index.md');
    expect(() => buildDocsTree(pages)).to.throw(/content\/docs\/index\.md is missing|has no index/);
  });

  it(`fails on a leftover "section:" field so nothing stays half-migrated [unit]`, () => {
    const pages = [...SAMPLE, page('get-started/old.md', { title: 'Old', section: 'Guides' })];
    expect(() => buildDocsTree(pages)).to.throw(/still has a "section:" field/);
  });

  it(`fails on a page without a title [unit]`, () => {
    const pages = [...SAMPLE, page('get-started/untitled.md', { title: '' })];
    expect(() => buildDocsTree(pages)).to.throw(/has no title/);
  });

  it(`places an unlisted area after the known ones [unit]`, () => {
    const pages = [...SAMPLE, page('extras/index.md', { title: 'Extras' })];
    const titles = buildDocsTree(pages).root.children.map((n) => n.title);
    expect(titles[titles.length - 1]).to.equal('Extras');
  });
});

describe('breadcrumbs', () => {
  it(`runs from the docs home to the page [unit]`, () => {
    const tree = buildDocsTree(SAMPLE);
    const trail = breadcrumbs(tree, '/docs/settings/model-providers/add-an-ollama-provider/');
    expect(trail.map((c) => c.title)).to.deep.equal([
      'Docs',
      'Settings',
      'Model providers',
      'Add an Ollama provider',
    ]);
  });

  it(`is empty for a URL that is not a Docs Page [unit]`, () => {
    expect(breadcrumbs(buildDocsTree(SAMPLE), '/nope/')).to.deep.equal([]);
  });
});

describe('neighbours', () => {
  it(`returns the pages either side in depth-first order, crossing folders [unit]`, () => {
    const tree = buildDocsTree(SAMPLE);
    const { prev, next } = neighbours(tree, '/docs/settings/');
    expect(prev?.title).to.equal('Install');
    expect(next?.title).to.equal('Storage');
  });

  it(`has no previous on the first page and no next on the last [unit]`, () => {
    const tree = buildDocsTree(SAMPLE);
    expect(neighbours(tree, '/docs/').prev).to.equal(null);
    expect(neighbours(tree, '/docs/reference/').next).to.equal(null);
  });
});

describe('branchContains', () => {
  it(`is true for a node and every ancestor of the current page, false for other branches [unit]`, () => {
    const tree = buildDocsTree(SAMPLE);
    const current = '/docs/settings/model-providers/add-an-ollama-provider/';
    expect(branchContains(tree.nodes.get('/docs/settings/'), current)).to.equal(true);
    expect(branchContains(tree.nodes.get('/docs/settings/model-providers/'), current)).to.equal(
      true,
    );
    expect(branchContains(tree.nodes.get('/docs/get-started/'), current)).to.equal(false);
  });
});

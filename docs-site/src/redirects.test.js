import { expect } from 'chai';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { collectRedirects, unresolvedUrls } from './redirects.js';

const page = (url, redirectFrom) => ({ url, data: { redirectFrom } });

describe('collectRedirects', () => {
  it(`maps each old URL to the page that claims it [unit]`, () => {
    const pages = [page('/docs/a/', ['/docs/old-a/', '/docs/older-a/']), page('/docs/b/')];
    expect(collectRedirects(pages)).to.deep.equal([
      { from: '/docs/old-a/', to: '/docs/a/' },
      { from: '/docs/older-a/', to: '/docs/a/' },
    ]);
  });

  it(`fails when two pages claim the same old URL, naming both [unit]`, () => {
    const pages = [page('/docs/a/', ['/docs/old/']), page('/docs/b/', ['/docs/old/'])];
    expect(() => collectRedirects(pages)).to.throw(/claimed by both \/docs\/a\/ and \/docs\/b\//);
  });

  it(`fails when an old URL is also a live page, which would shadow it [unit]`, () => {
    const pages = [page('/docs/a/', ['/docs/b/']), page('/docs/b/')];
    expect(() => collectRedirects(pages)).to.throw(/is also a real page/);
  });

  it(`fails on a URL that is not root-absolute under /docs/ with a trailing slash [unit]`, () => {
    expect(() => collectRedirects([page('/docs/a/', ['old/path'])])).to.throw(
      /must be a root-absolute/,
    );
    expect(() => collectRedirects([page('/docs/a/', ['/docs/old'])])).to.throw(
      /must be a root-absolute/,
    );
  });
});

// Every URL the docs published before the area-based restructure.
const PUBLISHED_BEFORE_RESTRUCTURE = [
  '/docs/concepts/context-is-scarce/',
  '/docs/concepts/dashboards/',
  '/docs/concepts/human-in-the-loop/',
  '/docs/concepts/llm-wiki/',
  '/docs/concepts/skills/',
  '/docs/concepts/sub-agents/',
  '/docs/concepts/workspaces-and-tasks/',
  '/docs/concepts/your-data/',
  '/docs/guides/build-a-dashboard/',
  '/docs/guides/configure-providers/',
  '/docs/guides/schedule-a-task/',
  '/docs/guides/use-the-wiki/',
  '/docs/guides/write-a-skill/',
  '/docs/reference/configuration/',
  '/docs/start-here/connect-a-provider/',
  '/docs/start-here/first-chat/',
  '/docs/start-here/install/',
  '/docs/start-here/why/',
];

const DOCS = new URL('../content/docs/', import.meta.url).pathname;

/** Real Docs Pages: URL from the path, `redirectFrom` read from the frontmatter list. */
function readRealPages() {
  return readdirSync(DOCS, { recursive: true })
    .map(String)
    .filter((file) => file.endsWith('.md'))
    .map((file) => {
      const path = file.split('\\').join('/');
      const url = path.endsWith('index.md')
        ? `/docs/${path.slice(0, -'index.md'.length)}`
        : `/docs/${path.slice(0, -'.md'.length)}/`;
      const frontmatter =
        /^---\n([\s\S]*?)\n---/.exec(readFileSync(join(DOCS, file), 'utf8'))?.[1] ?? '';
      const block = /^redirectFrom:\n((?:\s+- .*\n?)+)/m.exec(`${frontmatter}\n`)?.[1] ?? '';
      const redirectFrom = [...block.matchAll(/^\s+- (.+)$/gm)].map((m) => m[1].trim());
      return page(url, redirectFrom);
    });
}

describe('published Docs Page URLs', () => {
  it(`all 18 old URLs still reach a page, directly or by redirect [unit]`, () => {
    expect(unresolvedUrls(PUBLISHED_BEFORE_RESTRUCTURE, readRealPages())).to.deep.equal([]);
  });
});

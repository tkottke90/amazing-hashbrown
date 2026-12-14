import { HtmlBasePlugin } from '@11ty/eleventy';
import syntaxHighlight from '@11ty/eleventy-plugin-syntaxhighlight';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { openInChatGptUrl, openInClaudeUrl } from './src/open-in-ai.js';
import { toRawMarkdown } from './src/raw-markdown.js';
import { installFigures, pngSize } from './src/figure.js';
import { themeInitScript } from './src/theme.js';
import { breadcrumbs, buildDocsTree, neighbours } from './src/docs-tree.js';
import { collectRedirects } from './src/redirects.js';
import { installTabs } from './src/tabs.js';

const require = createRequire(import.meta.url);
// Workspace deps are hoisted to the repo root, so resolve the package directory instead of assuming a path.
const fontFiles = (pkg) => join(dirname(require.resolve(`${pkg}/package.json`)), 'files');

export default function (eleventyConfig) {
  eleventyConfig.addPlugin(syntaxHighlight);
  // Applies pathPrefix to root-absolute links (/docs/...) written in page content.
  eleventyConfig.addPlugin(HtmlBasePlugin);
  eleventyConfig.addPassthroughCopy('content/css');
  eleventyConfig.addPassthroughCopy('content/js');
  eleventyConfig.addPassthroughCopy('content/img');
  // Self-hosted fonts: only the files src/fonts.css references.
  const fonts = {
    '@fontsource/source-sans-3': [
      'source-sans-3-latin-400-normal',
      'source-sans-3-latin-400-italic',
      'source-sans-3-latin-600-normal',
      'source-sans-3-latin-700-normal',
      'source-sans-3-latin-900-normal',
    ],
    '@fontsource/source-code-pro': [
      'source-code-pro-latin-400-normal',
      'source-code-pro-latin-600-normal',
    ],
  };
  for (const [pkg, files] of Object.entries(fonts)) {
    for (const file of files) {
      eleventyConfig.addPassthroughCopy({
        [join(fontFiles(pkg), `${file}.woff2`)]: `fonts/${file}.woff2`,
      });
    }
  }

  eleventyConfig.addShortcode('themeInit', themeInitScript);

  // Screenshots: `![alt](/img/docs/x-light.png "caption")` renders as a captioned light/dark figure.
  eleventyConfig.amendLibrary('md', (md) =>
    installFigures(md, (src) => pngSize(readFileSync(join('content', src)))),
  );
  // `#### In the app` / `#### In config.yaml` runs become tab groups (see src/tabs.js).
  eleventyConfig.amendLibrary('md', installTabs);

  // /docs/concepts/llm-wiki/ -> /docs/concepts/llm-wiki.md
  eleventyConfig.addFilter('rawMarkdownPath', (url) => `${url.replace(/\/$/, '')}.md`);
  eleventyConfig.addFilter('rawMarkdown', (inputPath, siteUrl) =>
    toRawMarkdown(readFileSync(inputPath, 'utf8'), siteUrl),
  );

  // These take the absolute markdown URL (site.url + path).
  eleventyConfig.addFilter('openInClaude', openInClaudeUrl);
  eleventyConfig.addFilter('openInChatGpt', openInChatGptUrl);

  // The Docs Page tree is derived from the directory layout (see src/docs-tree.js). Collections and
  // template data only ever hold plain { url, title, children } objects: the full tree has parent
  // links and page data that must not be serialised, so it stays in this closure for the filters.
  /** @type {import('./src/docs-tree.js').DocTree | null} */
  let tree = null;
  const docsTree = () => {
    if (!tree) throw new Error('Docs tree is not built yet: the docPages collection runs first');
    return tree;
  };

  // Every Docs Page in sidebar order (depth-first). Used by the raw Markdown export.
  eleventyConfig.addCollection('docPages', (collectionApi) => {
    tree = buildDocsTree(collectionApi.getFilteredByGlob('content/docs/**/*.md'));
    return tree.flat.map((node) => node.page);
  });

  // Old URLs that now redirect, for content/redirects.njk.
  eleventyConfig.addCollection('docRedirects', (collectionApi) =>
    collectRedirects(collectionApi.getFilteredByGlob('content/docs/**/*.md')),
  );

  /** @param {import('./src/docs-tree.js').DocNode} node */
  const plain = (node) => ({ url: node.url, title: node.title });

  // The sidebar: the whole tree with each node flagged `current` / `open` for this page.
  eleventyConfig.addFilter('docsNav', (url) => {
    /** @param {import('./src/docs-tree.js').DocNode} node @returns {any} */
    const annotate = (node) => {
      const children = node.children.map(annotate);
      return {
        ...plain(node),
        current: node.url === url,
        open: node.url === url || children.some((child) => child.open),
        children,
      };
    };
    return annotate(docsTree().root);
  });
  eleventyConfig.addFilter('breadcrumbs', (url) => breadcrumbs(docsTree(), url));
  eleventyConfig.addFilter('docChildren', (url) =>
    (docsTree().nodes.get(url)?.children ?? []).map(plain),
  );
  eleventyConfig.addFilter('neighbours', (url) => {
    const { prev, next } = neighbours(docsTree(), url);
    return { prev: prev && plain(prev), next: next && plain(next) };
  });

  return {
    dir: {
      input: 'content',
      output: '_site',
      includes: '_includes',
    },
    markdownTemplateEngine: 'njk',
    htmlTemplateEngine: 'njk',
    pathPrefix: process.env.ELEVENTY_PATH_PREFIX || '/',
  };
}

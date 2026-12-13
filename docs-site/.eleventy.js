import { HtmlBasePlugin } from '@11ty/eleventy';
import syntaxHighlight from '@11ty/eleventy-plugin-syntaxhighlight';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { openInChatGptUrl, openInClaudeUrl } from './src/open-in-ai.js';
import { toRawMarkdown } from './src/raw-markdown.js';
import { installFigures, pngSize } from './src/figure.js';
import { themeInitScript } from './src/theme.js';

const require = createRequire(import.meta.url);
// Workspace deps are hoisted to the repo root, so resolve the package directory instead of assuming a path.
const fontFiles = (pkg) => join(dirname(require.resolve(`${pkg}/package.json`)), 'files');

// Docs Sections appear in this order; any other section sorts after, alphabetically.
const SECTION_ORDER = ['Start here', 'Concepts', 'Guides', 'Reference'];

function sectionRank(name) {
  const index = SECTION_ORDER.indexOf(name);
  return index === -1 ? SECTION_ORDER.length : index;
}

export default function (eleventyConfig) {
  eleventyConfig.addPlugin(syntaxHighlight);
  // Applies pathPrefix to root-absolute links (/docs/...) written in page content.
  eleventyConfig.addPlugin(HtmlBasePlugin);
  eleventyConfig.addPassthroughCopy('content/css');
  eleventyConfig.addPassthroughCopy('content/js');
  eleventyConfig.addPassthroughCopy('content/img');
  eleventyConfig.addPassthroughCopy('content/CNAME');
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

  // /docs/concepts/llm-wiki/ -> /docs/concepts/llm-wiki.md
  eleventyConfig.addFilter('rawMarkdownPath', (url) => `${url.replace(/\/$/, '')}.md`);
  eleventyConfig.addFilter('rawMarkdown', (inputPath, siteUrl) =>
    toRawMarkdown(readFileSync(inputPath, 'utf8'), siteUrl),
  );

  // These take the absolute markdown URL (site.url + path).
  eleventyConfig.addFilter('openInClaude', openInClaudeUrl);
  eleventyConfig.addFilter('openInChatGpt', openInChatGptUrl);

  // Every Docs Page, ordered by Docs Section then `order` then title.
  eleventyConfig.addCollection('docPages', (collectionApi) =>
    collectionApi.getFilteredByGlob('content/docs/**/*.md').sort((a, b) => {
      const sa = a.data.section || 'Uncategorized';
      const sb = b.data.section || 'Uncategorized';
      if (sa !== sb) return sectionRank(sa) - sectionRank(sb) || sa.localeCompare(sb);
      const orderA = a.data.order ?? Number.MAX_SAFE_INTEGER;
      const orderB = b.data.order ?? Number.MAX_SAFE_INTEGER;
      if (orderA !== orderB) return orderA - orderB;
      return (a.data.title || '').localeCompare(b.data.title || '');
    }),
  );

  eleventyConfig.addCollection('docsBySection', (collectionApi) => {
    const sections = new Map();
    for (const page of collectionApi.getFilteredByGlob('content/docs/**/*.md')) {
      const sectionName = page.data.section || 'Uncategorized';
      if (!sections.has(sectionName)) sections.set(sectionName, []);
      sections.get(sectionName).push(page);
    }
    for (const sectionPages of sections.values()) {
      sectionPages.sort((a, b) => {
        const orderA = a.data.order ?? Number.MAX_SAFE_INTEGER;
        const orderB = b.data.order ?? Number.MAX_SAFE_INTEGER;
        if (orderA !== orderB) return orderA - orderB;
        return (a.data.title || '').localeCompare(b.data.title || '');
      });
    }
    return [...sections.entries()]
      .sort(([a], [b]) => sectionRank(a) - sectionRank(b) || a.localeCompare(b))
      .map(([name, sectionPages]) => ({ name, pages: sectionPages }));
  });

  // Previous/next within the full ordered list, crossing Docs Section boundaries.
  eleventyConfig.addFilter('neighbours', (pages, url) => {
    const index = pages.findIndex((p) => p.url === url);
    return {
      prev: index > 0 ? pages[index - 1] : null,
      next: index >= 0 && index < pages.length - 1 ? pages[index + 1] : null,
    };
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

// @ts-check
// Produces the raw .md copy of a Docs Page: no frontmatter, no template syntax.

/**
 * @param {string} source Page source including frontmatter
 */
export function stripFrontmatter(source) {
  const match = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(source);
  return match ? source.slice(match[0].length) : source;
}

/**
 * Docs Pages are plain Markdown, so a template tag in one is a bug, not a feature.
 * Root-absolute links (`](/docs/...)`) are made absolute with `siteUrl`, because the raw copy is
 * read outside the site, by a clipboard or an AI assistant, where `/docs/...` points nowhere.
 * @param {string} source
 * @param {string} [siteUrl]
 */
export function toRawMarkdown(source, siteUrl) {
  const body = stripFrontmatter(source).trimStart();
  if (/\{\{|\{%/.test(body)) {
    throw new Error('Docs Pages must not contain Nunjucks syntax ({{ }} or {% %})');
  }
  const linked = siteUrl ? body.replace(/\]\(\/(?!\/)/g, `](${siteUrl.replace(/\/$/, '')}/`) : body;
  return linked.endsWith('\n') ? linked : `${linked}\n`;
}

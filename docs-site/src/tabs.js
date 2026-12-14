// @ts-check
// UI/YAML tabs from plain Markdown, the same approach as src/figure.js: the source stays readable in
// the raw .md copy and in the agent's Harness Docs index, and a markdown-it rule adds the structure.
//
//   #### In the app
//   …steps…
//   #### In config.yaml
//   …yaml…
//
// A run of consecutive `####` headings whose titles are in TAB_TITLES becomes one group. Any other
// heading at the top level of the page ends it. Without JS the group is just stacked sections under
// their headings; content/js/site.js upgrades it to tabs.

/** The only titles that make a `####` heading a tab. One constant, so the docs stay consistent. */
export const TAB_TITLES = [
  'In the app',
  'In config.yaml',
  'With an environment variable',
  'By hand',
];

/** @param {string} value */
const escapeAttr = (value) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/** @param {any[]} tokens @param {number} i */
const isTabHeading = (tokens, i) =>
  tokens[i].type === 'heading_open' &&
  tokens[i].tag === 'h4' &&
  tokens[i].level === 0 &&
  TAB_TITLES.includes(tokens[i + 1]?.content?.trim());

/**
 * Wrap each tab group in `<div data-tabs>` and each variant in `<section data-tab="Title">`.
 * @param {any[]} tokens markdown-it block tokens
 * @param {new (type: string, tag: string, nesting: number) => any} Token
 */
export function groupTabs(tokens, Token) {
  /** @type {any[]} */
  const out = [];
  /** @param {string} html */
  const html = (html) => {
    const token = new Token('html_block', '', 0);
    token.content = html;
    token.block = true;
    return token;
  };

  let i = 0;
  while (i < tokens.length) {
    if (!isTabHeading(tokens, i)) {
      out.push(tokens[i++]);
      continue;
    }

    const line = (tokens[i].map?.[0] ?? 0) + 1;
    /** @type {string[]} */
    const titles = [];
    out.push(html('<div data-tabs>\n'));
    while (i < tokens.length) {
      const token = tokens[i];
      if (isTabHeading(tokens, i)) {
        const title = tokens[i + 1].content.trim();
        if (titles.includes(title)) {
          throw new Error(`Tab group at line ${line} repeats the tab "${title}"`);
        }
        if (titles.length) out.push(html('</section>\n'));
        titles.push(title);
        out.push(html(`<section data-tab="${escapeAttr(title)}">\n`));
      } else if (token.type === 'heading_open' && token.level === 0) {
        break;
      }
      out.push(token);
      i++;
    }
    if (titles.length < 2) {
      throw new Error(
        `Tab group at line ${line} has only "${titles[0]}": a group needs two or more of ${TAB_TITLES.join(', ')}`,
      );
    }
    out.push(html('</section>\n'), html('</div>\n'));
  }
  return out;
}

/**
 * Registers the tab grouping on a markdown-it instance.
 * @param {any} md markdown-it instance
 */
export function installTabs(md) {
  md.core.ruler.push('doc_tabs', (/** @type {any} */ state) => {
    state.tokens = groupTabs(state.tokens, state.Token);
  });
}

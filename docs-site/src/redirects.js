// @ts-check
// Redirects from a Docs Page's old URLs. The site is served from a static bucket with no
// server-side redirects, so each old URL gets a small HTML stub (see content/redirects.njk).
// A page lists where it used to live in its frontmatter: `redirectFrom: [/docs/old/path/]`.

/**
 * @typedef {{ url: string, data: { redirectFrom?: string[] } }} RedirectPage
 * @typedef {{ from: string, to: string }} Redirect
 */

/**
 * @param {RedirectPage[]} pages
 * @returns {Redirect[]}
 */
export function collectRedirects(pages) {
  const live = new Set(pages.map((page) => page.url));
  /** @type {Map<string, string>} */
  const seen = new Map();
  /** @type {Redirect[]} */
  const redirects = [];
  for (const page of pages) {
    for (const from of page.data.redirectFrom ?? []) {
      if (!from.startsWith('/docs/') || !from.endsWith('/')) {
        throw new Error(
          `redirectFrom "${from}" on ${page.url} must be a root-absolute URL under /docs/ ending in "/"`,
        );
      }
      if (live.has(from)) {
        throw new Error(`redirectFrom "${from}" on ${page.url} is also a real page; remove it`);
      }
      const earlier = seen.get(from);
      if (earlier) {
        throw new Error(`redirectFrom "${from}" is claimed by both ${earlier} and ${page.url}`);
      }
      seen.set(from, page.url);
      redirects.push({ from, to: page.url });
    }
  }
  return redirects;
}

/**
 * URLs that were once published and now reach nothing: neither a live page nor a redirect.
 * @param {string[]} urls
 * @param {RedirectPage[]} pages
 */
export function unresolvedUrls(urls, pages) {
  const reachable = new Set([
    ...pages.map((page) => page.url),
    ...collectRedirects(pages).map((redirect) => redirect.from),
  ]);
  return urls.filter((url) => !reachable.has(url));
}

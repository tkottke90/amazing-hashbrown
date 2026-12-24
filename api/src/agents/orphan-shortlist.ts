// The pages that could link to an orphan, found without a model. Each source gets
// a turn so that search hits cannot crowd out the rest.
import {
  extractWikilinks,
  parseExternalRef,
  resolveLinkTarget,
  type LlmWiki,
  type WikiFile,
  type WikiRegistry,
} from '@tkottke90/llm-wiki';
import type { PageRef } from '../services/curation-actions.js';

export const MAX_SHORTLIST = 12;
const EXCERPT_CHARS = 800;
const MIN_TITLE_CHARS = 4;

export interface Candidate {
  ref: PageRef;
  title: string;
  type: string;
  /** How many pages it links to: a hint that it is a hub. */
  linkCount: number;
  excerpt: string;
}

export async function searchPages(wiki: LlmWiki, query: string, limit: number) {
  try {
    return await wiki.semanticSearch(query, { limit });
  } catch {
    // The embedding provider may be down; keyword search needs none.
    return wiki.semanticSearch(query, { limit, mode: 'keyword' });
  }
}

const linksOf = (page: WikiFile) => [
  ...new Set(extractWikilinks(page.content).map((l) => l.split('|')[0]!.trim())),
];

const candidate = (wikiId: string, page: WikiFile): Candidate => ({
  ref: { wikiId, path: page.filename },
  title: page.title,
  type: page.type,
  linkCount: linksOf(page).length,
  excerpt: page.content.slice(0, EXCERPT_CHARS),
});

/** Whether the text names the title, as words of its own. */
function mentions(text: string, title: string): boolean {
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'iu').test(text);
}

export async function orphanShortlist(
  registry: WikiRegistry,
  isArchived: (wikiId: string) => boolean,
  self: PageRef,
): Promise<Candidate[]> {
  const open = registry.list().filter((w) => !isArchived(w.id));
  const wiki = await registry.load(self.wikiId);
  const page = await wiki.readPage(self.path);
  const own = (await wiki.listPages()).filter((p) => p.filename !== self.path);
  const paths = own.map((p) => p.filename);
  const ownByPath = new Map(own.map((p) => [p.filename, candidate(self.wikiId, p)]));
  const query = [page.title, page.content.slice(0, 500)].join(' ');

  const linked: Candidate[] = [];
  for (const link of linksOf(page)) {
    const external = parseExternalRef(link);
    if (!external || external.wikiId === self.wikiId) {
      const path = resolveLinkTarget(external?.pagePath ?? link, paths);
      if (path) linked.push(ownByPath.get(path)!);
      continue;
    }
    if (!open.some((w) => w.id === external.wikiId)) continue;
    const other = await (await registry.load(external.wikiId)).listPages();
    const path = resolveLinkTarget(
      external.pagePath,
      other.map((p) => p.filename),
    );
    const found = other.find((p) => p.filename === path);
    if (found) linked.push(candidate(external.wikiId, found));
  }

  const naming =
    page.title.length < MIN_TITLE_CHARS
      ? []
      : own.filter((p) => mentions(p.content, page.title)).map((p) => ownByPath.get(p.filename)!);

  const searched = (await searchPages(wiki, query, MAX_SHORTLIST + 1)).flatMap(
    (r) => ownByPath.get(r.path) ?? [],
  );

  const tags = new Set(page.frontmatter.tags.map((t) => t.toLowerCase()));
  const shared = (p: WikiFile) =>
    p.frontmatter.tags.filter((t) => tags.has(t.toLowerCase())).length;
  const tagged = own
    .filter((p) => shared(p) > 0)
    .sort((a, b) => shared(b) - shared(a))
    .map((p) => ownByPath.get(p.filename)!);

  const elsewhere: Candidate[] = [];
  for (const { id } of open) {
    if (id === self.wikiId) continue;
    const other = await registry.load(id);
    const [best] = await searchPages(other, query, 1);
    if (best) elsewhere.push(candidate(id, await other.readPage(best.path)));
  }

  const sources = [linked, naming, searched, tagged, elsewhere];
  const picked = new Map<string, Candidate>();
  const longest = Math.max(...sources.map((s) => s.length));
  for (let turn = 0; turn < longest; turn++) {
    for (const source of sources) {
      const next = source[turn];
      if (!next || picked.size >= MAX_SHORTLIST) continue;
      picked.set(`${next.ref.wikiId}:${next.ref.path}`, next);
    }
  }
  return [...picked.values()];
}

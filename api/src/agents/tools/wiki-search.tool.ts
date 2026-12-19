import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { logger, serializeError } from '../../config/logger.js';
import type { PageKind, WikiRegistry } from '@tkottke90/llm-wiki';
import { getWikiRegistry } from '../../services/wiki.js';

const WikiSearchSchema = z.object({
  query: z.string().describe('Natural language search query'),
  wikiId: z
    .string()
    .optional()
    .describe(
      'Wiki domain ID to scope the search to (e.g. "user"), as returned by wiki_locate. ' +
        'Omit to search across every registered domain at once.',
    ),
  kind: z
    .enum(['fact', 'episode', 'runbook'])
    .optional()
    .describe(
      'Restrict results to one kind of page: "fact" is a claim read as currently true, ' +
        '"episode" is a dated record of something that happened, "runbook" is a stored ' +
        'how-to. Omit for every kind, ranked together.',
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(20)
    .optional()
    .default(5)
    .describe('Maximum results to return (default 5)'),
});

/**
 * Per-construction factory (mirrors makeWikiCreatePageTool) so tests can bind
 * a registry of their own; the exported wikiSearchTool keeps the default
 * process-wide singleton provider. The registry is resolved lazily inside the
 * handler, so importing this module still has no side effects.
 */
export function makeWikiSearchTool(getRegistry: () => Promise<WikiRegistry> = getWikiRegistry) {
  return tool(
    async ({ query, wikiId, kind, limit }) => {
      let registry;
      try {
        registry = await getRegistry();
      } catch {
        return 'Wiki knowledge base is not available.';
      }

      const wikis = registry.list();
      if (wikis.length === 0) return 'No wiki domains are configured.';

      let targets = wikis;
      if (wikiId) {
        targets = wikis.filter((entry) => entry.id === wikiId);
        if (targets.length === 0) {
          return `Wiki "${wikiId}" is not registered. Use wiki_locate to find available domains.`;
        }
      }

      const allResults: Array<{
        wikiId: string;
        path: string;
        score: number;
        title: string;
        kind?: PageKind;
        date?: string;
      }> = [];

      for (const entry of targets) {
        try {
          const wiki = await registry.load(entry.id);
          // No explicit mode — semanticSearch already defaults to 'hybrid' when
          // an embeddingProvider is configured and falls back to 'keyword'
          // otherwise, so this degrades gracefully with embeddings disabled.
          // kind (when given) narrows the candidate set before ranking and
          // limit, so a filtered search still returns up to `limit` pages of
          // that kind.
          const results = await wiki.semanticSearch(query, { limit, kind });
          allResults.push(
            ...results.map(
              (r: {
                path: string;
                score: number;
                title: string;
                kind?: PageKind;
                date?: string;
              }) => ({
                wikiId: entry.id,
                ...r,
              }),
            ),
          );
        } catch (err) {
          logger.warn('wiki_search: error searching wiki', {
            wikiId: entry.id,
            err: serializeError(err),
          });
        }
      }

      if (allResults.length === 0) return 'No results found for the given query.';

      allResults.sort((a, b) => b.score - a.score);
      return JSON.stringify(allResults.slice(0, limit), null, 2);
    },
    {
      name: 'wiki_search',
      description:
        'Search page content for a query, either across every registered wiki domain (default) or scoped to a ' +
        'single domain by passing wikiId. Returns ranked results with wikiId, path, kind and date. Pass wikiId ' +
        'once a domain is known — from wiki_locate, an earlier turn, or context already established — to search ' +
        'within just that domain; omit it to search across every domain at once. For a question about what ' +
        'happened or was tried before ("last time", past attempts), pass kind: "episode" — an episode is a ' +
        'dated record, not current state. Use wiki_locate first if you want to know which domain covers a ' +
        "topic before any matching pages exist, or wiki_orient for a domain's full catalog rather than a " +
        'ranked subset. Use wiki_read_page to fetch the full content of a specific result.',
      schema: WikiSearchSchema,
    },
  );
}

export const wikiSearchTool = makeWikiSearchTool();

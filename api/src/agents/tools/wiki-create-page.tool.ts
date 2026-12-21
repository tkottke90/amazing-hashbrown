import { tool } from '@langchain/core/tools';
import matter from 'gray-matter';
import { z } from 'zod';
import type { WikiRegistry } from '@tkottke90/llm-wiki';
import { createWikiPage } from '../../services/wiki-write.js';
import { getWikiRegistry } from '../../services/wiki.js';
import { getActiveSseWriter } from '../active-sse-writer.js';
import { getToolContent } from '../../services/tool-content-store.js';
import { resolveToolWriteScope, wikiWriteDeniedMessage } from './wiki-write-guard.js';
import { wikiArchivedMessage } from '../../services/wiki-archive-guard.js';
import type { WorkspaceStore } from '../../services/workspace-store.js';
import type { ThreadStore } from '../../services/thread-store.js';

const WikiCreatePageSchema = z.object({
  wikiId: z
    .string()
    .describe('Wiki domain ID to create the page in, from wiki_locate or wiki_search.'),
  title: z.string().describe('Page title.'),
  corpus: z
    .union([
      z.object({ raw: z.string() }).describe('Inline markdown body (no frontmatter).'),
      z
        .object({ threadId: z.string(), toolKey: z.string() })
        .describe(
          'KV reference from a compact stub — copy threadId and toolKey verbatim from the stub.',
        ),
    ])
    .describe('Page content, either inline or as a KV reference from a compact stub.'),
  section: z
    .enum(['entity', 'concept', 'comparison', 'query', 'summary'])
    .describe(
      '"entity" for a specific person/place/thing/organization, "concept" for an idea, ' +
        '"comparison" for content contrasting two or more things, "query" for a captured ' +
        'question-and-answer, "summary" for a higher-level rollup.',
    ),
  tags: z
    .array(z.string())
    .optional()
    .describe(
      "Tags for the new page, as an array of short strings, e.g. ['groceries', 'weekly']. " +
        'Include it whenever the user names tags for the page.',
    ),
  confidence: z
    .enum(['high', 'medium', 'low'])
    .optional()
    .describe("How reliable this page's content is."),
  contested: z.boolean().optional().describe('True when the information on this page is disputed.'),
  contradictions: z.array(z.string()).optional().describe('Page paths this page contradicts.'),
  dryRun: z
    .boolean()
    .optional()
    .describe('If true, report what would be created without writing anything.'),
  force: z
    .boolean()
    .optional()
    .describe(
      'Skip duplicate detection and force creation. Only use after reading the blocking page ' +
        'with wiki_read_page and confirming it covers a genuinely different topic.',
    ),
  sourceText: z
    .string()
    .optional()
    .describe(
      'The original source text this page content came from (e.g. a conversation turn, or an ' +
        'excerpt from a document being ingested), saved as a raw provenance snapshot alongside ' +
        'the page. Set this whenever the page content was derived from material you did not ' +
        'generate yourself this turn — including whenever a skill or the user asks you to ' +
        'preserve provenance. Omit it only when the content is genuinely your own synthesis ' +
        'with no separate source text to preserve.',
    ),
});

// Test-only escape hatch, same pattern as wiki-write.ts's `registry`/`store`
// params (plus `threadStore`, for resolving the write scope) — production callers never pass these. getWikiRegistry() is a
// lazy, process-wide singleton bound to env.wikiRoot with no other way to
// redirect it to a temp test directory.
export function makeWikiCreatePageTool(
  registry?: WikiRegistry,
  store?: WorkspaceStore,
  threadStore?: ThreadStore,
) {
  return tool(
    async (
      {
        wikiId,
        title,
        corpus,
        section,
        tags,
        confidence,
        contested,
        contradictions,
        dryRun,
        force,
        sourceText,
      },
      config,
    ) => {
      let body: string;
      if ('raw' in corpus) {
        body = matter(corpus.raw).content;
      } else {
        const stored = getToolContent(corpus.threadId, corpus.toolKey);
        if (!stored) {
          return (
            `[KV content not found — threadId: ${corpus.threadId}, toolKey: ${corpus.toolKey}. ` +
            `The content may have expired or belong to a different process. ` +
            `Re-fetch with web_fetch and call wiki_create_page again with corpus.raw.]`
          );
        }
        body = matter(stored).content;
      }

      // Best-effort provenance snapshot — createWikiPage() below still runs
      // its own authoritative wikiId/registry checks and reports the real
      // error if any of this fails, so a failure here is swallowed rather
      // than surfaced twice.
      let sources: string[] | undefined;
      if (sourceText) {
        try {
          const reg = registry ?? (await getWikiRegistry());
          const wiki = await reg.load(wikiId);
          const prep = await wiki.ingestPrep({ content: body, title, keywords: tags ?? [] });
          const threadId = config?.configurable?.thread_id as string | undefined;
          const rawSource = await wiki.saveRawSource({
            content: sourceText,
            sourceUrl: `conversation:${threadId ?? 'unknown'}`,
            path: prep.suggestedRawPath,
            sha256: prep.sha256,
          });
          sources = [rawSource.path];
        } catch {
          // swallow — see comment above
        }
      }

      const result = await createWikiPage(
        {
          wikiId,
          title,
          content: body,
          section,
          tags,
          sources,
          confidence,
          contested,
          contradictions,
          dryRun,
          force,
          workspaceId: config?.configurable?.workspaceId as string | undefined,
        },
        registry,
        resolveToolWriteScope(config, { workspaceStore: store, threadStore }),
        store,
      );

      switch (result.status) {
        case 'written': {
          const threadId = config?.configurable?.thread_id as string | undefined;
          getActiveSseWriter(threadId ?? '')?.({
            type: 'wiki_updated',
            pageTitle: result.result.title,
            pageKind: 'created',
            wikiName: wikiId,
            path: result.result.path,
          });
          return `Created page "${title}" at ${result.result.path}.`;
        }
        case 'dry_run':
          return `[dry run] Would create a new "${result.section}" page titled "${result.title}" in wiki "${result.wikiId}".`;
        case 'duplicate':
          return (
            `A similar page already exists: "${result.existingTitle}" at ${result.existingPath}. ` +
            `Read it with wiki_read_page, then take one of these two actions:\n` +
            `(1) Same topic — call wiki_update_page with mode:"append" and pass only the new sections as content. Do NOT rewrite the entire page.\n` +
            `(2) Genuinely different document (different format, version, or use case) — retry wiki_create_page with force:true and include an additional distinguishing term in the title.\n` +
            `Do NOT retry wiki_create_page without force:true, and do not vary the title to work around this check.`
          );
        case 'wiki_unavailable':
          return 'Wiki knowledge base is not available.';
        case 'unknown_wiki':
          return `Wiki "${result.wikiId}" is not registered. Use wiki_locate to find available domains.`;
        case 'wiki_forbidden':
          return wikiWriteDeniedMessage(result);
        case 'wiki_archived':
          return wikiArchivedMessage(result.wikiId);
        case 'invalid_supersedes':
          return `These supersedes paths do not name an existing page: ${result.paths.join(', ')}.`;
      }
    },
    {
      name: 'wiki_create_page',
      description:
        'Create a new wiki page. If a similar page already exists, this returns a pointer to it ' +
        'instead of writing — read it with wiki_read_page and call wiki_update_page with merged ' +
        'content instead of creating a duplicate. Use dryRun to preview without writing.',
      schema: WikiCreatePageSchema,
    },
  );
}

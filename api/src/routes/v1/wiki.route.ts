import path from 'node:path';
import { Router } from 'express';
import { startSseKeepalive } from './sse-keepalive.js';
import type { GraphNode, GraphEdge, WikiRegistry } from '@tkottke90/llm-wiki';
import type { UserMessageWikiReference } from '@tkottke90/llm-common-types/chat';
import { getWikiRegistry } from '../../services/wiki.js';
import {
  streamWikiChatToSse,
  resumeWikiChatToSse,
  retryWikiChatToSse,
  writeSseEvent,
  ClassifiedTurnError,
} from '../../agents/wiki-stream-handler.js';
import { stopTurnResponse, type SseWriter } from '../../agents/active-sse-writer.js';
import { getThreadStore } from '../../services/thread-store.js';
import { getWorkspaceStore, type WorkspaceStore } from '../../services/workspace-store.js';
import { serializeError } from '../../config/logger.js';
import { wikiUploadRouter } from './wiki-upload.route.js';
import { deleteWikiPage } from '../../services/wiki-write.js';
import { wikiArchivedMessage } from '../../services/wiki-archive-guard.js';
import { asyncRoute } from './async-route.js';

export const wikiRouter = Router();

wikiRouter.use('/upload', wikiUploadRouter);

function setSseHeaders(res: import('express').Response): void {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
}

// Adapts a raw Express Response into the SseWriter shape writeSseEvent()
// now expects — used only for this route's own catch-block error events.
function toSink(res: import('express').Response): SseWriter {
  return (event) => res.write(`data: ${JSON.stringify(event)}\n\n`);
}

// GET /api/v1/wiki/domains
wikiRouter.get(
  '/domains',
  asyncRoute(async (_req, res) => {
    try {
      const registry = await getWikiRegistry();
      const domains = registry.list().map((w) => ({
        id: w.id,
        domain: w.domain,
        tags: w.tags,
      }));
      res.json(domains);
    } catch (err) {
      res.status(503).json({ error: 'Wiki registry unavailable', detail: String(err) });
    }
  }),
);

export type DeleteWikiDomainResult =
  { status: 200; body: { deleted: true } } | { status: 404 | 409; body: { error: string } };

/**
 * Unregisters a wiki domain and removes it from disk. Refuses while any
 * workspace (project wikis included) is bound to it: a bound wiki is that
 * workspace's write target, and a project wiki's lifecycle belongs to the
 * project. Exported for the same testability reason as buildMergedGraph.
 */
export async function deleteWikiDomain(
  registry: WikiRegistry,
  store: WorkspaceStore,
  id: string,
): Promise<DeleteWikiDomainResult> {
  if (!registry.list().some((d) => d.id === id)) {
    return { status: 404, body: { error: `Wiki "${id}" not found` } };
  }
  if (store.listBoundWikiIds().includes(id)) {
    return {
      status: 409,
      body: { error: `Wiki "${id}" is bound to a workspace; unbind it first.` },
    };
  }
  await registry.destroy(id);
  return { status: 200, body: { deleted: true } };
}

// DELETE /api/v1/wiki/domains/:id
wikiRouter.delete(
  '/domains/:id',
  asyncRoute(async (req, res) => {
    let registry: WikiRegistry;
    try {
      registry = await getWikiRegistry();
    } catch (err) {
      res.status(503).json({ error: 'Wiki registry unavailable', detail: String(err) });
      return;
    }
    try {
      const result = await deleteWikiDomain(registry, getWorkspaceStore(), req.params.id as string);
      res.status(result.status).json(result.body);
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  }),
);

/** A user's delete: not bound to any workspace's write scope. */
export async function deleteWikiPageResponse(
  registry: WikiRegistry,
  store: WorkspaceStore,
  wikiId: string,
  pagePath: string,
) {
  const outcome = await deleteWikiPage({ wikiId, path: pagePath }, registry, undefined, store);
  switch (outcome.status) {
    case 'deleted':
      return { status: 200, body: outcome.result };
    case 'invalid_path':
      return { status: 400, body: { error: 'Invalid path' } };
    case 'not_found':
      return { status: 404, body: { error: `Page "${pagePath}" not found` } };
    case 'unknown_wiki':
      return { status: 404, body: { error: `Domain "${wikiId}" not found` } };
    case 'wiki_archived':
      return { status: 409, body: { error: wikiArchivedMessage(wikiId) } };
    default:
      return { status: 503, body: { error: 'Wiki registry unavailable' } };
  }
}

// DELETE /api/v1/wiki/domains/:id/pages/* — wildcard path
wikiRouter.delete(
  '/domains/:id/pages/*',
  asyncRoute(async (req, res) => {
    const { id } = req.params as { id: string };
    const rawSegment = (req.params as unknown as Record<string, string | string[]>)[0];
    const pagePath = Array.isArray(rawSegment) ? rawSegment.join('/') : (rawSegment ?? '');

    let registry: WikiRegistry;
    try {
      registry = await getWikiRegistry();
    } catch (err) {
      res.status(503).json({ error: 'Wiki registry unavailable', detail: String(err) });
      return;
    }
    try {
      const result = await deleteWikiPageResponse(registry, getWorkspaceStore(), id, pagePath);
      res.status(result.status).json(result.body);
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  }),
);

export interface MergedWikiGraph {
  nodes: (GraphNode & { domainId: string })[];
  edges: (GraphEdge & { domainId: string })[];
}

/**
 * Builds the merged, cross-wiki-aware graph across every registered domain.
 * Exported (rather than inlined in the route handler) so tests can exercise
 * it directly against a real, temp-dir-backed WikiRegistry — this repo has
 * no mocking library and getWikiRegistry() is a hard singleton with no seam
 * of its own, so an injectable registry parameter is the way to keep this
 * testable off real disk/state (same pattern as wiki-upload.route.ts's
 * processUpload()).
 */
export async function buildMergedGraph(injectedRegistry?: WikiRegistry): Promise<MergedWikiGraph> {
  const registry = injectedRegistry ?? (await getWikiRegistry());
  const domains = registry.list();

  const mergedNodes: (GraphNode & { domainId: string })[] = [];
  const rawEdges: (GraphEdge & { domainId: string })[] = [];
  const METADATA_TYPES = new Set(['index', 'log', 'source']);

  for (const domain of domains) {
    try {
      const wiki = await registry.load(domain.id);
      const graph = await wiki.buildGraph({ registry });

      for (const node of graph.nodes) {
        if (!METADATA_TYPES.has(node.type)) {
          mergedNodes.push({ ...node, domainId: domain.id });
        }
      }
      for (const edge of graph.edges) {
        rawEdges.push({ ...edge, domainId: domain.id });
      }
    } catch {
      // Skip domains that fail to load — don't let one broken domain fail the whole graph
    }
  }

  // Filtered against the ids collected across every domain (not just the one
  // that produced the edge) — a cross-wiki edge's target node was pushed
  // into mergedNodes while a *different* domain was being processed, so this
  // check can only run after every domain has been walked.
  const allowedNodeIds = new Set(mergedNodes.map((n) => n.id));
  const mergedEdges = rawEdges.filter(
    (e) => allowedNodeIds.has(e.source) && allowedNodeIds.has(e.target),
  );

  return { nodes: mergedNodes, edges: mergedEdges };
}

// GET /api/v1/wiki/graph
wikiRouter.get(
  '/graph',
  asyncRoute(async (_req, res) => {
    try {
      res.json(await buildMergedGraph());
    } catch (err) {
      res.status(503).json({ error: 'Wiki registry unavailable', detail: String(err) });
    }
  }),
);

// GET /api/v1/wiki/domains/:id/pages
wikiRouter.get(
  '/domains/:id/pages',
  asyncRoute(async (req, res) => {
    const { id } = req.params as { id: string };
    try {
      const registry = await getWikiRegistry();
      let wiki;
      try {
        wiki = await registry.load(id);
      } catch {
        res.status(404).json({ error: `Domain "${id}" not found` });
        return;
      }

      const pages = await wiki.listPages();
      const METADATA_TYPES = new Set(['index', 'log']);
      const content = pages
        .filter((p) => !METADATA_TYPES.has(p.type))
        .map((p) => ({
          filename: p.filename,
          title: p.title,
          type: p.type,
          tags: p.frontmatter.tags ?? [],
          confidence: p.frontmatter.confidence,
          contested: p.frontmatter.contested,
        }));

      res.json(content);
    } catch (err) {
      res.status(503).json({ error: 'Wiki registry unavailable', detail: String(err) });
    }
  }),
);

// GET /api/v1/wiki/domains/:id/pages/* — wildcard path
wikiRouter.get(
  '/domains/:id/pages/*',
  asyncRoute(async (req, res) => {
    const { id } = req.params as { id: string };
    // Express v5 stores wildcard segments as an array under key '0'
    const rawSegment = (req.params as unknown as Record<string, string | string[]>)[0];
    const pagePath = Array.isArray(rawSegment) ? rawSegment.join('/') : rawSegment;

    if (!pagePath || pagePath.split('/').some((seg) => seg === '..')) {
      res.status(400).json({ error: 'Invalid path' });
      return;
    }

    // Normalize slashes
    const normalizedPath = path.normalize(pagePath).replace(/\\/g, '/');

    try {
      const registry = await getWikiRegistry();
      let wiki;
      try {
        wiki = await registry.load(id);
      } catch {
        res.status(404).json({ error: `Domain "${id}" not found` });
        return;
      }

      try {
        const page = await wiki.readPage(normalizedPath);

        // Build a substitution map for [[wiki-link]] syntax found in the page content.
        // Keys are raw link tokens (e.g. [[entities/foo]] or [[entities/foo|Label]]);
        // values are equivalent standard markdown links pointing to the wiki UI.
        const WIKILINK_RE = /\[\[([^|\]]+)(?:\|([^\]]*))?\]\]/g;
        const LINK_METADATA = new Set(['SCHEMA.md', 'index.md', 'log.md']);
        const links: Record<string, string> = {};
        for (const match of page.content.matchAll(WIKILINK_RE)) {
          const raw = match[0];
          const target = match[1]?.trim();
          if (!target) continue;
          const label = match[2]?.trim();
          const pagePath = target.endsWith('.md') ? target : `${target}.md`;
          if (LINK_METADATA.has(pagePath)) continue;
          const displayText = label || target;
          const url = `/wiki?view=document&domain=${encodeURIComponent(id)}&page=${encodeURIComponent(pagePath)}`;
          links[raw] = `[${displayText}](${url})`;
        }

        res.json({
          filename: page.filename,
          title: page.title,
          type: page.type,
          frontmatter: page.frontmatter,
          content: page.content,
          links,
        });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          res.status(404).json({ error: `Page "${normalizedPath}" not found` });
          return;
        }
        throw err;
      }
    } catch (err) {
      res.status(503).json({ error: 'Wiki registry unavailable', detail: String(err) });
    }
  }),
);

// POST /api/v1/wiki/chat/:threadId
wikiRouter.post(
  '/chat/:threadId',
  asyncRoute(async (req, res) => {
    const { threadId } = req.params as { threadId: string };
    const { content, provider, model, attachmentIds, wikiReferences } = req.body as {
      content?: string;
      provider?: string;
      model?: string;
      attachmentIds?: string[];
      wikiReferences?: UserMessageWikiReference[];
    };

    if (!threadId || !content?.trim()) {
      res.status(400).json({ error: 'threadId and content are required' });
      return;
    }
    if (wikiReferences && wikiReferences.length > 2) {
      res.status(400).json({ error: 'A message may carry at most 2 wiki references' });
      return;
    }
    if ((attachmentIds?.length ?? 0) + (wikiReferences?.length ?? 0) > 4) {
      res
        .status(400)
        .json({ error: 'A message may carry at most 4 attachments/wiki references combined' });
      return;
    }

    setSseHeaders(res);
    const stopKeepalive = startSseKeepalive(res);
    const startedAt = Date.now();

    try {
      req.logger.info('Wiki ingestion inference started', { threadId, provider, model });
      await streamWikiChatToSse(
        res,
        threadId,
        content.trim(),
        startedAt,
        provider,
        model,
        attachmentIds,
        wikiReferences,
      );
    } catch (err) {
      req.logger.error('Wiki chat stream error', { err: serializeError(err) });
      const errorCategory = err instanceof ClassifiedTurnError ? err.category : undefined;
      const attachments = err instanceof ClassifiedTurnError ? err.attachments : undefined;
      writeSseEvent(toSink(res), {
        type: 'stream_error',
        error: String(err),
        ...(errorCategory ? { errorCategory } : {}),
        ...(attachments?.length ? { attachments } : {}),
      });
    } finally {
      stopKeepalive();
      req.logger.info('Wiki ingestion inference completed', { threadId });
      res.end();
    }
  }),
);

// POST /api/v1/wiki/chat/:threadId/hitl
wikiRouter.post(
  '/chat/:threadId/hitl',
  asyncRoute(async (req, res) => {
    const { threadId } = req.params as { threadId: string };
    const { promptId, answer, provider, model } = req.body as {
      promptId?: string;
      answer?: string;
      provider?: string;
      model?: string;
    };

    if (!threadId || answer === undefined || !promptId) {
      res.status(400).json({ error: 'threadId, promptId, and answer are required' });
      return;
    }

    setSseHeaders(res);
    const stopKeepalive = startSseKeepalive(res);
    const startedAt = Date.now();

    try {
      await resumeWikiChatToSse(res, threadId, promptId, answer, startedAt, provider, model);
    } catch (err) {
      req.logger.error('Wiki HITL resume error', { err: serializeError(err) });
      const errorCategory = err instanceof ClassifiedTurnError ? err.category : undefined;
      writeSseEvent(toSink(res), {
        type: 'stream_error',
        error: String(err),
        ...(errorCategory ? { errorCategory } : {}),
      });
    } finally {
      stopKeepalive();
      res.end();
    }
  }),
);

// POST /api/v1/wiki/chat/:threadId/stop — explicit cancel, see
// docs/superpowers/specs/2026-09-21-interactive-chat-cancel-design.md.
// Plain JSON endpoint, not SSE: the turn it targets is a separate,
// already-open request/response; this one just aborts it and returns.
wikiRouter.post('/chat/:threadId/stop', (req, res) => {
  const { threadId } = req.params as { threadId: string };
  const { status, body } = stopTurnResponse(threadId);
  res.status(status).json(body);
});

// POST /api/v1/wiki/chat/:threadId/retry
wikiRouter.post(
  '/chat/:threadId/retry',
  asyncRoute(async (req, res) => {
    const { threadId } = req.params as { threadId: string };
    const { provider, model } = req.body as {
      provider?: string;
      model?: string;
    };

    if (!threadId) {
      res.status(400).json({ error: 'threadId is required' });
      return;
    }

    if (!getThreadStore().resolveRetryTarget(threadId)) {
      res.status(400).json({ error: 'Thread has no retryable (failed) turn' });
      return;
    }

    setSseHeaders(res);
    const stopKeepalive = startSseKeepalive(res);
    const startedAt = Date.now();

    try {
      await retryWikiChatToSse(res, threadId, startedAt, provider, model);
    } catch (err) {
      req.logger.error('Wiki retry stream error', { err: serializeError(err) });
      const errorCategory = err instanceof ClassifiedTurnError ? err.category : undefined;
      writeSseEvent(toSink(res), {
        type: 'stream_error',
        error: String(err),
        ...(errorCategory ? { errorCategory } : {}),
      });
    } finally {
      stopKeepalive();
      res.end();
    }
  }),
);

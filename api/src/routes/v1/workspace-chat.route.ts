import { Router } from 'express';
import { startSseKeepalive } from './sse-keepalive.js';
import type { Request, Response } from 'express';
import type { UserMessageWikiReference } from '@tkottke90/llm-common-types/chat';
import {
  streamWorkspaceChatToSse,
  resumeWorkspaceChatToSse,
  retryWorkspaceChatToSse,
  buildWorkspaceContext,
} from '../../agents/workspace-chat-stream-handler.js';
import { writeSseEvent, ClassifiedTurnError } from '../../agents/stream-handler.js';
import {
  stopTurnResponse,
  getActiveSseWriter,
  type SseWriter,
} from '../../agents/active-sse-writer.js';
import { maybeSummarizeWorkspace } from '../../agents/workspace-summarizer.js';
import { getWorkspaceChatAgent } from '../../agents/chat-agent.js';
import { createProvider } from '../../services/provider-factory.js';
import { getWorkspaceStore, type Workspace } from '../../services/workspace-store.js';
import { getThreadStore } from '../../services/thread-store.js';
import { getWakeupStore } from '../../services/wakeup-store.js';
import { getWakeupRegistry } from '../../services/wakeup-registry.js';
import { getWorkspaceChatThreadHandler, replaceThreadHandler } from './workspace-chat.handlers.js';
import { respondIfTaskPrompt } from './task-prompt-answer.js';
import { serializeError } from '../../config/logger.js';
import { asyncRoute } from './async-route.js';

// Mounted at workspacesRouter.use('/:id/chat', workspaceChatRouter) — :id is
// defined on the parent router, so this one needs mergeParams to see it.
export const workspaceChatRouter = Router({ mergeParams: true });

function setSseHeaders(res: Response): void {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
}

// Adapts a raw Express Response into the SseWriter shape writeSseEvent()
// now expects — used only for this route's own catch-block error events.
function toSink(res: Response): SseWriter {
  return (event) => res.write(`data: ${JSON.stringify(event)}\n\n`);
}

// Resolves the workspace for :id and confirms :threadId is (or can become)
// its one chat thread. Returns null and has already written an error
// response when resolution fails.
function resolveWorkspaceForThread(req: Request, res: Response) {
  const { id, threadId } = req.params as { id: string; threadId: string };
  const workspace = getWorkspaceStore().getWorkspace(id);
  if (!workspace) {
    res.status(404).json({ error: `Workspace ${id} not found` });
    return null;
  }
  if (workspace.threadId && workspace.threadId !== threadId) {
    res.status(400).json({ error: "threadId does not match this workspace's assigned thread" });
    return null;
  }
  return workspace;
}

workspaceChatRouter.get('/:threadId', (req: Request, res: Response) => {
  const { threadId } = req.params as { threadId: string };
  const workspace = resolveWorkspaceForThread(req, res);
  if (!workspace) return;

  const result = getWorkspaceChatThreadHandler(getThreadStore(), threadId, workspace, {
    isTurnActive: (id) => getActiveSseWriter(id) !== undefined,
  });
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json(result.data);
});

workspaceChatRouter.post(
  '/:threadId',
  asyncRoute(async (req: Request, res: Response) => {
    const { threadId } = req.params as { threadId: string };
    const { content, provider, model, afterAgent, attachmentIds, wikiReferences } = req.body as {
      content?: string;
      provider?: string;
      model?: string;
      afterAgent?: boolean;
      attachmentIds?: string[];
      wikiReferences?: UserMessageWikiReference[];
    };

    if (!content?.trim()) {
      res.status(400).json({ error: 'content is required' });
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

    const workspace = resolveWorkspaceForThread(req, res);
    if (!workspace) return;

    setSseHeaders(res);
    const stopKeepalive = startSseKeepalive(res);
    const startedAt = Date.now();
    try {
      await streamWorkspaceChatToSse(
        res,
        workspace,
        threadId,
        content.trim(),
        startedAt,
        provider,
        model,
        afterAgent,
        attachmentIds,
        wikiReferences,
      );
    } catch (err) {
      req.logger.error('Workspace chat stream error', { err: serializeError(err) });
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
      res.end();
    }
  }),
);

workspaceChatRouter.post(
  '/:threadId/hitl',
  asyncRoute(async (req: Request, res: Response) => {
    const { threadId } = req.params as { threadId: string };
    const { promptId, answer, provider, model, afterAgent } = req.body as {
      promptId?: string;
      answer?: string;
      provider?: string;
      model?: string;
      afterAgent?: boolean;
    };

    if (answer === undefined || !promptId) {
      res.status(400).json({ error: 'promptId and answer are required' });
      return;
    }

    const workspace = resolveWorkspaceForThread(req, res);
    if (!workspace) return;

    // A prompt raised by an automated task run is answered by re-queueing the
    // task, not by resuming an interactive turn — see respondIfTaskPrompt.
    if (respondIfTaskPrompt(req, res, { threadId, promptId, answer })) return;

    setSseHeaders(res);
    const stopKeepalive = startSseKeepalive(res);
    const startedAt = Date.now();
    try {
      await resumeWorkspaceChatToSse(
        res,
        workspace,
        threadId,
        promptId,
        answer,
        startedAt,
        provider,
        model,
        afterAgent,
      );
    } catch (err) {
      req.logger.error('Workspace chat HITL resume error', { err: serializeError(err) });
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

// Explicit cancel — see docs/superpowers/specs/2026-09-21-interactive-chat-cancel-design.md.
// Plain JSON endpoint, not SSE: the turn it targets is a separate,
// already-open request/response; this one just aborts it and returns.
// Resolves the workspace first (matching every other route in this file)
// so a stop request against an unresolvable workspace 404s consistently,
// rather than silently 409ing as if a turn simply weren't running.
workspaceChatRouter.post('/:threadId/stop', (req: Request, res: Response) => {
  const { threadId } = req.params as { threadId: string };
  if (!resolveWorkspaceForThread(req, res)) return;
  const { status, body } = stopTurnResponse(threadId);
  res.status(status).json(body);
});

workspaceChatRouter.post(
  '/:threadId/retry',
  asyncRoute(async (req: Request, res: Response) => {
    const { threadId } = req.params as { threadId: string };
    const { provider, model, afterAgent } = req.body as {
      provider?: string;
      model?: string;
      afterAgent?: boolean;
    };

    const workspace = resolveWorkspaceForThread(req, res);
    if (!workspace) return;

    if (!getThreadStore().resolveRetryTarget(threadId)) {
      res.status(400).json({ error: 'Thread has no retryable (failed) turn' });
      return;
    }

    setSseHeaders(res);
    const stopKeepalive = startSseKeepalive(res);
    const startedAt = Date.now();
    try {
      await retryWorkspaceChatToSse(
        res,
        workspace,
        threadId,
        startedAt,
        provider,
        model,
        afterAgent,
      );
    } catch (err) {
      req.logger.error('Workspace chat retry stream error', { err: serializeError(err) });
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

// On-demand "Summarise" button — plain request/response, not SSE. The
// automatic in-turn path (summarizing_start/summarizing_end) is scoped to
// the live chat stream; this path gives the button its own request cycle
// with a simple loading state on the frontend instead of a second
// concurrent SSE connection per workspace.
workspaceChatRouter.post(
  '/:threadId/summarize',
  asyncRoute(async (req: Request, res: Response) => {
    const workspace = resolveWorkspaceForThread(req, res);
    if (!workspace) return;

    const { provider, model } = req.body as { provider?: string; model?: string };
    const threadStore = getThreadStore();
    const threadMeta = workspace.threadId ? threadStore.getThreadMeta(workspace.threadId) : null;
    const effectiveProvider = provider ?? threadMeta?.provider ?? undefined;
    const effectiveModel = model ?? threadMeta?.model ?? undefined;

    try {
      const workspaceContext = await buildWorkspaceContext(workspace);
      const { agent } = await getWorkspaceChatAgent(
        workspace.id,
        workspaceContext,
        effectiveProvider,
        effectiveModel,
      );

      await maybeSummarizeWorkspace(
        undefined,
        getWorkspaceStore(),
        threadStore,
        workspace,
        agent,
        createProvider(effectiveProvider, effectiveModel),
        effectiveProvider,
        effectiveModel,
        { force: true },
      );
    } catch (err) {
      req.logger.error('Workspace chat on-demand summarize error', { err: serializeError(err) });
      res.status(500).json({ error: 'Failed to summarize workspace chat' });
      return;
    }

    const refreshed = getWorkspaceStore().getWorkspace(workspace.id);
    res.json({
      summaryPath: refreshed?.summaryPath ?? null,
      summarizedAt:
        refreshed?.lastSummarizedMessageId && refreshed.threadId
          ? (threadStore.getMessage(refreshed.threadId, refreshed.lastSummarizedMessageId)
              ?.createdAt ?? null)
          : null,
    });
  }),
);

// "Replace Thread" button — retires the workspace's current thread (a
// final forced summary, then Archive) in favor of a brand-new, blank one,
// so a stuck/obstinate thread can be escaped without losing the ability to
// look back. See docs/superpowers/specs/2026-11-11-workspace-chat-thread-continuity-design.md.
// Plain request/response, same shape as /summarize — not SSE.
workspaceChatRouter.post(
  '/:threadId/replace',
  asyncRoute(async (req: Request, res: Response) => {
    const workspace = resolveWorkspaceForThread(req, res);
    if (!workspace) return;

    const { provider, model } = req.body as { provider?: string; model?: string };
    const threadStore = getThreadStore();
    const threadMeta = workspace.threadId ? threadStore.getThreadMeta(workspace.threadId) : null;
    const effectiveProvider = provider ?? threadMeta?.provider ?? undefined;
    const effectiveModel = model ?? threadMeta?.model ?? undefined;

    const result = await replaceThreadHandler(
      {
        workspaceStore: getWorkspaceStore(),
        threadStore,
        wakeupStore: getWakeupStore(),
        wakeupRegistry: getWakeupRegistry(),
        summarize: async (ws: Workspace, supersededBy: string) => {
          const workspaceContext = await buildWorkspaceContext(ws);
          const { agent } = await getWorkspaceChatAgent(
            ws.id,
            workspaceContext,
            effectiveProvider,
            effectiveModel,
          );
          await maybeSummarizeWorkspace(
            undefined,
            getWorkspaceStore(),
            threadStore,
            ws,
            agent,
            createProvider(effectiveProvider, effectiveModel),
            effectiveProvider,
            effectiveModel,
            { force: true, supersededBy },
          );
        },
      },
      workspace,
    );

    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result.data);
  }),
);

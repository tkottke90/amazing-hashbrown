import { Router } from 'express';
import type { UserMessageWikiReference } from '@tkottke90/llm-common-types/chat';
import { startSseKeepalive } from './sse-keepalive.js';
import {
  streamChatToSse,
  resumeChatToSse,
  retryChatToSse,
  writeSseEvent,
  ClassifiedTurnError,
} from '../../agents/stream-handler.js';
import { stopTurnResponse, type SseWriter } from '../../agents/active-sse-writer.js';
import { getThreadStore } from '../../services/thread-store.js';
import { serializeError } from '../../config/logger.js';
import { respondIfTaskPrompt } from './task-prompt-answer.js';
import { asyncRoute } from './async-route.js';

export const chatRouter = Router();

// An automated task run's thread is a read-only record of what the agent
// did: the only thing a user can do in it is answer the run's own prompts
// (/hitl). A chat message, retry or fork would race the live run on the
// same LangGraph checkpoint. See
// docs/superpowers/specs/2026-09-26-cron-task-triggers-design.md §4.
function rejectIfRunThread(threadId: string, res: import('express').Response): boolean {
  const type = getThreadStore().getThreadMeta(threadId)?.type;
  if (type !== 'task' && type !== 'curation') return false;
  const kind = type === 'task' ? 'Automated run' : 'Curation';
  res.status(409).json({ error: `${kind} threads are read-only` });
  return true;
}

// An Archived Thread (GLOSSARY.md) is read-only: chat, retry, fork, AND
// hitl-answer all reject with 409. Deliberately a separate check from
// rejectIfRunThread above rather than folding into it — a task-run
// thread's own guard exempts /hitl (answering it re-queues the run via
// respondIfTaskPrompt, a different mechanism entirely), but an archived
// thread has no such exemption: resuming a pending prompt would add new
// messages, exactly what "cannot be added to" rules out. See
// docs/adr/0028-archived-threads-reject-hitl-answers-too.md.
function rejectIfArchivedThread(threadId: string, res: import('express').Response): boolean {
  if (!getThreadStore().getThreadMeta(threadId)?.archivedAt) return false;
  res.status(409).json({ error: 'Archived threads are read-only' });
  return true;
}

function setSseHeaders(res: import('express').Response): void {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
}

// Adapts a raw Express Response into the SseWriter shape writeSseEvent()
// now expects — used only for this route's own catch-block error events;
// the happy-path streaming already builds its own sink inside stream-handler.ts.
function toSink(res: import('express').Response): SseWriter {
  return (event) => res.write(`data: ${JSON.stringify(event)}\n\n`);
}

chatRouter.post(
  '/:threadId',
  asyncRoute(async (req, res) => {
    const { threadId } = req.params as { threadId: string };
    const { content, provider, model, afterAgent, attachmentIds, wikiReferences } = req.body as {
      content?: string;
      provider?: string;
      model?: string;
      afterAgent?: boolean;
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
    if (rejectIfRunThread(threadId, res)) return;
    if (rejectIfArchivedThread(threadId, res)) return;

    setSseHeaders(res);
    const stopKeepalive = startSseKeepalive(res);
    const startedAt = Date.now();

    try {
      req.logger.info(`Inference started for thread`, { threadId, provider, model });
      await streamChatToSse(
        res,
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
      req.logger.error('Chat stream error', { err: serializeError(err) });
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
      req.logger.info(`Inference completed for thread`, { threadId });
      res.end();
    }
  }),
);

chatRouter.post(
  '/:threadId/hitl',
  asyncRoute(async (req, res) => {
    const { threadId } = req.params as { threadId: string };
    const { promptId, answer, provider, model, afterAgent } = req.body as {
      promptId?: string;
      answer?: string;
      provider?: string;
      model?: string;
      afterAgent?: boolean;
    };

    if (!threadId || answer === undefined || !promptId) {
      res.status(400).json({ error: 'threadId, promptId, and answer are required' });
      return;
    }

    // An Inbox task run's prompt is answered from its run thread through this
    // route — re-queue the task rather than resuming it as a chat turn.
    if (respondIfTaskPrompt(req, res, { threadId, promptId, answer })) return;
    if (rejectIfArchivedThread(threadId, res)) return;

    setSseHeaders(res);
    const stopKeepalive = startSseKeepalive(res);
    const startedAt = Date.now();

    try {
      await resumeChatToSse(
        res,
        threadId,
        promptId,
        answer,
        startedAt,
        provider,
        model,
        afterAgent,
      );
    } catch (err) {
      req.logger.error('HITL resume error', { err: serializeError(err) });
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
chatRouter.post('/:threadId/stop', (req, res) => {
  const { threadId } = req.params as { threadId: string };
  const { status, body } = stopTurnResponse(threadId);
  res.status(status).json(body);
});

chatRouter.post(
  '/:threadId/retry',
  asyncRoute(async (req, res) => {
    const { threadId } = req.params as { threadId: string };
    const { provider, model, afterAgent } = req.body as {
      provider?: string;
      model?: string;
      afterAgent?: boolean;
    };

    if (!threadId) {
      res.status(400).json({ error: 'threadId is required' });
      return;
    }

    if (rejectIfRunThread(threadId, res)) return;
    if (rejectIfArchivedThread(threadId, res)) return;

    if (!getThreadStore().resolveRetryTarget(threadId)) {
      res.status(400).json({ error: 'Thread has no retryable (failed) turn' });
      return;
    }

    setSseHeaders(res);
    const stopKeepalive = startSseKeepalive(res);
    const startedAt = Date.now();

    try {
      await retryChatToSse(res, threadId, startedAt, provider, model, afterAgent);
    } catch (err) {
      req.logger.error('Retry stream error', { err: serializeError(err) });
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

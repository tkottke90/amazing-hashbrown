import { createMiddleware } from 'langchain';
import { HumanMessage } from '@langchain/core/messages';
import { logger } from '../config/logger.js';
import { classifyTurn, type LeakedToolCall } from './leaked-tool-call.js';

// Thrown when a model writes a tool call as text, is told to issue it properly,
// and does it again. Checked by name, not instanceof, where it is caught — a
// thrown error can get rewrapped and lose its prototype (same reasoning as
// StagnationLimitError / ContextBudgetExceededError). Ends a board Task Run as
// failure_reason 'malformed_tool_call'. See GLOSSARY.md § Task Runs.
export class MalformedToolCallError extends Error {
  constructor(public readonly toolName: string) {
    super(
      `The model wrote a call to "${toolName}" as plain text twice in a row instead of issuing a real tool call.`,
    );
    this.name = 'MalformedToolCallError';
  }
}

function repairNudge(leak: LeakedToolCall): HumanMessage {
  return new HumanMessage({
    content:
      `Your last message wrote a call to \`${leak.toolName}\` out as text, so nothing ran. ` +
      'Issue it now as a real tool call with the same arguments. ' +
      'Do not write tool calls into the message text.',
    // Not the user's own message: keeps the Run Budget window intact (see
    // recursion-guard.middleware.ts isGenuineHumanMessage).
    additional_kwargs: { loopGuardKind: 'tool-call-repair' },
  });
}

// Repairs a Leaked Tool Call inside the model call itself (wrapModelCall adds no
// graph node, so no superstep — ADR-0080's Backstop sizing is unaffected). On a
// leak the model is invoked once more with its own message and a nudge appended
// to THAT call only; the retried response replaces the original, so neither
// the leaked message nor the nudge is written to graph state.
//
// Must be listed after the middleware that filter request.tools (tool access,
// MCP discovery, skill gating): hooks nest in array order, and only a later
// one sees the final bound tool set that "names a bound tool" depends on.
//
// Design: docs/superpowers/specs/2026-12-02-leaked-tool-call-repair-design.md (#479).
export function createLeakedToolCallMiddleware() {
  return createMiddleware({
    name: 'LeakedToolCallMiddleware',
    wrapModelCall: async (request, handler) => {
      const response = await handler(request);
      const bound = new Set(request.tools.map((t) => t.name as string));
      const turn = classifyTurn(response, bound);
      const threadId = request.runtime?.configurable?.thread_id;

      if (turn.kind === 'mixed') {
        // The real calls run; the leaked one silently does not. Counting these
        // is what tells us whether mixed turns need repairing too (design D6).
        logger.warn('leaked-tool-call: leaked markup beside real tool calls, not repaired', {
          threadId,
          toolName: turn.leak.toolName,
          shape: turn.leak.shape,
        });
        return response;
      }
      if (turn.kind !== 'leaked') return response;

      logger.warn('leaked-tool-call: model wrote a tool call as text, re-prompting once', {
        threadId,
        toolName: turn.leak.toolName,
        shape: turn.leak.shape,
      });

      const retried = await handler({
        ...request,
        messages: [...request.messages, response, repairNudge(turn.leak)],
      });

      const retriedTurn = classifyTurn(retried, bound);
      if (retriedTurn.kind === 'leaked') {
        logger.warn('leaked-tool-call: repair failed, ending the run', {
          threadId,
          toolName: retriedTurn.leak.toolName,
        });
        throw new MalformedToolCallError(retriedTurn.leak.toolName);
      }
      return retried;
    },
  });
}

export const leakedToolCallMiddleware = createLeakedToolCallMiddleware();

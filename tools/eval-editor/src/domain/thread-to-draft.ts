import { redactValue, type Redaction } from '@tkottke90/evaluations/redact';
import type { EvalDraft, TurnDraft } from './draft.js';
import { emptyEvalDraft } from './draft.js';
import type { ThreadDetail, ThreadMessage } from './thread-types.js';

// Server-only: imports the redaction library. Turns a thread (raw prod text) into an unsaved eval
// draft for the editor. Redaction is a separate, mandatory step: never show or save the result of
// threadToDraft without passing it through redactThreadDraft.

export class ThreadDraftError extends Error {}

const json = (value: unknown) => JSON.stringify(value ?? null);
const asArgs = (inputs: unknown) =>
  inputs && typeof inputs === 'object' && !Array.isArray(inputs) ? inputs : {};

function toolTurn(m: ThreadMessage): TurnDraft {
  return {
    kind: 'tool',
    text: '',
    tool: m.toolName ?? '',
    args: json(asArgs(m.inputs)),
    result: json(m.outputs),
  };
}

/** Same reading of a thread as the API's eval export: history strictly before the reply is seeded. */
export function threadToDraft(detail: ThreadDetail, seq: number, source: string): EvalDraft {
  const ordered = [...detail.messages].sort((a, b) => a.seq - b.seq);
  const target = ordered.find((m) => m.seq === seq);
  if (!target || target.kind !== 'assistant')
    throw new ThreadDraftError(`Message ${seq} is not an assistant reply in this thread.`);

  const turns: TurnDraft[] = [];
  for (const m of ordered) {
    if (m.seq >= seq) break;
    if (m.kind === 'user')
      turns.push({ kind: 'user', text: m.content ?? '', tool: '', args: '{}', result: 'null' });
    else if (m.kind === 'tool_call') turns.push(toolTurn(m));
  }
  const firstUser = turns.find((t) => t.kind === 'user');
  if (!firstUser) throw new ThreadDraftError('No user message comes before this reply.');

  let tool = '';
  for (const m of ordered) {
    if (m.seq <= seq) continue;
    if (m.kind === 'user') break;
    if (m.kind === 'tool_call' && m.toolName) {
      tool = m.toolName;
      break;
    }
  }

  return {
    ...emptyEvalDraft(),
    id: `thread-${detail.id.slice(0, 8)}-${seq}`,
    name: firstUser.text.replace(/\s+/g, ' ').trim().slice(0, 60),
    originKind: 'thread-export',
    originRef: `${source}/${detail.id}#${seq}`,
    tool,
    turns,
  };
}

export function redactThreadDraft(draft: EvalDraft): { draft: EvalDraft; redactions: Redaction[] } {
  const result = redactValue(draft);
  return { draft: result.value, redactions: result.redactions };
}

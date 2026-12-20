import type { ThreadDetail } from './thread-types.js';
import type { DetectorKind, IndexEntry } from './threads.js';

// Why a thread is worth a look. Detectors run on a fetched thread's messages and the result is
// stored as flags in the index, so they exist only for threads whose detail was fetched.

/** The loop guard's own wording (api/src/agents/loop-guard-choices.ts). */
const LOOP_GUARD_CHOICE = 'Continue working';

/** Identical back-to-back tool calls that count as a loop. A tool-side choice, not read from the API. */
export const LOOP_REPEAT_THRESHOLD = 4;

export const DETECTOR_LABELS: Record<DetectorKind, string> = {
  'retried-reply': 'The assistant reply errored and the user retried it.',
  'model-error': 'An assistant turn ended with an error.',
  'loop-guard': 'The loop guard stopped the agent, or the same tool call repeated.',
  'random-sample': 'Randomly sampled from its model.',
};

export function detectFlags(detail: ThreadDetail): DetectorKind[] {
  const ordered = [...detail.messages].sort((a, b) => a.seq - b.seq);
  const flags = new Set<DetectorKind>();

  for (const m of ordered) {
    if (m.retryOf || (m.kind === 'assistant' && m.superseded)) flags.add('retried-reply');
    if (m.kind === 'assistant' && m.status === 'error') flags.add('model-error');
    if (m.kind === 'hitl_prompt' && m.choices?.includes(LOOP_GUARD_CHOICE)) flags.add('loop-guard');
  }

  let previous = '';
  let run = 0;
  for (const m of ordered.filter((x) => x.kind === 'tool_call')) {
    const signature = `${m.toolName ?? ''}\u0000${JSON.stringify(m.inputs ?? {})}`;
    run = signature === previous ? run + 1 : 1;
    previous = signature;
    if (run >= LOOP_REPEAT_THRESHOLD) flags.add('loop-guard');
  }
  return [...flags];
}

// FNV-1a: small, dependency-free, and stable across runs and machines.
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/**
 * Marks `perModel` threads per model as the random sample. The pick ranks threads by a hash of the
 * seed and the thread id, so it is stable between syncs and a new thread only displaces one if it
 * ranks higher. Threads with no model share one stratum.
 */
export function applyRandomSample(
  entries: IndexEntry[],
  options: { perModel: number; seed: string },
): IndexEntry[] {
  const strata = new Map<string, IndexEntry[]>();
  for (const e of entries) {
    const key = e.model ?? '';
    strata.set(key, [...(strata.get(key) ?? []), e]);
  }
  const picked = new Set<string>();
  for (const group of strata.values()) {
    [...group]
      .sort((a, b) => hash(`${options.seed}:${a.id}`) - hash(`${options.seed}:${b.id}`))
      .slice(0, options.perModel)
      .forEach((e) => picked.add(`${e.source}\u0000${e.id}`));
  }
  return entries.map((e) => {
    const others = e.flags.filter((f) => f !== 'random-sample');
    return picked.has(`${e.source}\u0000${e.id}`)
      ? { ...e, flags: [...others, 'random-sample'] }
      : { ...e, flags: others };
  });
}

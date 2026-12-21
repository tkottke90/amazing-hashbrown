import { z } from 'zod';

// Owns the one running eval subprocess. The child speaks JSON lines on stdout (everything else goes
// to stderr); this module parses them, keeps the history so a page opened late can replay it, and
// turns "exited without saying it finished" into a failed run rather than a hung one.

const RunStatus = z.enum(['complete', 'cancelled', 'failed']);
export type RunStatus = z.infer<typeof RunStatus>;

const ProtocolSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('start'),
    runId: z.string(),
    total: z.number().int().nonnegative(),
    evals: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal('progress'),
    done: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
    evalId: z.string(),
    trial: z.number().int(),
    passed: z.boolean(),
  }),
  z.object({ type: z.literal('finish'), runId: z.string(), status: RunStatus }),
  z.object({ type: z.literal('error'), message: z.string() }),
]);
export type ProtocolMessage = z.infer<typeof ProtocolSchema>;

/** What a page sees: the child's messages, then one `end` once the process is gone. */
export type RunEvent = ProtocolMessage | { type: 'end'; status: RunStatus; message?: string };

/** Garbled or unknown lines return null; the child's stdout is not trusted to be well-formed. */
export function parseProtocolLine(line: string): ProtocolMessage | null {
  const text = line.trim();
  if (!text) return null;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = ProtocolSchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

/** The slice of a child process the manager needs; node's ChildProcess satisfies it. */
export interface RunChild {
  stdout: { on(event: 'data', listener: (chunk: Buffer | string) => void): unknown } | null;
  stderr: { on(event: 'data', listener: (chunk: Buffer | string) => void): unknown } | null;
  on(event: 'exit', listener: (code: number | null, signal: string | null) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  kill(signal?: NodeJS.Signals): boolean;
}

export interface SpawnSpec {
  command: string;
  args: string[];
}

export interface RunRecord {
  runId: string;
  provider: string;
  /** The model the run was asked for; empty when the provider's default was used and unknown. */
  model: string;
  startedAt: string;
  status: 'running' | RunStatus;
  total: number;
  done: number;
  message?: string;
  events: RunEvent[];
}

export interface RunManagerOptions {
  spawn: (spec: SpawnSpec) => RunChild;
  now: () => Date;
  newId: () => string;
}

export type StartResult = { ok: true; run: RunRecord } | { ok: false; active: RunRecord };

const STDERR_TAIL_CHARS = 2000;
const KEEP_RUNS = 20;

export function createRunManager(options: RunManagerOptions) {
  const runs = new Map<string, RunRecord>();
  const children = new Map<string, RunChild>();
  const listeners = new Map<string, Set<(event: RunEvent) => void>>();
  const cancelRequested = new Set<string>();

  const activeRun = () => [...runs.values()].find((r) => r.status === 'running') ?? null;

  function publish(run: RunRecord, event: RunEvent) {
    run.events.push(event);
    for (const listener of listeners.get(run.runId) ?? []) listener(event);
  }

  return {
    newRunId: () => options.newId(),
    active: activeRun,
    get: (runId: string) => runs.get(runId) ?? null,
    /** Newest first. */
    recent: () => [...runs.values()].reverse(),

    start(input: {
      runId: string;
      provider: string;
      model?: string;
      spec: SpawnSpec;
    }): StartResult {
      const existing = activeRun();
      if (existing) return { ok: false, active: existing };

      const run: RunRecord = {
        runId: input.runId,
        provider: input.provider,
        model: input.model ?? '',
        startedAt: options.now().toISOString(),
        status: 'running',
        total: 0,
        done: 0,
        events: [],
      };
      runs.set(run.runId, run);
      while (runs.size > KEEP_RUNS) runs.delete(runs.keys().next().value as string);

      let finished: RunStatus | null = null;
      let errorMessage: string | undefined;
      let stderrTail = '';
      let ended = false;
      const end = (status: RunStatus, message?: string) => {
        if (ended) return;
        ended = true;
        run.status = status;
        if (message) run.message = message;
        children.delete(run.runId);
        publish(run, { type: 'end', status, ...(message ? { message } : {}) });
      };

      let child: RunChild;
      try {
        child = options.spawn(input.spec);
      } catch (error) {
        end('failed', error instanceof Error ? error.message : String(error));
        return { ok: true, run };
      }
      children.set(run.runId, child);

      let pending = '';
      child.stdout?.on('data', (chunk) => {
        pending += chunk.toString();
        const lines = pending.split('\n');
        pending = lines.pop() ?? '';
        for (const line of lines) {
          const message = parseProtocolLine(line);
          if (!message) continue;
          if (message.type === 'start') run.total = message.total;
          if (message.type === 'progress') {
            run.done = message.done;
            run.total = message.total;
          }
          if (message.type === 'finish') finished = message.status;
          if (message.type === 'error') errorMessage = message.message;
          publish(run, message);
        }
      });
      child.stderr?.on('data', (chunk) => {
        stderrTail = (stderrTail + chunk.toString()).slice(-STDERR_TAIL_CHARS);
      });
      child.on('error', (error) => end('failed', error.message));
      child.on('exit', () => {
        if (finished) return end(finished, errorMessage);
        if (cancelRequested.has(run.runId)) return end('cancelled');
        end(
          'failed',
          errorMessage ?? (stderrTail.trim() || 'The runner exited without finishing.'),
        );
      });
      return { ok: true, run };
    },

    /** Replays what already happened, then streams. Returns an unsubscribe function. */
    subscribe(runId: string, listener: (event: RunEvent) => void): (() => void) | null {
      const run = runs.get(runId);
      if (!run) return null;
      for (const event of run.events) listener(event);
      let set = listeners.get(runId);
      if (!set) listeners.set(runId, (set = new Set()));
      set.add(listener);
      return () => set.delete(listener);
    },

    cancel(runId: string): boolean {
      const child = children.get(runId);
      if (!child) return false;
      cancelRequested.add(runId);
      child.kill('SIGTERM');
      return true;
    },

    killAll() {
      for (const child of children.values()) child.kill('SIGTERM');
    },
  };
}

export type RunManager = ReturnType<typeof createRunManager>;

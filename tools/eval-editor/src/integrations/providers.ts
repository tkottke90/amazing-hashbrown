import { z } from 'zod';
import type { ProviderInfo } from '../handlers/run.js';
import type { SpawnSpec } from './run-process.js';

// How the tool learns which providers it may offer: it asks the runner script, which reads the
// harness's own config. Only names and default models come back, never keys or URLs.

/** "npx tsx bin/eval-run.ts" -> command + args. Whitespace-split on purpose: no shell is involved. */
export function parseRunnerCommand(value: string | undefined, fallback: SpawnSpec): SpawnSpec {
  const parts = (value ?? '').trim().split(/\s+/).filter(Boolean);
  const [command, ...args] = parts;
  return command ? { command, args } : fallback;
}

const ProvidersSchema = z.array(
  z.object({
    name: z.string().min(1),
    defaultModel: z.string(),
    models: z.array(z.string()).default([]),
  }),
);

/** The runner prints one JSON array line; anything printed before it is ignored. */
export function parseProviderList(stdout: string): ProviderInfo[] {
  const lines = stdout
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const last = lines[lines.length - 1];
  if (!last) throw new Error('The runner printed no provider list.');
  let json: unknown;
  try {
    json = JSON.parse(last);
  } catch {
    throw new Error('The runner printed something that is not a provider list.');
  }
  const parsed = ProvidersSchema.safeParse(json);
  if (!parsed.success) throw new Error('The runner printed something that is not a provider list.');
  // The default model is always selectable, even from a runner that does not list models.
  return parsed.data.map((p) => ({
    ...p,
    models:
      p.defaultModel && !p.models.includes(p.defaultModel)
        ? [p.defaultModel, ...p.models]
        : p.models,
  }));
}

export interface ProviderListerOptions {
  runner: SpawnSpec;
  /** Runs a command and resolves with its stdout; rejects on a non-zero exit. */
  exec: (spec: SpawnSpec) => Promise<string>;
  now: () => number;
  ttlMs?: number;
}

/** Starting the runner takes seconds, so a good answer is reused briefly. Failures are not cached. */
export function createProviderLister(
  options: ProviderListerOptions,
): () => Promise<ProviderInfo[]> {
  const ttl = options.ttlMs ?? 60_000;
  let cached: { at: number; providers: ProviderInfo[] } | null = null;
  return async () => {
    if (cached && options.now() - cached.at < ttl) return cached.providers;
    const stdout = await options.exec({
      command: options.runner.command,
      args: [...options.runner.args, '--list-providers'],
    });
    const providers = parseProviderList(stdout);
    cached = { at: options.now(), providers };
    return providers;
  };
}

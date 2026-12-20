import { createHash } from 'node:crypto';
import { evalToYaml } from './serialize.js';
import type { Eval } from './schemas.js';

// Server-only (uses node:crypto) — keep it out of the client bundle graph.
// Fingerprints what the eval tests. The capability assignment is excluded: moving an eval between
// capabilities does not change what it checks, so it must not make its validation stale.
export function contentHash(ev: Eval): string {
  const withoutCapability: Eval = { ...ev };
  delete withoutCapability.capability;
  return createHash('sha256').update(evalToYaml(withoutCapability)).digest('hex').slice(0, 16);
}

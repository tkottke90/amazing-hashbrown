import { createStore, type Store } from '../domain/store.js';
import { createMemoryFs } from './memory-fs.js';
import type { Capability, Eval } from '../domain/schemas.js';

// A real store over an in-memory filesystem, pre-loaded with the given data.
export async function seedStore(
  data: { capabilities?: Capability[]; evals?: Eval[]; files?: Record<string, string> } = {},
): Promise<Store & { fs: ReturnType<typeof createMemoryFs> }> {
  const fs = createMemoryFs(data.files ?? {});
  const store = createStore(fs, '/data');
  await store.ensureDataDir();
  if (data.capabilities) await store.saveCapabilities(data.capabilities);
  for (const ev of data.evals ?? []) await store.writeEval(ev);
  return Object.assign(store, { fs });
}

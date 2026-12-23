// Wiring for wiki curation: the app's own stores, registry and broadcast.
import { createCurationInvoker } from '../agents/curation-model.js';
import { broadcast } from './broadcast.js';
import { getCurationStore } from './curation-store.js';
import { getThreadStore } from './thread-store.js';
import { getWikiRegistry } from './wiki.js';
import { isWikiDomainArchived } from './wiki-archive-guard.js';
import { getWorkspaceStore } from './workspace-store.js';
import type { CurationDeps } from '../routes/v1/curation.handlers.js';

export async function getCurationDeps(): Promise<CurationDeps> {
  return {
    store: getCurationStore(),
    threads: getThreadStore(),
    registry: await getWikiRegistry(),
    isArchived: (wikiId) => isWikiDomainArchived(wikiId, getWorkspaceStore()),
    broadcast,
    createInvoker: createCurationInvoker,
  };
}

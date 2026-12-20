import express, { type ErrorRequestHandler, type Express } from 'express';
import { fileURLToPath } from 'node:url';
import { relative, resolve } from 'node:path';
import { createStore, StoreError, type Store } from './domain/store.js';
import { nodeFileSystem } from './domain/fs.js';
import { checkLocalRequest } from './handlers/local-guard.js';
import { configureViews } from './views.js';
import { capabilityRoutes } from './routes/capabilities.js';
import { evalRoutes } from './routes/evals.js';
import { importRoutes } from './routes/import.js';
import { createThreadCache } from './domain/thread-cache.js';
import { createImportService, type ImportService } from './handlers/import.js';

const TOOL_DIR = fileURLToPath(new URL('..', import.meta.url));

export interface AppOptions {
  store: Store;
  port: number;
  dataDir: string;
  publicDir?: string;
  imports: ImportService;
}

export function createApp({
  store,
  port,
  dataDir,
  imports,
  publicDir = resolve(TOOL_DIR, 'public'),
}: AppOptions): Express {
  const app = express();
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    const result = checkLocalRequest({
      method: req.method,
      host: req.headers.host,
      origin: req.headers.origin,
      port,
    });
    if (result.ok) return next();
    res.status(403).type('text/plain').send(result.reason);
  });

  configureViews(app);
  app.locals['dataDir'] = relative(process.cwd(), dataDir) || dataDir;
  app.use(express.static(publicDir));

  app.get('/', (_req, res) => res.redirect('/capabilities'));
  app.use(capabilityRoutes(store));
  app.use(evalRoutes(store, imports));
  app.use(importRoutes(imports));

  app.use((_req, res) => {
    res.status(404).render('error', {
      title: 'Not found',
      section: '',
      message: 'There is nothing at this address.',
    });
  });

  const onError: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
    const message = error instanceof Error ? error.message : 'Unexpected error';
    // A bad id is the caller's mistake; anything else is ours. Never send a stack to the page.
    res
      .status(error instanceof StoreError ? 400 : 500)
      .render('error', { title: 'Something went wrong', section: '', message });
  };
  app.use(onError);
  return app;
}

async function main(): Promise<void> {
  const port = Number(process.env['EVAL_EDITOR_PORT'] ?? 4310);
  const dataDir = resolve(process.env['EVAL_EDITOR_DATA_DIR'] ?? resolve(TOOL_DIR, 'data'));
  const store = createStore(nodeFileSystem, dataDir);
  await store.ensureDataDir();
  // 127.0.0.1, not 0.0.0.0: this tool writes files and has no login.
  // The thread index is a local cache (gitignored), never part of data/.
  const cacheDir = resolve(process.env['EVAL_EDITOR_CACHE_DIR'] ?? resolve(TOOL_DIR, '.cache'));
  const imports = createImportService({
    cache: createThreadCache(nodeFileSystem, resolve(cacheDir, 'threads.js')),
    fetch: globalThis.fetch,
  });
  createApp({ store, port, dataDir, imports }).listen(port, '127.0.0.1', () => {
    console.log(`Eval editor: http://localhost:${port}  (data: ${dataDir})`);
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}

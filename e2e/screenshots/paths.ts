import os from 'node:os';
import path from 'node:path';

// The throwaway CONFIG_DIR the screenshot API runs against. Shared by the Playwright config (which
// starts the API with it) and capture.spec.ts (which checks the API really is using it).
export const SCRATCH_CONFIG_DIR = path.join(os.tmpdir(), 'hashbrown-docs-screenshots');

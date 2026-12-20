import { dirname } from 'node:path';
import type { FileSystem } from './fs.js';
import { emptyCache, ThreadCacheSchema, type ThreadCache } from './threads.js';

const PREFIX = 'export default ';

export interface LoadedCache {
  cache: ThreadCache;
  /** True when an unreadable file was moved aside to `<path>.bad` and the cache started empty. */
  recovered: boolean;
}

/**
 * Reads and writes `.cache/threads.js`. The file is a JS module (`export default <json>;`) so it can
 * be imported by hand, but it is parsed as JSON here: nothing in it is ever evaluated.
 */
export function createThreadCache(fs: FileSystem, path: string) {
  return {
    async load(): Promise<LoadedCache> {
      let text: string;
      try {
        text = await fs.readFile(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT')
          return { cache: emptyCache(), recovered: false };
        throw error;
      }
      const parsed = parse(text);
      if (parsed) return { cache: parsed, recovered: false };
      await fs.writeFile(`${path}.bad`, text);
      await fs.rm(path);
      return { cache: emptyCache(), recovered: true };
    },

    async save(cache: ThreadCache): Promise<void> {
      await fs.mkdir(dirname(path));
      const temp = `${path}.tmp`;
      await fs.writeFile(temp, `${PREFIX}${JSON.stringify(cache, null, 2)};\n`);
      try {
        await fs.rename(temp, path);
      } catch (error) {
        await fs.rm(temp);
        throw error;
      }
    },
  };
}

function parse(text: string): ThreadCache | null {
  if (!text.startsWith(PREFIX)) return null;
  try {
    const json: unknown = JSON.parse(text.slice(PREFIX.length).replace(/;\s*$/, ''));
    const result = ThreadCacheSchema.safeParse(json);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

import type { FileSystem } from '../domain/fs.js';

export interface MemoryFs extends FileSystem {
  files: Map<string, string>;
  dirs: Set<string>;
  /** Every method name invoked, in order, so tests can assert nothing was touched. */
  calls: string[];
  /** Make the next call to `method` reject once. */
  failNext(method: keyof FileSystem): void;
}

function enoent(path: string): NodeJS.ErrnoException {
  const error = new Error(`ENOENT: no such file or directory, '${path}'`) as NodeJS.ErrnoException;
  error.code = 'ENOENT';
  return error;
}

const parent = (path: string) => path.slice(0, Math.max(path.lastIndexOf('/'), 0)) || '/';

export function createMemoryFs(seed: Record<string, string> = {}): MemoryFs {
  const files = new Map(Object.entries(seed));
  const dirs = new Set<string>();
  const calls: string[] = [];
  const failures = new Set<string>();
  const enter = (method: string) => {
    calls.push(method);
    if (failures.delete(method)) throw new Error(`injected ${method} failure`);
  };
  for (const path of files.keys()) {
    for (let dir = parent(path); dir !== '/' && !dirs.has(dir); dir = parent(dir)) dirs.add(dir);
  }
  return {
    files,
    dirs,
    calls,
    failNext: (method) => void failures.add(method),
    async readFile(path) {
      enter('readFile');
      const data = files.get(path);
      if (data === undefined) throw enoent(path);
      return data;
    },
    async writeFile(path, data) {
      enter('writeFile');
      files.set(path, data);
    },
    async rename(from, to) {
      enter('rename');
      const data = files.get(from);
      if (data === undefined) throw enoent(from);
      files.delete(from);
      files.set(to, data);
    },
    async readdir(path) {
      enter('readdir');
      if (!dirs.has(path)) throw enoent(path);
      const names = new Set<string>();
      for (const file of files.keys())
        if (parent(file) === path) names.add(file.slice(path.length + 1));
      for (const dir of dirs) if (parent(dir) === path) names.add(dir.slice(path.length + 1));
      return [...names].sort();
    },
    async mkdir(path) {
      enter('mkdir');
      for (let dir = path; dir !== '/' && !dirs.has(dir); dir = parent(dir)) dirs.add(dir);
    },
    async rm(path) {
      enter('rm');
      files.delete(path);
    },
  };
}

import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';

// The slice of the filesystem the store needs. Unit tests inject an in-memory fake; the real
// implementation below is thin wiring covered by the e2e spec.
export interface FileSystem {
  /** Rejects with code ENOENT when the file does not exist. */
  readFile(path: string): Promise<string>;
  writeFile(path: string, data: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  /** File and folder names directly inside `path`. Rejects with code ENOENT when it does not exist. */
  readdir(path: string): Promise<string[]>;
  /** Recursive, like `mkdir -p`. */
  mkdir(path: string): Promise<void>;
  /** Succeeds when the file is already gone. */
  rm(path: string): Promise<void>;
}

export const nodeFileSystem: FileSystem = {
  readFile: (path) => readFile(path, 'utf8'),
  writeFile: (path, data) => writeFile(path, data, 'utf8'),
  rename,
  readdir,
  mkdir: async (path) => {
    await mkdir(path, { recursive: true });
  },
  rm: (path) => rm(path, { force: true }),
};

import { join } from 'node:path';
import { parse } from 'yaml';
import type { FileSystem } from './fs.js';
import {
  isValidId,
  parseCapabilities,
  parseEval,
  parseReport,
  parseValidation,
  type Capability,
  type Eval,
  type Report,
  type ValidationFile,
} from './schemas.js';
import { capabilitiesToYaml, evalToYaml, reportToYaml } from './serialize.js';

export class StoreError extends Error {}

export type EvalEntry =
  | { state: 'ok'; id: string; eval: Eval }
  | { state: 'invalid'; id: string; file: string; message: string };

export type EvalFile =
  | { state: 'missing' }
  | { state: 'ok'; eval: Eval }
  | { state: 'invalid'; message: string; raw: unknown; text: string };

export interface Store {
  ensureDataDir(): Promise<void>;
  loadCapabilities(): Promise<Capability[]>;
  saveCapabilities(capabilities: Capability[]): Promise<void>;
  listEvals(): Promise<EvalEntry[]>;
  readEval(id: string): Promise<EvalFile>;
  writeEval(ev: Eval): Promise<void>;
  deleteEval(id: string): Promise<void>;
  listReports(): Promise<Report[]>;
  /** Atomic; the run id becomes the file name, so it must be a valid id. */
  writeReport(report: Report): Promise<void>;
  readValidation(): Promise<ValidationFile>;
}

const isNotFound = (error: unknown) =>
  (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';
const formatErrors = (errors: Record<string, string>) =>
  Object.entries(errors)
    .map(([path, message]) => (path ? `${path}: ${message}` : message))
    .join('; ');

function assertId(id: string): void {
  // Ids become file names. Checking before any path is built is what stops "../" escaping data/evals.
  if (!isValidId(id)) throw new StoreError(`Invalid id ${JSON.stringify(id)}`);
}

export function createStore(fs: FileSystem, dataDir: string): Store {
  const capabilitiesPath = join(dataDir, 'capabilities.yaml');
  const evalsDir = join(dataDir, 'evals');
  const reportsDir = join(dataDir, 'reports');
  const validationPath = join(dataDir, 'validation.yaml');

  async function atomicWrite(path: string, data: string): Promise<void> {
    const temp = join(join(path, '..'), `.${path.slice(path.lastIndexOf('/') + 1)}.tmp`);
    await fs.writeFile(temp, data);
    try {
      await fs.rename(temp, path);
    } catch (error) {
      await fs.rm(temp);
      throw error;
    }
  }

  async function readOptional(path: string): Promise<string | null> {
    try {
      return await fs.readFile(path);
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  async function listYaml(dir: string): Promise<string[]> {
    try {
      return (await fs.readdir(dir))
        .filter((n) => n.endsWith('.yaml') && !n.startsWith('.'))
        .sort();
    } catch (error) {
      if (isNotFound(error)) return [];
      throw error;
    }
  }

  function readEvalText(text: string, id: string): EvalFile {
    let raw: unknown;
    try {
      raw = parse(text);
    } catch (error) {
      return {
        state: 'invalid',
        message: `Not valid YAML: ${(error as Error).message.split('\n')[0]}`,
        raw: null,
        text,
      };
    }
    const result = parseEval(raw);
    if (!result.ok) return { state: 'invalid', message: formatErrors(result.errors), raw, text };
    if (result.value.id !== id) {
      return {
        state: 'invalid',
        message: `id "${result.value.id}" does not match the file name "${id}.yaml"`,
        raw,
        text,
      };
    }
    return { state: 'ok', eval: result.value };
  }

  return {
    async ensureDataDir() {
      await fs.mkdir(evalsDir);
      await fs.mkdir(reportsDir);
      if ((await readOptional(capabilitiesPath)) === null) {
        await atomicWrite(capabilitiesPath, capabilitiesToYaml([]));
      }
    },

    async loadCapabilities() {
      const text = await readOptional(capabilitiesPath);
      if (text === null) return [];
      let raw: unknown;
      try {
        raw = parse(text);
      } catch (error) {
        throw new StoreError(
          `capabilities.yaml is not valid YAML: ${(error as Error).message.split('\n')[0]}`,
        );
      }
      const result = parseCapabilities(raw);
      if (!result.ok)
        throw new StoreError(`capabilities.yaml is invalid: ${formatErrors(result.errors)}`);
      return result.value.capabilities;
    },

    async saveCapabilities(capabilities) {
      const result = parseCapabilities({ capabilities });
      if (!result.ok)
        throw new StoreError(
          `Refusing to save invalid capabilities: ${formatErrors(result.errors)}`,
        );
      await atomicWrite(capabilitiesPath, capabilitiesToYaml(result.value.capabilities));
    },

    async listEvals() {
      const entries: EvalEntry[] = [];
      for (const file of await listYaml(evalsDir)) {
        const id = file.slice(0, -'.yaml'.length);
        if (!isValidId(id)) {
          entries.push({ state: 'invalid', id, file, message: 'File name is not a valid id' });
          continue;
        }
        const text = await fs.readFile(join(evalsDir, file));
        const parsed = readEvalText(text, id);
        entries.push(
          parsed.state === 'ok'
            ? { state: 'ok', id, eval: parsed.eval }
            : {
                state: 'invalid',
                id,
                file,
                message: parsed.state === 'invalid' ? parsed.message : '',
              },
        );
      }
      return entries;
    },

    async readEval(id) {
      assertId(id);
      const text = await readOptional(join(evalsDir, `${id}.yaml`));
      return text === null ? { state: 'missing' } : readEvalText(text, id);
    },

    async writeEval(ev) {
      const result = parseEval(ev);
      if (!result.ok)
        throw new StoreError(`Refusing to save invalid eval: ${formatErrors(result.errors)}`);
      assertId(result.value.id);
      await atomicWrite(join(evalsDir, `${result.value.id}.yaml`), evalToYaml(result.value));
    },

    async deleteEval(id) {
      assertId(id);
      await fs.rm(join(evalsDir, `${id}.yaml`));
    },

    async listReports() {
      const reports: Report[] = [];
      for (const file of await listYaml(reportsDir)) {
        try {
          const result = parseReport(parse(await fs.readFile(join(reportsDir, file))));
          if (result.ok) reports.push(result.value);
        } catch {
          // An unreadable report must not hide the others.
        }
      }
      return reports.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    },

    async writeReport(report) {
      const result = parseReport(report);
      if (!result.ok)
        throw new StoreError(`Refusing to save invalid report: ${formatErrors(result.errors)}`);
      assertId(result.value.runId);
      await fs.mkdir(reportsDir);
      await atomicWrite(join(reportsDir, `${result.value.runId}.yaml`), reportToYaml(result.value));
    },

    async readValidation() {
      const text = await readOptional(validationPath);
      if (text === null) return { evals: {} };
      try {
        const result = parseValidation(parse(text));
        return result.ok ? result.value : { evals: {} };
      } catch {
        return { evals: {} };
      }
    },
  };
}

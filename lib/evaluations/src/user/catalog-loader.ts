import { parse } from 'yaml';
import { readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { z } from 'zod';
import { ScenarioSchema, validateScenarioTurns, type Scenario } from '../schemas.js';
import { CAPABILITY_IDS, type CapabilityId } from './catalog-values.js';
import type { CapabilityCatalog } from './report.js';

const BuiltInEvaluationFileSchema = z.object({
  evaluation: z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    purpose: z.string().min(1),
    // Exactly one Capability per Evaluation (spec 4): a single value, not a list.
    capability: z.enum(CAPABILITY_IDS),
  }),
  scenarios: z.array(ScenarioSchema).min(1),
});

export interface BuiltInEvaluation {
  id: string;
  name: string;
  purpose: string;
  capability: CapabilityId;
  scenarios: Scenario[];
}

export interface BuiltInCatalog {
  /** Contents of the CATALOG_VERSION file. */
  version: string;
  evaluations: BuiltInEvaluation[];
}

const VERSION_FILE = 'CATALOG_VERSION';

// Loads and validates evaluations/builtin at boot. A bad file fails loudly: a
// silently dropped Evaluation would change Verdicts without anyone noticing.
export async function loadBuiltInCatalog(dir: string): Promise<BuiltInCatalog> {
  const versionPath = join(dir, VERSION_FILE);
  if (!existsSync(versionPath)) throw new Error(`Built-In catalog is missing ${versionPath}`);
  const version = (await readFile(versionPath, 'utf-8')).trim();
  if (!version) throw new Error(`${versionPath} is empty`);

  const files = (await readdir(dir)).filter((f) => ['.yaml', '.yml'].includes(extname(f))).sort();
  const evaluations: BuiltInEvaluation[] = [];
  const seen = new Set<string>();
  for (const file of files) {
    const path = join(dir, file);
    let parsed: unknown;
    try {
      parsed = parse(await readFile(path, 'utf-8'));
    } catch (err) {
      throw new Error(`Failed to parse YAML in ${path}: ${String(err)}`);
    }
    const result = BuiltInEvaluationFileSchema.safeParse(parsed);
    if (!result.success) {
      const issues = result.error.issues
        .map((i) => `  ${i.path.join('.')}: ${i.message}`)
        .join('\n');
      throw new Error(`Invalid built-in evaluation in ${path}:\n${issues}`);
    }
    const { evaluation, scenarios } = result.data;
    if (seen.has(evaluation.id))
      throw new Error(`Duplicate built-in evaluation id "${evaluation.id}" in ${path}`);
    seen.add(evaluation.id);
    const ids = new Set<string>();
    for (const s of scenarios) {
      if (ids.has(s.id)) throw new Error(`Duplicate scenario id "${s.id}" in ${path}`);
      ids.add(s.id);
      const violation = validateScenarioTurns(s);
      if (violation) throw new Error(`Invalid scenario "${s.id}" in ${path}: ${violation}`);
    }
    evaluations.push({ ...evaluation, scenarios });
  }
  return { version, evaluations };
}

// Which Evaluation ids serve which Capability, in the shape deriveReport wants.
export function capabilityCatalog(catalog: BuiltInCatalog): CapabilityCatalog {
  return Object.fromEntries(
    CAPABILITY_IDS.map((id) => [
      id,
      catalog.evaluations.filter((e) => e.capability === id).map((e) => e.id),
    ]),
  ) as unknown as CapabilityCatalog;
}

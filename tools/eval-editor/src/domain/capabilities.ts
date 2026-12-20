import { isValidId, type Capability, type Eval } from './schemas.js';
import { ID_MESSAGE } from './schemas.js';

// Pure rules about capabilities. Shared by the server and the browser (live health in the editor),
// so keep this free of node imports.

export interface CapabilityState {
  capabilities: Capability[];
  evals: Eval[];
}

/** Ids that already depend on `id`, directly or not, plus `id` itself: choosing any would loop. */
export function blockedDependencies(capabilities: Capability[], id: string): Set<string> {
  const blocked = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const c of capabilities) {
      if (!blocked.has(c.id) && c.dependsOn.some((dep) => blocked.has(dep))) {
        blocked.add(c.id);
        grew = true;
      }
    }
  }
  return blocked;
}

export function wouldCreateCycle(
  capabilities: Capability[],
  id: string,
  dependsOn: string[],
): boolean {
  const blocked = blockedDependencies(capabilities, id);
  return dependsOn.some((dep) => blocked.has(dep));
}

export type RenameResult =
  | { ok: true; capabilities: Capability[]; evals: Eval[]; changedEvalIds: string[] }
  | { ok: false; error: string };

export function renameCapability(
  state: CapabilityState,
  oldId: string,
  newId: string,
): RenameResult {
  if (!state.capabilities.some((c) => c.id === oldId))
    return { ok: false, error: `No capability "${oldId}"` };
  if (oldId === newId) {
    return { ok: true, capabilities: state.capabilities, evals: state.evals, changedEvalIds: [] };
  }
  if (!isValidId(newId)) return { ok: false, error: `"${newId}" is not a valid id. ${ID_MESSAGE}` };
  if (state.capabilities.some((c) => c.id === newId)) {
    return { ok: false, error: `A capability with id "${newId}" already exists` };
  }
  const changedEvalIds: string[] = [];
  return {
    ok: true,
    capabilities: state.capabilities.map((c) => ({
      ...c,
      id: c.id === oldId ? newId : c.id,
      dependsOn: c.dependsOn.map((dep) => (dep === oldId ? newId : dep)),
    })),
    evals: state.evals.map((e) => {
      if (e.capability !== oldId) return e;
      changedEvalIds.push(e.id);
      return { ...e, capability: newId };
    }),
    changedEvalIds,
  };
}

export type DeleteCheck = { ok: true } | { ok: false; evalIds: string[]; dependents: string[] };

export function canDelete(state: CapabilityState, id: string): DeleteCheck {
  const evalIds = state.evals.filter((e) => e.capability === id).map((e) => e.id);
  const dependents = state.capabilities.filter((c) => c.dependsOn.includes(id)).map((c) => c.id);
  return evalIds.length || dependents.length ? { ok: false, evalIds, dependents } : { ok: true };
}

export interface CapabilityCoverage {
  total: number;
  shouldCall: number;
  shouldNotCall: number;
}

export function coverage(
  capabilities: Capability[],
  evals: Eval[],
): { byCapability: Record<string, CapabilityCoverage>; unassigned: number } {
  const byCapability: Record<string, CapabilityCoverage> = {};
  for (const c of capabilities) byCapability[c.id] = { total: 0, shouldCall: 0, shouldNotCall: 0 };
  let unassigned = 0;
  for (const e of evals) {
    const bucket = e.capability ? byCapability[e.capability] : undefined;
    if (!bucket) {
      unassigned++;
      continue;
    }
    bucket.total++;
    if (e.expect.shouldCall) bucket.shouldCall++;
    else bucket.shouldNotCall++;
  }
  return { byCapability, unassigned };
}

export type Level = 'good' | 'warn' | 'crit';
export interface HealthCheck {
  level: Level;
  message: string;
}
export interface Health {
  status: Level;
  checks: HealthCheck[];
}
export type EvalValidation = 'valid' | 'suspect' | 'stale' | 'not-validated';

const RANK: Record<Level, number> = { good: 0, warn: 1, crit: 2 };

/**
 * `validation` maps eval id -> status. The browser has no way to compute it (it needs a content
 * hash), so the live editor omits it and the check is simply not shown there.
 */
export function capabilityHealth(
  capability: Capability,
  assigned: Eval[],
  validation?: Record<string, EvalValidation>,
): Health {
  const checks: HealthCheck[] = [];
  const shortLevel: Level = capability.required ? 'crit' : 'warn';

  checks.push(
    assigned.length >= capability.minScenarios
      ? { level: 'good', message: `${assigned.length} evals (needs ≥ ${capability.minScenarios})` }
      : {
          level: shortLevel,
          message: `${assigned.length} evals, needs ≥ ${capability.minScenarios}`,
        },
  );

  if (capability.minShouldNotCall > 0) {
    const negatives = assigned.filter((e) => !e.expect.shouldCall).length;
    checks.push(
      negatives >= capability.minShouldNotCall
        ? {
            level: 'good',
            message: `${negatives} should-not-call (needs ≥ ${capability.minShouldNotCall})`,
          }
        : {
            level: 'crit',
            message: `${negatives} should-not-call, needs ≥ ${capability.minShouldNotCall}: one-sided sets reward over-triggering`,
          },
    );
  }

  if (validation) {
    const unvalidated = assigned.filter(
      (e) => (validation[e.id] ?? 'not-validated') !== 'valid',
    ).length;
    checks.push(
      unvalidated === 0
        ? { level: 'good', message: 'All evals validated by the reference' }
        : { level: 'warn', message: `${unvalidated} of ${assigned.length} evals not validated` },
    );
  }

  checks.push(
    capability.meaning.trim()
      ? { level: 'good', message: 'User-facing meaning written' }
      : { level: 'warn', message: 'No user-facing meaning written' },
  );

  if (capability.required && capability.threshold < 100) {
    checks.push({
      level: 'warn',
      message: 'Required capabilities normally need every trial to pass (100%)',
    });
  }

  const status = checks.reduce<Level>(
    (worst, c) => (RANK[c.level] > RANK[worst] ? c.level : worst),
    'good',
  );
  return { status, checks };
}

/** Crude on purpose: the capability whose evals most often use the same tool. Always shown as a suggestion. */
export function suggestCapability(
  target: Eval,
  capabilities: Capability[],
  evals: Eval[],
): string | null {
  const known = new Set(capabilities.map((c) => c.id));
  const counts = new Map<string, number>();
  for (const e of evals) {
    if (e.id === target.id || !e.capability || !known.has(e.capability)) continue;
    if (e.expect.tool !== target.expect.tool) continue;
    counts.set(e.capability, (counts.get(e.capability) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [id, count] of [...counts].sort(([a], [b]) => a.localeCompare(b))) {
    if (count > bestCount) {
      best = id;
      bestCount = count;
    }
  }
  return best;
}

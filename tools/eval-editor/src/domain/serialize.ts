import { stringify } from 'yaml';
import type { Capability, Eval } from './schemas.js';

// Shared by the server (what gets written) and the browser (the live preview), so the preview is
// exactly what is saved. No folding (lineWidth 0) keeps long purposes on one line for clean diffs.
const OPTIONS = { lineWidth: 0 } as const;

export function evalToYaml(ev: Eval): string {
  const ordered: Record<string, unknown> = {
    id: ev.id,
    name: ev.name,
    purpose: ev.purpose,
    ...(ev.capability ? { capability: ev.capability } : {}),
    origin: { kind: ev.origin.kind, ref: ev.origin.ref },
    input: ev.input.map((turn) =>
      turn.kind === 'user'
        ? { kind: 'user', text: turn.text }
        : { kind: 'tool', tool: turn.tool, args: turn.args, result: turn.result ?? null },
    ),
    expect: {
      type: ev.expect.type,
      tool: ev.expect.tool,
      shouldCall: ev.expect.shouldCall,
      argChecks: ev.expect.argChecks.map((check) => ({
        path: check.path,
        match: check.match,
        ...(check.value !== undefined ? { value: check.value } : {}),
      })),
    },
  };
  return stringify(ordered, OPTIONS);
}

export function capabilitiesToYaml(capabilities: Capability[]): string {
  return stringify(
    {
      capabilities: capabilities.map((c) => ({
        id: c.id,
        name: c.name,
        required: c.required,
        description: c.description,
        meaning: c.meaning,
        trials: c.trials,
        threshold: c.threshold,
        minScenarios: c.minScenarios,
        minShouldNotCall: c.minShouldNotCall,
        dependsOn: c.dependsOn,
      })),
    },
    OPTIONS,
  );
}

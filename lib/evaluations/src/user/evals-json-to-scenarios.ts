import { MAX_INLINE_FILE_BYTES } from './catalog-values.js';
import type { SkillCheck, SkillScenarioCase } from './skill-scenario.js';

// Structurally the same as EvalCase in @tkottke90/skills-manager; redeclared for
// the same reason SkillCheck is (this package does not depend on skills-manager).
export interface StoredEvalCase {
  id: number | string;
  prompt: string;
  expected_output: string;
  files?: string[];
  assertions?: string[];
  checks?: SkillCheck[];
}

// What the caller found when it went to read one of a case's files. The reading
// is I/O and belongs to the caller; deciding what to do with the result is not.
export type FileResolution = { kind: 'missing' } | { kind: 'text'; content: string };

export type FileResolver = (path: string) => FileResolution;

export type ConvertedCase =
  | { ok: true; id: string; purpose: string; scenario: SkillScenarioCase }
  | { ok: false; id: string; purpose: string; error: string };

// Spec 11: "converted in memory to Scenarios at Run start: ids become strings
// and a purpose is generated". Deterministic: the same input always gives the
// same output, so the Evaluation Content Hash is stable.
export function evalsJsonToScenarios(
  cases: readonly StoredEvalCase[],
  resolveFile: FileResolver,
  options: { maxFileBytes?: number } = {},
): ConvertedCase[] {
  const maxBytes = options.maxFileBytes ?? MAX_INLINE_FILE_BYTES;
  return cases.map((evalCase) => {
    const id = String(evalCase.id);
    const purpose = generatePurpose(evalCase);
    const inlined = inlineFiles(evalCase.files ?? [], resolveFile, maxBytes);
    if (!inlined.ok) return { ok: false, id, purpose, error: inlined.error };
    return {
      ok: true,
      id,
      purpose,
      scenario: {
        prompt: inlined.text ? `${evalCase.prompt}\n\n${inlined.text}` : evalCase.prompt,
        expectedOutput: evalCase.expected_output,
        statements: evalCase.assertions ?? [],
        checks: evalCase.checks ?? [],
      },
    };
  });
}

function generatePurpose(evalCase: StoredEvalCase): string {
  const checks = (evalCase.assertions?.length ?? 0) + (evalCase.checks?.length ?? 0);
  const count = checks === 1 ? '1 check' : `${checks} checks`;
  const prompt = evalCase.prompt.replace(/\s+/g, ' ').trim();
  const shown = prompt.length > 80 ? `${prompt.slice(0, 77)}...` : prompt;
  return `Checks the skill's response to "${shown}" against ${count} written by the skill's author.`;
}

type Inlined = { ok: true; text: string } | { ok: false; error: string };

function inlineFiles(
  paths: readonly string[],
  resolveFile: FileResolver,
  maxBytes: number,
): Inlined {
  const blocks: string[] = [];
  for (const path of paths) {
    const file = resolveFile(path);
    if (file.kind === 'missing') return { ok: false, error: `File "${path}" was not found.` };
    if (file.content.includes('\u0000')) {
      return { ok: false, error: `File "${path}" is binary; only text files can be attached.` };
    }
    const bytes = Buffer.byteLength(file.content, 'utf8');
    if (bytes > maxBytes) {
      return {
        ok: false,
        error: `File "${path}" is ${bytes} bytes, over the ${maxBytes} byte limit for attached files.`,
      };
    }
    blocks.push(fence(path, file.content));
  }
  return { ok: true, text: blocks.join('\n\n') };
}

// A fenced block labelled by filename. The fence is made one backtick longer
// than the longest run inside the content, so a file that itself contains a
// code fence cannot end the block early.
function fence(label: string, content: string): string {
  const longest = Math.max(0, ...(content.match(/`+/g) ?? []).map((run) => run.length));
  const ticks = '`'.repeat(Math.max(3, longest + 1));
  return `${label}\n${ticks}\n${content}\n${ticks}`;
}

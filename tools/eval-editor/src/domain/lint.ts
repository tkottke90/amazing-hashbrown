import { ID_PATTERN, ARG_MATCHES, type Eval } from './schemas.js';
import type { EvalDraft } from './draft.js';
import type { Level } from './capabilities.js';

// Rules the author sees while editing. Critical findings block saving; warnings do not.
// Works on drafts (raw strings) so the browser can run it on every keystroke; the server runs the
// same function on submit.

export interface Finding {
  level: Level;
  message: string;
}
export interface LintResult {
  findings: Finding[];
  blocksSave: boolean;
}
export interface LintContext {
  capabilityIds: string[];
  /** Ids of every other eval, to catch duplicates. */
  existingIds: string[];
  /** The other evals in the same capability. */
  siblings: Eval[];
}

const SECRET =
  /(sk-[A-Za-z0-9]{12,}|ahb_[A-Za-z0-9]{8,}|Bearer\s+[A-Za-z0-9._-]{12,}|[\w.+-]+@[\w-]+\.[\w.]+)/;
const MIN_PURPOSE_WORDS = 12;

const jsonOk = (text: string) => {
  try {
    JSON.parse(text || 'null');
    return true;
  } catch {
    return false;
  }
};

export function lintDraft(draft: EvalDraft, ctx: LintContext): LintResult {
  const findings: Finding[] = [];
  const add = (level: Level, message: string) => findings.push({ level, message });

  if (!ID_PATTERN.test(draft.id)) add('crit', 'Id must be lowercase letters, digits and dashes');
  else if (ctx.existingIds.includes(draft.id)) add('crit', 'Another eval already uses this id');
  else add('good', 'Id is a valid, unused slug');

  if (draft.name.trim()) add('good', 'Name is set');
  else add('crit', 'Name is required');

  const words = draft.purpose.trim().split(/\s+/).filter(Boolean).length;
  if (words === 0) add('crit', 'Purpose is required: say why this eval matters');
  else if (words < MIN_PURPOSE_WORDS)
    add('warn', 'Purpose is short: say why this matters, not just what it tests');
  else add('good', 'Purpose explains why it matters');
  if (/\b(tests?|verifies?|checks?)\b/i.test(draft.purpose.slice(0, 20))) {
    add('warn', 'Purpose restates the test; lead with the reason');
  }

  if (!draft.capability) add('warn', 'No capability assigned yet');
  else if (ctx.capabilityIds.includes(draft.capability)) add('good', 'Capability exists');
  else add('crit', `Capability "${draft.capability}" does not exist`);

  if (draft.turns[0]?.kind === 'user') add('good', 'Conversation opens with a user turn');
  else add('crit', 'Conversation must open with a user turn');
  draft.turns.forEach((turn, i) => {
    const n = i + 1;
    if (turn.kind === 'user') {
      if (!turn.text.trim()) add('crit', `Turn ${n}: user message is empty`);
      return;
    }
    if (!turn.tool.trim()) add('crit', `Turn ${n}: tool name missing`);
    if (!jsonOk(turn.args)) add('crit', `Turn ${n}: args are not valid JSON`);
    if (!jsonOk(turn.result)) add('crit', `Turn ${n}: result is not valid JSON`);
  });

  if (draft.tool.trim()) add('good', 'Expected tool is set');
  else add('crit', 'Expected tool is required');

  if (draft.shouldNotCall && draft.argChecks.length) {
    add('warn', 'Argument checks are ignored when the tool should not be called');
  }
  draft.argChecks.forEach((check, i) => {
    const n = i + 1;
    if (!check.path.trim()) add('crit', `Argument check ${n}: path is empty`);
    else if ((ARG_MATCHES as readonly string[]).includes(check.match) === false) {
      add('crit', `Argument check ${n}: unknown match "${check.match}"`);
    } else if (check.match !== 'exists' && !check.value.trim()) {
      add('crit', `Argument check ${n}: "${check.match}" needs a value`);
    }
  });

  const text = JSON.stringify([
    draft.name,
    draft.purpose,
    draft.turns,
    draft.argChecks,
    draft.originRef,
  ]);
  const secret = SECRET.exec(text);
  if (secret)
    add(
      'crit',
      `Possible secret or email in text (“${secret[0].slice(0, 14)}…”): redact before saving`,
    );
  else add('good', 'No secrets or emails detected');

  if (!draft.shouldNotCall && draft.capability && !ctx.siblings.some((s) => !s.expect.shouldCall)) {
    add(
      'warn',
      `No should-not-call counterpart yet in ${draft.capability}: one-sided sets reward over-triggering`,
    );
  }

  return { findings, blocksSave: findings.some((f) => f.level === 'crit') };
}

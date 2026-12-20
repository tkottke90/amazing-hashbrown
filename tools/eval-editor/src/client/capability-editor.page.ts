// Live feedback for the capability editor. The form still saves with a normal POST; this only
// re-runs the same rules the server uses (domain/) on every edit.
import { capabilityHealth } from '../domain/capabilities.js';
import { capabilityDraftFromEntries, draftToCapability } from '../domain/draft.js';
import type { Capability, Eval } from '../domain/schemas.js';
import { badge, byId, el, readEntries, readPageData } from './dom.js';

interface PageData {
  assigned: Eval[];
  originalId: string | null;
  original: Capability | null;
}

const data = readPageData<PageData>();
const form = byId<HTMLFormElement>('capability-form');
const initial = JSON.stringify(readEntries(form));

function cells(evals: Eval[]): HTMLElement {
  const row = el('div', 'my-1.5 flex flex-wrap gap-1');
  if (!evals.length) row.appendChild(el('span', 'hint', 'No evals assigned yet.'));
  for (const e of evals) {
    const cell = el(
      'span',
      `cellp${e.expect.shouldCall ? '' : ' cellp-neg'}`,
      e.expect.shouldCall ? '+' : '−',
    );
    cell.title = e.id;
    row.appendChild(cell);
  }
  return row;
}

function render(): void {
  const entries = readEntries(form);
  const draft = capabilityDraftFromEntries(entries);
  const parsed = draftToCapability(draft);

  const health = byId('health');
  health.replaceChildren();
  if (parsed.ok) {
    for (const check of capabilityHealth(parsed.value, data.assigned).checks) {
      const row = el('div', 'check-row');
      row.append(badge(check.level), el('span', undefined, check.message));
      health.appendChild(row);
    }
  } else {
    health.appendChild(el('p', 'hint', 'Fix the form errors to see health.'));
  }

  const preview = byId('report-row');
  preview.replaceChildren(
    el('b', undefined, draft.name || 'Untitled'),
    cells(data.assigned),
    el(
      'div',
      'hint',
      `${data.assigned.length} evals × ${draft.trials} trials · needs ${draft.threshold}% all-trials (${draft.required ? 'Required' : 'Recommended'}). Hatched cells are should-not-call.`,
    ),
  );

  byId('level-hint').textContent = draft.required
    ? 'Required: a model that misses this threshold is reported “Not compatible”.'
    : 'Recommended: a model that misses this threshold is reported “Compatible, with gaps”.';

  const renameNote = byId('rename-note');
  const renamed = data.originalId !== null && draft.id !== data.originalId && draft.id !== '';
  renameNote.hidden = !renamed;
  if (renamed) {
    renameNote.textContent = `Saving renames “${data.originalId}” to “${draft.id}” and rewrites ${data.assigned.length} eval file(s) and any capability that depends on it.`;
  }

  const impact = byId('impact');
  impact.replaceChildren();
  const messages: string[] = [];
  const before = data.original;
  if (before) {
    if (before.required !== draft.required) {
      messages.push(
        `${before.required ? 'Required' : 'Recommended'} → ${draft.required ? 'Required' : 'Recommended'}: changes which models are reported “Not compatible”.`,
      );
    }
    if (String(before.threshold) !== draft.threshold)
      messages.push(
        `Threshold ${before.threshold}% → ${draft.threshold}%: re-scores existing runs.`,
      );
    if (String(before.trials) !== draft.trials)
      messages.push(
        `Trials ${before.trials} → ${draft.trials}: existing runs used ${before.trials}.`,
      );
  }
  if (messages.length) for (const m of messages) impact.appendChild(el('p', 'mb-1', m));
  else impact.appendChild(el('span', 'hint', 'No scoring changes.'));

  byId('status-line').textContent = JSON.stringify(entries) === initial ? '' : 'Unsaved changes';
}

form.addEventListener('input', render);
form.addEventListener('change', render);
render();

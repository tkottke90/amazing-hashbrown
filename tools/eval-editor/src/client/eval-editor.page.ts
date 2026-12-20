// Live feedback for the eval editor: lint, YAML preview, level and sibling balance. The form
// still saves with a normal POST, and the add/remove buttons are plain submits.
import { draftToEval, evalDraftFromEntries } from '../domain/draft.js';
import { lintDraft } from '../domain/lint.js';
import { evalToYaml } from '../domain/serialize.js';
import type { Eval } from '../domain/schemas.js';
import { badge, byId, el, readEntries, readPageData } from './dom.js';

interface PageData {
  capabilities: { id: string; name: string; required: boolean }[];
  existingIds: string[];
  otherEvals: Eval[];
}

const data = readPageData<PageData>();
const form = byId<HTMLFormElement>('eval-form');
const entriesNow = () => readEntries(form).filter(([key]) => !key.startsWith('_'));
const initial = JSON.stringify(entriesNow());
const siblingsOf = (capability: string): Eval[] =>
  capability ? data.otherEvals.filter((e) => e.capability === capability) : [];

function render(): void {
  const entries = entriesNow();
  const draft = evalDraftFromEntries(entries);

  const result = lintDraft(draft, {
    capabilityIds: data.capabilities.map((c) => c.id),
    existingIds: data.existingIds,
    siblings: siblingsOf(draft.capability),
  });

  const checks = byId('checks');
  checks.replaceChildren();
  for (const f of result.findings) {
    const row = el('div', 'check-row');
    row.append(badge(f.level), el('span', undefined, f.message));
    checks.appendChild(row);
  }

  const parsed = draftToEval(draft);
  byId('yaml').textContent = parsed.ok
    ? evalToYaml(parsed.value)
    : 'Fix the form errors to see the file.';

  const cap = data.capabilities.find((c) => c.id === draft.capability);
  byId('level-view').textContent = cap
    ? `Level: ${cap.required ? 'Required' : 'Recommended'}, set on the capability, not on the eval.`
    : 'Level comes from the capability.';
  byId('level-chip').replaceChildren(
    ...(cap ? [el('span', 'chip chip-plain', cap.required ? 'Required' : 'Recommended')] : []),
  );

  const siblings = siblingsOf(draft.capability);
  const calls = siblings.filter((s) => s.expect.shouldCall).length + (draft.shouldNotCall ? 0 : 1);
  const noCalls =
    siblings.filter((s) => !s.expect.shouldCall).length + (draft.shouldNotCall ? 1 : 0);
  byId('balance').textContent = draft.capability
    ? `${calls} should-call · ${noCalls} should-not-call (including this one)`
    : '';

  const words = draft.purpose.trim().split(/\s+/).filter(Boolean).length;
  byId('purpose-count').textContent = `${words} words`;
  byId('status-line').textContent = result.blocksSave
    ? 'Fix the ✗ checks to save.'
    : JSON.stringify(entries) === initial
      ? ''
      : 'Unsaved changes';
}

// Tabs: all panels are visible (stacked) without JavaScript; with it they become tabs.
const TAB_IDS = ['checks', 'yaml', 'runs', 'validation'];
const tabList = byId('tabs');
tabList.hidden = false;
for (const id of TAB_IDS) byId(`p-${id}`).querySelector('h3')?.setAttribute('hidden', '');
function selectTab(selected: string): void {
  for (const id of TAB_IDS) {
    const on = id === selected;
    byId(`tab-${id}`).setAttribute('aria-selected', String(on));
    byId(`p-${id}`).hidden = !on;
  }
}
for (const id of TAB_IDS) byId(`tab-${id}`).addEventListener('click', () => selectTab(id));
selectTab('checks');

form.addEventListener('input', render);
form.addEventListener('change', render);
render();

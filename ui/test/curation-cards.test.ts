import {
  cardsFor,
  cardState,
  choose,
  clearCard,
  deferCard,
  findingKey,
  isChosen,
  prune,
} from '../src/pages/curation/cards';
import {
  acceptDraft,
  addInstruction,
  itemState,
  rejectDraft,
  removeInstruction,
  toDecision,
} from '../src/pages/curation/draft';
import type { CurationAction, CurationItem, Decision, Finding } from '../src/services/curation-api';

const finding = (check: string, detail: { link?: string; tag?: string } = {}): Finding => ({
  check,
  message: `${check} ${detail.tag ?? detail.link ?? ''}`,
  detail: { kind: check, ...detail },
});

function item(findings: Finding[], decision: Decision | null = null): CurationItem {
  return {
    id: 'a',
    wikiId: 'home',
    targetKind: 'page',
    path: 'a.md',
    findings,
    recommendation: null,
    decision,
  } as CurationItem;
}

const accept = (...actions: CurationAction[]): Decision => ({ kind: 'accept', actions });
const meta = (metadata: Record<string, unknown>) =>
  ({ type: 'set_metadata', metadata }) as CurationAction;
const self = { wikiId: 'home', path: 'a.md' };
const cardOf = (f: Finding) => ({ key: findingKey(f), finding: f });
const stateOf = (value: CurationItem, f: Finding) => cardState(value, cardOf(f)).state;

describe('curation card state', () => {
  const rows: [string, Finding, CurationAction][] = [
    ['orphans', finding('orphans'), { type: 'add_link', from: self, to: self }],
    [
      'broken_links',
      finding('broken_links', { link: 'x' }),
      { type: 'retarget_link', link: 'x', to: null },
    ],
    [
      'cross_wiki_links',
      finding('cross_wiki_links', { link: 'x' }),
      { type: 'retarget_link', link: 'x', to: null },
    ],
    ['tag_audit by replacing', finding('tag_audit', { tag: 'nas' }), meta({ tags: ['storage'] })],
    [
      'tag_audit by taxonomy',
      finding('tag_audit', { tag: 'nas' }),
      { type: 'taxonomy', change: { op: 'add', tag: 'nas' } },
    ],
    ['contradictions', finding('contradictions'), meta({ contested: null })],
    ['quality', finding('quality'), meta({ contradictions: null })],
    ['superseded', finding('superseded', { link: 'old' }), meta({ supersedes: null })],
    ['index', finding('index'), { type: 'add_to_index' }],
    ['source_drift', finding('source_drift'), { type: 'accept_source' }],
    ['registry_sync', finding('registry_sync'), { type: 'register_domain' }],
    ['page_size', finding('page_size'), { type: 'split', parts: [] }],
    ['duplicate', finding('duplicate'), { type: 'delete' }],
    ['tombstone', finding('tombstone'), { type: 'delete' }],
    ['stale_episode', finding('stale_episode'), { type: 'delete' }],
    ['any other check', finding('frontmatter'), meta({ title: 'T' })],
  ];

  it.each(rows)('settles %s with its action [unit]', (_name, f, action) => {
    expect(stateOf(item([f]), f)).toBe('undecided');
    expect(stateOf(item([f], accept(action)), f)).toBe('accept');
  });

  it('settles every card when the page is deleted [unit]', () => {
    const f = finding('index');
    expect(stateOf(item([f], accept({ type: 'delete' })), f)).toBe('accept');
  });

  it('does not let a tag edit settle a card it cannot judge [unit]', () => {
    const f = finding('frontmatter');
    expect(stateOf(item([f], accept(meta({ tags: [] }))), f)).toBe('undecided');
  });

  it('defers every card on a kept page [unit]', () => {
    const f = finding('index');
    expect(stateOf(item([f], { kind: 'keep' }), f)).toBe('defer');
  });

  it('shows only its own field as the headline [unit]', () => {
    const f = finding('tag_audit', { tag: 'nas' });
    const value = item([f], accept(meta({ tags: ['storage'], contested: null })));
    expect(cardState(value, cardOf(f))).toEqual({ state: 'accept', headline: 'Set tags: storage' });
  });

  it('has a text card only when there is text to show [unit]', () => {
    expect(cardsFor(item([])).map((c) => c.key)).toEqual([]);
    const chosen = item([], accept({ type: 'replace_content', body: 'b' }));
    expect(cardsFor(chosen).map((c) => c.key)).toEqual(['proposed_text']);
  });
});

describe('curation card changes', () => {
  const index = finding('index');
  const nas = finding('tag_audit', { tag: 'nas' });
  const san = finding('tag_audit', { tag: 'san' });

  it('defers one card and leaves the rest of the decision alone [unit]', () => {
    const value = item([index, nas], accept({ type: 'add_to_index' }, meta({ tags: [] })));
    expect(deferCard(value, cardOf(nas))).toEqual({
      kind: 'accept',
      actions: [{ type: 'add_to_index' }],
      deferred: [findingKey(nas)],
    });
  });

  it('keeps the other cards deferred when one on a kept page changes [unit]', () => {
    const value = item([index, nas], { kind: 'keep' });
    expect(clearCard(value, cardOf(index))).toEqual({
      kind: 'accept',
      actions: [],
      deferred: [findingKey(nas)],
    });
    expect(choose(value, { type: 'add_to_index' })).toEqual({
      kind: 'accept',
      actions: [{ type: 'add_to_index' }],
      deferred: [findingKey(nas)],
    });
  });

  it('drops a deferral once a choice deals with it [unit]', () => {
    const value = item([index], { kind: 'accept', actions: [], deferred: [findingKey(index)] });
    expect(choose(value, { type: 'add_to_index' })).toEqual(accept({ type: 'add_to_index' }));
    const next = { ...accept({ type: 'delete' }), deferred: [findingKey(index)] } as Decision;
    expect(prune(value, next)).toEqual(accept({ type: 'delete' }));
  });

  it('puts one old tag back while another tag fix stands [unit]', () => {
    const value = item([nas, san], accept(meta({ tags: ['storage'] })));
    expect(clearCard(value, cardOf(nas))).toEqual(accept(meta({ tags: ['storage', 'nas'] })));
  });

  it('drops the tag change when no other tag fix uses it [unit]', () => {
    const value = item([nas], accept(meta({ tags: ['storage'], title: 'T' })));
    expect(clearCard(value, cardOf(nas))).toEqual(accept(meta({ title: 'T' })));
  });

  it('clears a delete from every card at once [unit]', () => {
    const value = item([index, nas], accept({ type: 'delete' }));
    expect(clearCard(value, cardOf(index))).toBeNull();
  });
});

describe('curation deferrals', () => {
  const deferred = ['index:x'];
  const base: Decision = { kind: 'accept', actions: [], deferred };
  const drafted: Decision = {
    ...base,
    instructions: { texts: ['t'], draft: { actions: [{ type: 'delete' }], note: '' } },
  } as Decision;

  it('survive every change made elsewhere [unit]', () => {
    const results = [
      toDecision([], base),
      toDecision([{ type: 'add_to_index' }], base),
      addInstruction(base, 't'),
      removeInstruction(addInstruction(base, 't'), 0),
      acceptDraft(drafted),
      rejectDraft(drafted),
    ];
    for (const result of results) expect(result).toMatchObject({ deferred });
  });

  it('count as keeping the page when there is nothing else [unit]', () => {
    expect(itemState(base)).toBe('keep');
  });
});

describe('curation chosen button', () => {
  it('matches whatever order the fields come back in [unit]', () => {
    const current = [{ to: null, link: 'x', type: 'retarget_link' } as CurationAction];
    expect(isChosen(current, { type: 'retarget_link', link: 'x', to: null })).toBe(true);
    expect(isChosen(current, { type: 'retarget_link', link: 'y', to: null })).toBe(false);
    expect(isChosen([meta({ tags: ['a'], title: 'T' })], meta({ tags: ['a'] }))).toBe(true);
  });
});

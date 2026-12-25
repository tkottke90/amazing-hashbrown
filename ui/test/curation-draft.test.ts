import {
  acceptActions,
  acceptDraft,
  addInstruction,
  describeAction,
  itemKind,
  itemState,
  rejectDraft,
  removeInstruction,
  toDecision,
  withAction,
} from '../src/pages/curation/draft';
import type { Decision } from '../src/services/curation-api';

const from = { wikiId: 'w', path: 'entities/a.md' };
const to = { wikiId: 'w', path: 'entities/b.md' };

describe('curation draft', () => {
  it('lets a delete stand alone [unit]', () => {
    const actions = withAction([{ type: 'add_to_index' }], { type: 'delete' });
    expect(actions).toEqual([{ type: 'delete' }]);
  });

  it('drops a delete when another change is chosen [unit]', () => {
    expect(withAction([{ type: 'delete' }], { type: 'add_to_index' })).toEqual([
      { type: 'add_to_index' },
    ]);
  });

  it('merges metadata changes into one action [unit]', () => {
    const actions = withAction([{ type: 'set_metadata', metadata: { tags: ['a'] } }], {
      type: 'set_metadata',
      metadata: { contested: null },
    });
    expect(actions).toEqual([{ type: 'set_metadata', metadata: { tags: ['a'], contested: null } }]);
  });

  it('replaces the earlier choice for the same broken link [unit]', () => {
    const actions = withAction([{ type: 'retarget_link', link: 'x', to }], {
      type: 'retarget_link',
      link: 'x',
      to: null,
    });
    expect(actions).toEqual([{ type: 'retarget_link', link: 'x', to: null }]);
  });

  it('keeps links to different pages side by side [unit]', () => {
    const actions = withAction([{ type: 'add_link', from, to }], {
      type: 'add_link',
      from: to,
      to: from,
    });
    expect(actions).toHaveLength(2);
  });

  it('turns no choices into no decision [unit]', () => {
    expect(toDecision([], null)).toBeNull();
  });

  it('says what a removed field means [unit]', () => {
    expect(describeAction({ type: 'set_metadata', metadata: { contested: null } })).toBe(
      'Set no contested',
    );
  });

  it('counts the other kinds of finding on an item [unit]', () => {
    expect(itemKind([{ check: 'contradictions' }, { check: 'index' }])).toBe('Contradiction +1');
  });
});

describe('curation instructions', () => {
  const texts = ['tidy it'];
  const indexed = { type: 'add_to_index' } as const;
  const drafted: Decision = {
    kind: 'accept',
    actions: [indexed],
    instructions: { texts, draft: { actions: [{ type: 'delete' }], note: '' } },
  };

  it('survive undoing the last action [unit]', () => {
    expect(toDecision([], drafted)).toMatchObject({ actions: [], instructions: { texts } });
  });

  it('survive accepting the recommendation [unit]', () => {
    expect(acceptActions(drafted, [indexed])).toMatchObject({ instructions: { texts } });
  });

  it('lose their draft when the list changes [unit]', () => {
    expect(addInstruction(drafted, 'date it')).toEqual({
      kind: 'accept',
      actions: [indexed],
      instructions: { texts: ['tidy it', 'date it'] },
    });
  });

  it('leave nothing behind when the only one is removed [unit]', () => {
    expect(removeInstruction(addInstruction(null, 'tidy it'), 0)).toBeNull();
  });

  it('replace a kept decision [unit]', () => {
    expect(addInstruction({ kind: 'keep' }, 'tidy it')).toMatchObject({ actions: [] });
  });

  it('become ordinary actions when the draft is accepted [unit]', () => {
    expect(acceptDraft(drafted)).toEqual({ kind: 'accept', actions: [{ type: 'delete' }] });
  });

  it('go, and the other actions stay, when the draft is rejected [unit]', () => {
    expect(rejectDraft(drafted)).toEqual({ kind: 'accept', actions: [indexed] });
  });

  it('mark an item pending or to review [unit]', () => {
    expect(itemState(addInstruction(null, 'x'))).toBe('pending');
    expect(itemState(drafted)).toBe('review');
    expect(itemState(null)).toBe('undecided');
  });
});

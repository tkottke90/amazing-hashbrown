import { describeAction, itemKind, toDecision, withAction } from '../src/pages/curation/draft';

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
    expect(toDecision([])).toBeNull();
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

import { fireEvent, render, screen } from '@testing-library/preact';

import type { CardState } from '../src/pages/curation/cards';
import { DecisionCard } from '../src/pages/curation/settled-card';

function show(state: CardState) {
  const onDefer = jest.fn();
  const onClear = jest.fn();
  const view = render(
    <DecisionCard title="Unknown tag" settling={{ state, onDefer, onClear }}>
      <p>controls</p>
    </DecisionCard>,
  );
  return { ...view, onDefer, onClear };
}

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('settled curation card', () => {
  it('stays open and offers only Defer while undecided [unit]', () => {
    const { container, onDefer } = show({ state: 'undecided' });
    expect(container.querySelector('details')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear choice' })).toBeNull();
    press('Defer');
    expect(onDefer).toHaveBeenCalled();
  });

  it.each([
    ['accept', 'Accepted'],
    ['defer', 'Deferred'],
  ] as const)('collapses to its headline when %sed [unit]', (state, word) => {
    const { container, onClear } = show({ state, headline: 'The choice' });
    expect(container.querySelector('details')!.open).toBe(false);
    const summary = container.querySelector('summary')!;
    expect(summary.textContent).toContain('The choice');
    expect(summary.textContent).toContain(`${word} · Unknown tag`);
    press('Clear choice');
    expect(onClear).toHaveBeenCalled();
  });
});

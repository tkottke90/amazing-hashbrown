import { fireEvent, render, screen } from '@testing-library/preact';

import { ProposalCard } from '../src/pages/curation/proposal-card';
import { RunActions } from '../src/pages/curation/run-actions';
import type { CurationItem, Decision, RunStatus } from '../src/services/curation-api';

const pending: Decision = { kind: 'accept', actions: [], instructions: { texts: ['a', 'b'] } };
const drafted: Decision = {
  kind: 'accept',
  actions: [{ type: 'add_to_index' }],
  instructions: {
    texts: ['tidy'],
    draft: { actions: [{ type: 'replace_content', body: 'tidied text' }], note: 'Shorter.' },
  },
};

const item = (decision: Decision | null) => ({ id: 'a', decision }) as CurationItem;

function footer(decisions: (Decision | null)[], drafting = false, status: RunStatus = 'ready') {
  const onDraft = jest.fn();
  const onApply = jest.fn();
  render(
    <RunActions
      status={status}
      drafting={drafting}
      items={decisions.map(item)}
      onDraft={onDraft}
      onApply={onApply}
    />,
  );
  return { onDraft, onApply, button: screen.getByRole('button') as HTMLButtonElement };
}

describe('curation footer', () => {
  it('offers to draft, not apply, while instructions are pending [unit]', () => {
    const { button, onDraft, onApply } = footer([pending, drafted]);
    expect(button.textContent).toBe('Draft 2 instructions');
    fireEvent.click(button);
    expect(onDraft).toHaveBeenCalled();
    expect(onApply).not.toHaveBeenCalled();
  });

  it('cannot start twice while drafting [unit]', () => {
    const { button } = footer([pending], true);
    expect(button.textContent).toBe('Drafting…');
    expect(button.disabled).toBe(true);
  });

  it('blocks Apply until every draft is reviewed [unit]', () => {
    const { button } = footer([drafted]);
    expect(button.disabled).toBe(true);
    expect(screen.getByText('1 page to review')).toBeTruthy();
  });

  it('applies when nothing is waiting [unit]', () => {
    const { button, onApply } = footer([null]);
    fireEvent.click(button);
    expect(onApply).toHaveBeenCalled();
  });
});

describe('curation proposal card', () => {
  function card(decision: Decision) {
    const onDecide = jest.fn();
    render(<ProposalCard name="n" decision={decision} detail={null} onDecide={onDecide} />);
    return onDecide;
  }

  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

  it('shows the rewritten text before it can be accepted [unit]', () => {
    card(drafted);
    expect(screen.getByText('tidied text')).toBeTruthy();
    expect(screen.getByText('Shorter.')).toBeTruthy();
  });

  it('adds the draft to the decisions on Accept [unit]', () => {
    const onDecide = card(drafted);
    press('Accept');
    expect(onDecide).toHaveBeenCalledWith({
      kind: 'accept',
      actions: [{ type: 'add_to_index' }, { type: 'replace_content', body: 'tidied text' }],
    });
  });

  it('keeps only the other decisions on Reject [unit]', () => {
    const onDecide = card(drafted);
    press('Reject');
    expect(onDecide).toHaveBeenCalledWith({ kind: 'accept', actions: [{ type: 'add_to_index' }] });
  });

  it('warns when a drafted split would drop a hand edit [unit]', () => {
    card({
      kind: 'accept',
      actions: [{ type: 'replace_content', body: 'mine' }],
      instructions: {
        texts: ['cut'],
        draft: { actions: [{ type: 'split', parts: [] }], note: '' },
      },
    });
    expect(screen.getByText('Accepting drops your edit to the text.')).toBeTruthy();
  });

  it('is absent until there is a draft [unit]', () => {
    card(pending);
    expect(screen.queryByText('Proposed by the agent')).toBeNull();
  });
});

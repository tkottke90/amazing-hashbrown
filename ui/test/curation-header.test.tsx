import { fireEvent, render, screen } from '@testing-library/preact';

import { ItemHeader } from '../src/pages/curation/item-header';
import type { CurationItem } from '../src/services/curation-api';

const item = (change: Partial<CurationItem> = {}): CurationItem => ({
  id: 'a',
  wikiId: 'homelab',
  targetKind: 'page',
  path: 'entities/nas.md',
  findings: [],
  recommendation: null,
  decision: null,
  result: null,
  note: null,
  analysedAt: '2026-01-01T00:00:00Z',
  ...change,
});

const two = item({
  decision: { kind: 'accept', actions: [{ type: 'add_to_index' }, { type: 'delete' }] },
});

function show(value = item(), content = 'first\nsecond') {
  const onDecide = jest.fn();
  render(<ItemHeader item={value} content={content} onDecide={onDecide} />);
  return onDecide;
}

const badge = () => screen.getByTestId('decision-count').textContent;

describe('curation item header', () => {
  it('counts no decisions on an undecided item [unit]', () => {
    show();
    expect(badge()).toBe('0');
    expect(screen.getByText('Not decided yet.')).toBeTruthy();
  });

  it('says a kept item is kept rather than counting it [unit]', () => {
    show(item({ decision: { kind: 'keep' } }));
    expect(badge()).toBe('Kept');
    expect(screen.getByText('Keep as is.')).toBeTruthy();
  });

  it('counts and lists each chosen action [unit]', () => {
    show(two);
    expect(badge()).toBe('2');
    expect(screen.getAllByRole('button', { name: /^Undo:/ })).toHaveLength(2);
  });

  it('keeps the other decisions when one is undone [unit]', () => {
    const onDecide = show(two);
    fireEvent.click(screen.getAllByRole('button', { name: /^Undo:/ })[0]!);
    expect(onDecide).toHaveBeenCalledWith({ kind: 'accept', actions: [{ type: 'delete' }] });
  });

  it('records keeping the page as it is [unit]', () => {
    const onDecide = show();
    fireEvent.click(screen.getByRole('button', { name: 'Keep as is' }));
    expect(onDecide).toHaveBeenCalledWith({ kind: 'keep' });
  });

  it('accepts exactly what the model recommended, and says what that is [unit]', () => {
    const onDecide = show(item({ recommendation: [{ type: 'delete' }], note: 'It is empty.' }));
    expect(screen.getByText(/^Recommended: .*It is empty\./)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Accept recommendation' }));
    expect(onDecide).toHaveBeenCalledWith({ kind: 'accept', actions: [{ type: 'delete' }] });
  });

  it('offers nothing to accept without a recommendation [unit]', () => {
    show();
    expect(screen.queryByRole('button', { name: 'Accept recommendation' })).toBeNull();
  });

  it('renders the page text only once it is asked for [unit]', () => {
    show();
    expect(screen.queryByText('second')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show text' }));
    expect(screen.getByText('second')).toBeTruthy();
  });

  it('has no text button until there is text [unit]', () => {
    show(item(), '');
    expect(screen.queryByRole('button', { name: 'Show text' })).toBeNull();
  });

  it('offers a source item its file, with no page link or instruction box [unit]', () => {
    show(item({ targetKind: 'source', path: 'raw/notes.txt' }));
    expect(screen.getByRole('button', { name: 'Show file' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Open page' })).toBeNull();
    expect(screen.queryByLabelText('Instruction for the agent')).toBeNull();
  });

  it('adds an instruction as a decision, without asking any model [unit]', () => {
    const onDecide = show(item({ analysedAt: null }));
    fireEvent.input(screen.getByLabelText('Instruction for the agent'), {
      target: { value: '  date it ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(onDecide).toHaveBeenCalledWith({
      kind: 'accept',
      actions: [],
      instructions: { texts: ['date it'] },
    });
  });

  it('lists a pending instruction, counts it, and says why a draft failed [unit]', () => {
    show(
      item({
        decision: {
          kind: 'accept',
          actions: [],
          instructions: { texts: ['date it'], error: 'connection refused' },
        },
      }),
    );
    expect(badge()).toBe('1');
    expect(screen.getByText('Pending: “date it”')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('connection refused');
  });
});

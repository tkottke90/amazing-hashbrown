import { fireEvent, render, screen } from '@testing-library/preact';

import { ItemDetail } from '../src/pages/curation/item-detail';
import type { CurationItem } from '../src/services/curation-api';

jest.mock('../src/services/curation-api', () => ({
  fetchMoveTargets: () => Promise.resolve({ targets: [] }),
  fetchItemDetail: () =>
    Promise.resolve({ content: 'intro\nmore', frontmatter: { title: 'Nas' }, taxonomy: [] }),
}));

const item: CurationItem = {
  id: 'a',
  wikiId: 'homelab',
  targetKind: 'page',
  path: 'entities/nas.md',
  findings: [{ check: 'page_size', message: '9,412 characters' }],
  recommendation: null,
  decision: null,
  result: null,
  note: null,
  analysedAt: '2026-01-01T00:00:00Z',
};

describe('curation item detail', () => {
  it('shows an oversized page as one split card, not a finding card too [unit]', async () => {
    render(<ItemDetail item={item} pages={[]} onDecide={jest.fn()} />);
    expect(await screen.findByText('Split this page')).toBeTruthy();
    expect(screen.getAllByText(/9,412 characters/)).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Split page' })).toBeNull();
  });

  const tagged: CurationItem = {
    ...item,
    findings: [{ check: 'tag_audit', message: '"nas"', detail: { kind: 'tag', tag: 'nas' } }],
  };

  async function shown(value: CurationItem) {
    const onDecide = jest.fn();
    render(<ItemDetail item={value} pages={[]} onDecide={onDecide} />);
    await screen.findByText('Other changes');
    return onDecide;
  }

  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

  it('defers a card without touching the rest [unit]', async () => {
    const onDecide = await shown(tagged);
    press('Defer');
    expect(onDecide).toHaveBeenCalledWith({
      kind: 'accept',
      actions: [],
      deferred: ['tag_audit:"nas"'],
    });
  });

  it('marks the chosen button and lets another replace it [unit]', async () => {
    const onDecide = await shown({
      ...tagged,
      decision: {
        kind: 'accept',
        actions: [{ type: 'taxonomy', change: { op: 'add', tag: 'nas' } }],
      },
    });
    const chosen = screen.getByRole('button', { name: 'Add to taxonomy' });
    expect(chosen.getAttribute('aria-pressed')).toBe('true');
    press('Remove tag');
    expect(onDecide).toHaveBeenCalledWith({
      kind: 'accept',
      actions: [{ type: 'set_metadata', metadata: { tags: [] } }],
    });
  });

  it('lists a deferral under Decisions and undoes it [unit]', async () => {
    const onDecide = await shown({
      ...tagged,
      decision: { kind: 'accept', actions: [], deferred: ['tag_audit:"nas"'] },
    });
    expect(screen.getByTestId('decision-count').textContent).toBe('1');
    press('Undo: Deferred: Unknown tag: "nas"');
    expect(onDecide).toHaveBeenCalledWith(null);
  });
});

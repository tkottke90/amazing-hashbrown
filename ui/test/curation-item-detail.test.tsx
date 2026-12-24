import { render, screen } from '@testing-library/preact';

import { ItemDetail } from '../src/pages/curation/item-detail';
import type { CurationItem } from '../src/services/curation-api';

jest.mock('../src/services/curation-api', () => ({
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
    render(<ItemDetail item={item} pages={[]} onDecide={jest.fn()} onDirect={jest.fn()} />);
    expect(await screen.findByText('Split this page')).toBeTruthy();
    expect(screen.getAllByText(/9,412 characters/)).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Split page' })).toBeNull();
  });
});

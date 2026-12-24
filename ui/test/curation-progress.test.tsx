import { cleanup, render, screen } from '@testing-library/preact';
import { CollectProgress, curationTitle } from '../src/pages/curation/collect-progress';
import type { CurationItem } from '../src/services/curation-api';

const made = '2026-01-01T00:00:00.000Z';
const later = '2026-01-01T00:01:00.000Z';
const item = (path: string, analysedAt: string | null) =>
  ({ id: path, wikiId: 'homelab', path, createdAt: made, analysedAt }) as CurationItem;
const bar = () => screen.getByRole('progressbar');

afterEach(cleanup);

describe('CollectProgress', () => {
  it('counts only the pages the model is asked about [unit]', () => {
    const items = [item('lint-only.md', made), item('a.md', later), item('b.md', null)];
    render(<CollectProgress items={items} />);
    expect(screen.getByText('Asking the model: 1 of 2 pages')).toBeTruthy();
    expect(bar().getAttribute('aria-valuenow')).toBe('1');
    expect(bar().getAttribute('aria-valuemax')).toBe('2');
  });

  it('names the first page still waiting [unit]', () => {
    render(<CollectProgress items={[item('b.md', null), item('c.md', null)]} />);
    expect(screen.getByText('Working on homelab: b.md')).toBeTruthy();
  });

  it('claims no figure while the wikis are still being checked [unit]', () => {
    render(<CollectProgress items={[]} />);
    expect(screen.getByText('Checking your wikis…')).toBeTruthy();
    expect(bar().hasAttribute('aria-valuenow')).toBe(false);
  });
});

describe('curationTitle', () => {
  const items = [item('a.md', later), item('b.md', null)];

  it('leads with the count while collecting [unit]', () => {
    expect(curationTitle('collecting', items)).toBe('(1/2) Wiki curation');
    expect(curationTitle('collecting', [])).toBe('(…) Wiki curation');
  });

  it('drops the count once collecting is over [unit]', () => {
    expect(curationTitle('ready', items)).toBe('Wiki curation');
  });
});

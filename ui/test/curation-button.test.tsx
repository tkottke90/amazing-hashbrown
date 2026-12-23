import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/preact';
import { CurationButton } from '../src/pages/wiki/curation-button';
import { curationItems, curationLoaded, curationRun } from '../src/hooks/use-curation';

const run = { id: 'r1', status: 'collecting', error: null, createdAt: '2026-01-01T00:00:00Z' };

function serve(open: unknown) {
  const calls: string[] = [];
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method} ${url}`);
    const body = url.endsWith('/providers') ? { providers: [] } : open;
    return { ok: true, status: 200, json: async () => body };
  }) as unknown as typeof fetch;
  return calls;
}

beforeEach(() => {
  curationRun.value = null;
  curationItems.value = [];
  curationLoaded.value = false;
});
afterEach(cleanup);

describe('CurationButton', () => {
  it('offers a new run when none is open [unit]', async () => {
    const calls = serve({ run: null, items: [] });
    render(<CurationButton />);
    fireEvent.click(await screen.findByRole('button', { name: 'Start curation' }));
    await waitFor(() => expect(calls).toContain('POST /api/v1/curation/runs'));
  });

  it('counts progress while the model works [unit]', async () => {
    serve({
      run,
      items: [
        { id: 'a', analysedAt: 'x' },
        { id: 'b', analysedAt: null },
      ],
    });
    render(<CurationButton />);
    expect(await screen.findByRole('button', { name: 'Collecting 1 of 2' })).toBeTruthy();
  });

  it('hides the start option while a run is collecting [unit]', async () => {
    serve({ run, items: [] });
    render(<CurationButton />);
    expect(await screen.findByRole('button', { name: 'Collecting…' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Curate wikis' })).toBeNull();
  });

  it('counts the items waiting for review [unit]', async () => {
    serve({ run: { ...run, status: 'ready' }, items: [{ id: 'a' }, { id: 'b' }] });
    render(<CurationButton />);
    expect(await screen.findByRole('button', { name: 'Review curation · 2' })).toBeTruthy();
  });
});

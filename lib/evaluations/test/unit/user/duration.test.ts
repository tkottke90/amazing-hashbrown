import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import { runDuration } from '../../../src/user/duration.js';

const base = { startedAt: '2026-12-18T10:00:00Z', status: 'complete' as const };

describe('runDuration', () => {
  it('counts from when work began, not from when it was queued [unit]', () => {
    const d = runDuration({
      ...base,
      runningAt: '2026-12-18T10:05:00Z',
      endedAt: '2026-12-18T10:07:30Z',
    });
    assert.deepEqual(d, { ms: 150_000, approximate: false });
  });

  it('is unknown while the row has not ended [unit]', () => {
    assert.equal(runDuration({ ...base, status: 'complete', endedAt: null }).ms, null);
  });

  it('is unknown for an interrupted row, whose end is the restart [unit]', () => {
    const d = runDuration({
      ...base,
      status: 'interrupted',
      runningAt: '2026-12-18T10:01:00Z',
      endedAt: '2026-12-19T09:00:00Z',
    });
    assert.equal(d.ms, null);
  });

  it('falls back to the queued time for old rows and says so [unit]', () => {
    const d = runDuration({ ...base, endedAt: '2026-12-18T10:10:00Z' });
    assert.deepEqual(d, { ms: 600_000, approximate: true });
  });

  it('keeps a stopped row, since the work it did is real [unit]', () => {
    const d = runDuration({
      ...base,
      status: 'stopped',
      runningAt: '2026-12-18T10:00:00Z',
      endedAt: '2026-12-18T10:00:30Z',
    });
    assert.equal(d.ms, 30_000);
  });

  it('is unknown for a Run stopped while still queued, which never worked [unit]', () => {
    const d = runDuration({
      ...base,
      status: 'stopped',
      endedAt: '2026-12-18T10:30:00Z',
      trialCount: 0,
    });
    assert.equal(d.ms, null);
  });
});

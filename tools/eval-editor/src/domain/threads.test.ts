import { expect } from 'chai';
import { emptyCache, entryKey, upsertEntries, type IndexEntry } from './threads.js';
import { TestTypes } from '../test-support/tags.js';

const entry = (overrides: Partial<IndexEntry> = {}): IndexEntry => ({
  id: 't-1',
  source: 'prod.example.com',
  title: 'Save my notes',
  updatedAt: '2026-12-01T00:00:00.000Z',
  fetchedAt: '2026-12-02T00:00:00.000Z',
  provider: 'ollama',
  model: 'gpt-oss:20b',
  review: { status: 'pending' },
  flags: [],
  ...overrides,
});

describe('entryKey', () => {
  it(`is the bare thread id for the first source ${TestTypes.UNIT}`, () => {
    expect(entryKey('prod.example.com', 't-1', emptyCache())).to.equal('t-1');
  });

  it(`prefixes the source when the same id already exists under another source ${TestTypes.UNIT}`, () => {
    const cache = upsertEntries(emptyCache(), [entry({ source: 'prod.example.com' })]);
    expect(entryKey('staging.example.com', 't-1', cache)).to.equal('staging.example.com:t-1');
  });

  it(`keeps using the bare id for the source that already owns it ${TestTypes.UNIT}`, () => {
    const cache = upsertEntries(emptyCache(), [entry()]);
    expect(entryKey('prod.example.com', 't-1', cache)).to.equal('t-1');
  });
});

describe('upsertEntries', () => {
  it(`adds new entries keyed by thread id ${TestTypes.UNIT}`, () => {
    const cache = upsertEntries(emptyCache(), [entry()]);
    expect(Object.keys(cache.threads)).to.deep.equal(['t-1']);
  });

  it(`a re-sync updates fetch data but never resets the review, so labeling work is not lost ${TestTypes.UNIT}`, () => {
    const reviewed = entry({ review: { status: 'dismissed', dismissReason: 'duplicate' } });
    const before = upsertEntries(emptyCache(), [reviewed]);
    const after = upsertEntries(before, [
      entry({ updatedAt: '2026-12-10T00:00:00.000Z', model: 'glm-5', title: 'Renamed' }),
    ]);
    expect(after.threads['t-1']).to.deep.include({
      updatedAt: '2026-12-10T00:00:00.000Z',
      model: 'glm-5',
      title: 'Renamed',
    });
    expect(after.threads['t-1']?.review).to.deep.equal({
      status: 'dismissed',
      dismissReason: 'duplicate',
    });
  });

  it(`does not mutate the cache it was given ${TestTypes.UNIT}`, () => {
    const base = emptyCache();
    upsertEntries(base, [entry()]);
    expect(base.threads).to.deep.equal({});
  });
});

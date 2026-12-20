import { expect } from 'chai';
import { fileURLToPath } from 'node:url';
import { createStore } from './store.js';
import { nodeFileSystem } from './fs.js';
import { TestTypes } from '../test-support/tags.js';

// The fixture data feeds local runs and the e2e spec; if it stops loading, both break confusingly.
const store = createStore(
  nodeFileSystem,
  fileURLToPath(new URL('../../fixtures/data', import.meta.url)),
);

describe('fixture data', () => {
  it(`loads every capability, eval and report without errors ${TestTypes.UNIT}`, async () => {
    const [capabilities, evals, reports] = await Promise.all([
      store.loadCapabilities(),
      store.listEvals(),
      store.listReports(),
    ]);
    expect(capabilities.length).to.be.greaterThan(0);
    expect(evals.filter((e) => e.state === 'invalid')).to.deep.equal([]);
    expect(reports.length).to.be.greaterThan(0);
  });

  it(`only assigns evals to capabilities that exist ${TestTypes.UNIT}`, async () => {
    const ids = new Set((await store.loadCapabilities()).map((c) => c.id));
    for (const entry of await store.listEvals()) {
      if (entry.state === 'ok' && entry.eval.capability)
        expect(ids.has(entry.eval.capability), entry.id).to.equal(true);
    }
  });
});

import { expect } from 'chai';
import { contentHash } from './hash.js';
import { makeEval } from '../test-support/fixtures.js';
import { TestTypes } from '../test-support/tags.js';

describe('contentHash', () => {
  it(`is stable for the same eval ${TestTypes.UNIT}`, () => {
    expect(contentHash(makeEval())).to.equal(contentHash(makeEval()));
  });

  it(`changes when the eval content changes, so validation goes stale ${TestTypes.UNIT}`, () => {
    expect(contentHash(makeEval())).to.not.equal(
      contentHash(makeEval({ purpose: 'Something else entirely.' })),
    );
  });

  it(`ignores the capability assignment, which does not change what the eval tests ${TestTypes.UNIT}`, () => {
    expect(contentHash(makeEval({ capability: 'a' }))).to.equal(
      contentHash(makeEval({ capability: 'b' })),
    );
  });
});

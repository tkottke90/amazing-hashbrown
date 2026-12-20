import { expect } from 'chai';
import { bodyEntries, firstOf } from './forms.js';
import { TestTypes } from '../test-support/tags.js';

describe('bodyEntries', () => {
  it(`flattens a repeated field into one pair per value ${TestTypes.UNIT}`, () => {
    expect(bodyEntries({ id: 'x', dependsOn: ['a', 'b'] })).to.deep.equal([
      ['id', 'x'],
      ['dependsOn', 'a'],
      ['dependsOn', 'b'],
    ]);
  });

  it(`returns nothing for a missing body ${TestTypes.UNIT}`, () => {
    expect(bodyEntries(undefined)).to.deep.equal([]);
  });

  it(`ignores values that are not strings, such as nested objects ${TestTypes.UNIT}`, () => {
    expect(bodyEntries({ a: { b: 'c' } as unknown as string, d: 'e' })).to.deep.equal([['d', 'e']]);
  });
});

describe('firstOf', () => {
  it(`reads the first value of a repeated query parameter ${TestTypes.UNIT}`, () => {
    expect(firstOf(['a', 'b'])).to.equal('a');
  });

  it(`returns an empty string for a missing parameter ${TestTypes.UNIT}`, () => {
    expect(firstOf(undefined)).to.equal('');
  });
});

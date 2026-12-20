import { expect } from 'chai';
import { parseCapabilities, parseEval } from './schemas.js';
import { makeCapability, makeEval, makeUnassignedEval } from '../test-support/fixtures.js';
import { TestTypes } from '../test-support/tags.js';

describe('parseEval', () => {
  it(`accepts a complete tool-call eval ${TestTypes.UNIT}`, () => {
    const result = parseEval(makeEval());
    expect(result.ok).to.equal(true);
  });

  it(`accepts an unassigned eval with no capability ${TestTypes.UNIT}`, () => {
    const unassigned = makeUnassignedEval();
    const result = parseEval(unassigned);
    expect(result.ok).to.equal(true);
  });

  for (const badId of ['../escape', 'has space', 'UPPER', '', '-leading', 'a/b']) {
    it(`rejects the unsafe id ${JSON.stringify(badId)} so it can never become a path ${TestTypes.UNIT}`, () => {
      const result = parseEval(makeEval({ id: badId }));
      expect(result.ok).to.equal(false);
      if (!result.ok) expect(result.errors).to.have.property('id');
    });
  }

  it(`rejects an eval with no purpose and says which field ${TestTypes.UNIT}`, () => {
    const result = parseEval(makeEval({ purpose: '' }));
    expect(result.ok).to.equal(false);
    if (!result.ok) expect(result.errors['purpose']).to.match(/purpose/i);
  });

  it(`names the supported types when expect.type is not supported ${TestTypes.UNIT}`, () => {
    const result = parseEval({ ...makeEval(), expect: { type: 'llm-judge', rubric: 'x' } });
    expect(result.ok).to.equal(false);
    if (!result.ok) expect(result.errors['expect.type']).to.contain('tool-call');
  });

  it(`rejects unknown top-level keys instead of silently dropping them ${TestTypes.UNIT}`, () => {
    const result = parseEval({ ...makeEval(), meta: { anything: true } });
    expect(result.ok).to.equal(false);
  });

  it(`requires a seeded tool turn to name its tool ${TestTypes.UNIT}`, () => {
    const result = parseEval(
      makeEval({
        input: [
          { kind: 'user', text: 'hi' },
          { kind: 'tool', tool: '', args: {}, result: null },
        ],
      }),
    );
    expect(result.ok).to.equal(false);
  });
});

describe('parseCapabilities', () => {
  it(`accepts a Required capability whose threshold is below 100, leaving that to lint ${TestTypes.UNIT}`, () => {
    const result = parseCapabilities({ capabilities: [makeCapability({ threshold: 80 })] });
    expect(result.ok).to.equal(true);
  });

  it(`rejects duplicate capability ids ${TestTypes.UNIT}`, () => {
    const result = parseCapabilities({
      capabilities: [makeCapability(), makeCapability({ name: 'Another' })],
    });
    expect(result.ok).to.equal(false);
  });

  it(`rejects a threshold above 100 ${TestTypes.UNIT}`, () => {
    const result = parseCapabilities({ capabilities: [makeCapability({ threshold: 120 })] });
    expect(result.ok).to.equal(false);
  });
});

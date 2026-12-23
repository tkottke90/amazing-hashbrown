import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'mocha';
import { expect } from 'chai';
import { parse } from 'yaml';
import { CURATION_EVAL_CASES } from './curation-eval-cases.js';
import { buildCurationPrompt, RECOMMENDATION_SCHEMA } from './curation-prompt.js';

const suitePath = fileURLToPath(new URL('../../../suites/wiki-curation.yaml', import.meta.url));

describe('agents/curation-prompt', () => {
  const suite = parse(readFileSync(suitePath, 'utf8')) as {
    scenarios: { id: string; input: string; outputSchema: unknown }[];
  };

  it('has a scenario for every eval case [unit]', () => {
    expect(suite.scenarios.map((s) => s.id)).to.deep.equal(CURATION_EVAL_CASES.map((c) => c.id));
  });

  for (const testCase of CURATION_EVAL_CASES) {
    it(`evaluates ${testCase.id} with the prompt production sends [unit]`, () => {
      const scenario = suite.scenarios.find((s) => s.id === testCase.id)!;
      expect(scenario.input.trim()).to.equal(buildCurationPrompt(testCase.input).trim());
      expect(scenario.outputSchema).to.deep.equal(RECOMMENDATION_SCHEMA);
    });
  }
});

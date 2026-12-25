import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'mocha';
import { expect } from 'chai';
import { parse } from 'yaml';
import { CURATION_EVAL_CASES, renderCase } from './curation-eval-cases.js';
import { buildCurationPrompt } from './curation-prompt.js';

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
      const { prompt, schema } = renderCase(testCase);
      expect(scenario.input.trim()).to.equal(prompt.trim());
      expect(scenario.outputSchema).to.deep.equal(schema);
    });
  }
});

describe('curation prompt scope', () => {
  const input = {
    page: { id: 'w:a.md', title: 'A', type: 'entity', tags: [], body: 'x', truncated: false },
    findings: [],
    taxonomy: [],
    candidates: [],
  };

  it('tells the model to do only what a direction asks [unit]', () => {
    expect(buildCurationPrompt({ ...input, direction: 'tidy' })).to.contain(
      'Change nothing it does not ask for',
    );
    expect(buildCurationPrompt(input)).to.not.contain('Change nothing it does not ask for');
  });
});

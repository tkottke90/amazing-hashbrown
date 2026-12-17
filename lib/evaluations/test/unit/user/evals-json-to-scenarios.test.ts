import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import {
  evalsJsonToScenarios,
  type FileResolver,
} from '../../../src/user/evals-json-to-scenarios.js';

const none: FileResolver = () => ({ kind: 'missing' });

describe('evalsJsonToScenarios', () => {
  it('turns numeric ids into strings and carries Statements across [unit]', () => {
    const [c] = evalsJsonToScenarios(
      [{ id: 1, prompt: 'p', expected_output: 'e', assertions: ['a'] }],
      none,
    );
    assert.ok(c?.ok);
    if (!c?.ok) return;
    assert.equal(c.id, '1');
    assert.deepEqual(c.scenario.statements, ['a']);
    assert.deepEqual(c.scenario.checks, []);
  });

  it('generates the same purpose every time so the content hash is stable [unit]', () => {
    const cases = [{ id: 1, prompt: 'p', expected_output: 'e', assertions: ['a', 'b'] }];
    assert.equal(
      evalsJsonToScenarios(cases, none)[0]?.purpose,
      evalsJsonToScenarios(cases, none)[0]?.purpose,
    );
  });

  it('inlines a text file as a fenced block labelled by filename [unit]', () => {
    const [c] = evalsJsonToScenarios(
      [{ id: 1, prompt: 'p', expected_output: 'e', files: ['a.txt'] }],
      () => ({ kind: 'text', content: 'hello' }),
    );
    assert.ok(c?.ok && c.scenario.prompt.includes('a.txt\n```\nhello\n```'));
  });

  it('uses a longer fence when the file contains a code fence [unit]', () => {
    const [c] = evalsJsonToScenarios(
      [{ id: 1, prompt: 'p', expected_output: 'e', files: ['a.md'] }],
      () => ({ kind: 'text', content: '```js\nx\n```' }),
    );
    assert.ok(c?.ok && c.scenario.prompt.includes('````\n```js'));
  });

  it('errors only the case with a missing file [unit]', () => {
    const out = evalsJsonToScenarios(
      [
        { id: 1, prompt: 'p', expected_output: 'e', files: ['gone.txt'] },
        { id: 2, prompt: 'p', expected_output: 'e' },
      ],
      none,
    );
    assert.equal(out[0]?.ok, false);
    assert.equal(out[1]?.ok, true);
  });

  it('errors on a binary file [unit]', () => {
    const [c] = evalsJsonToScenarios(
      [{ id: 1, prompt: 'p', expected_output: 'e', files: ['b.bin'] }],
      () => ({ kind: 'text', content: 'a\u0000b' }),
    );
    assert.ok(c && !c.ok && c.error.includes('binary'));
  });

  it('errors on an oversized file [unit]', () => {
    const [c] = evalsJsonToScenarios(
      [{ id: 1, prompt: 'p', expected_output: 'e', files: ['big.txt'] }],
      () => ({ kind: 'text', content: 'x'.repeat(20) }),
      { maxFileBytes: 10 },
    );
    assert.ok(c && !c.ok && c.error.includes('over the 10 byte limit'));
  });
});

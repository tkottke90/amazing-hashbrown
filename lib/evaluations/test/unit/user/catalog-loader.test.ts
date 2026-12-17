import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'mocha';
import { capabilityCatalog, loadBuiltInCatalog } from '../../../src/user/catalog-loader.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'catalog-'));
  writeFileSync(join(dir, 'CATALOG_VERSION'), '3\n');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const file = (id: string, capability = 'calls_tools', scenarioId = 's1') => `
evaluation:
  id: ${id}
  name: Name
  purpose: Why it matters
  capability: ${capability}
scenarios:
  - id: ${scenarioId}
    name: n
    purpose: p
    type: deterministic
    input: hi
    match: contains
    expected: hi
`;

describe('loadBuiltInCatalog', () => {
  it('reads the version and every Evaluation with its Capability [unit]', async () => {
    writeFileSync(join(dir, 'a.yaml'), file('ev-a'));
    writeFileSync(join(dir, 'b.yaml'), file('ev-b', 'writes_well'));
    const c = await loadBuiltInCatalog(dir);
    assert.equal(c.version, '3');
    assert.deepEqual(
      c.evaluations.map((e) => [e.id, e.capability]),
      [
        ['ev-a', 'calls_tools'],
        ['ev-b', 'writes_well'],
      ],
    );
  });

  it('fails when the version file is missing [unit]', async () => {
    rmSync(join(dir, 'CATALOG_VERSION'));
    await assert.rejects(loadBuiltInCatalog(dir), /CATALOG_VERSION/);
  });

  it('rejects an Evaluation that declares two Capabilities [unit]', async () => {
    writeFileSync(join(dir, 'a.yaml'), file('ev-a', '[calls_tools, writes_well]'));
    await assert.rejects(loadBuiltInCatalog(dir), /capability/);
  });

  it('rejects an unknown Capability [unit]', async () => {
    writeFileSync(join(dir, 'a.yaml'), file('ev-a', 'makes_coffee'));
    await assert.rejects(loadBuiltInCatalog(dir), /capability/);
  });

  it('rejects a Scenario with no purpose [unit]', async () => {
    writeFileSync(join(dir, 'a.yaml'), file('ev-a').replace('    purpose: p\n', ''));
    await assert.rejects(loadBuiltInCatalog(dir), /purpose/);
  });

  it('rejects duplicate Evaluation ids across files [unit]', async () => {
    writeFileSync(join(dir, 'a.yaml'), file('ev-a'));
    writeFileSync(join(dir, 'b.yaml'), file('ev-a'));
    await assert.rejects(loadBuiltInCatalog(dir), /Duplicate built-in evaluation/);
  });

  it('rejects duplicate Scenario ids inside one file [unit]', async () => {
    const twice = file('ev-a') + file('x').split('scenarios:\n')[1];
    writeFileSync(join(dir, 'a.yaml'), twice);
    await assert.rejects(loadBuiltInCatalog(dir), /Duplicate scenario id/);
  });

  it('rejects malformed YAML [unit]', async () => {
    writeFileSync(join(dir, 'a.yaml'), 'evaluation: [unclosed');
    await assert.rejects(loadBuiltInCatalog(dir), /Failed to parse YAML/);
  });

  it('ignores non-YAML files [unit]', async () => {
    mkdirSync(join(dir, 'sub'));
    writeFileSync(join(dir, 'README.md'), 'x');
    assert.equal((await loadBuiltInCatalog(dir)).evaluations.length, 0);
  });
});

describe('capabilityCatalog', () => {
  it('groups Evaluation ids by Capability and leaves empty ones empty [unit]', async () => {
    writeFileSync(join(dir, 'a.yaml'), file('ev-a'));
    const map = capabilityCatalog(await loadBuiltInCatalog(dir));
    assert.deepEqual(map.calls_tools, ['ev-a']);
    assert.deepEqual(map.writes_well, []);
  });
});

describe('the shipped Built-In catalog', () => {
  it('loads and validates [unit]', async () => {
    const shipped = resolve(import.meta.dirname, '../../../../../evaluations/builtin');
    const c = await loadBuiltInCatalog(shipped);
    assert.ok(c.version.length > 0);
  });
});

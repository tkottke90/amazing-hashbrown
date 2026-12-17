import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, before } from 'mocha';
import { expect } from 'chai';
import { loadBuiltInCatalog, CAPABILITY_IDS, type BuiltInCatalog } from '@tkottke90/evaluations';
import { evalTools } from '../../agents/eval-harness.js';

// The shipped catalog (evaluations/builtin) is data, not code, but a bad edit silently
// changes every Verdict. These checks keep it loadable and honest about what it offers.
const dir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../evaluations/builtin',
);
const toolNames = new Set(evalTools.map((t) => String((t as { name?: unknown }).name)));

describe('shipped Built-In catalog', () => {
  let catalog: BuiltInCatalog;
  before(async () => {
    catalog = await loadBuiltInCatalog(dir);
  });

  it('offers at least one Evaluation for every Capability, or that Capability could never be assessed [unit]', () => {
    for (const id of CAPABILITY_IDS) {
      expect(
        catalog.evaluations.some((e) => e.capability === id),
        `no Built-In Evaluation for ${id}`,
      ).to.equal(true);
    }
  });

  it('gives every Scenario a purpose, so a failing one says why it matters [unit]', () => {
    for (const e of catalog.evaluations) {
      for (const s of e.scenarios) {
        expect(s.purpose?.trim(), `${e.id}/${s.id} has no purpose`)
          .to.be.a('string')
          .and.not.equal('');
      }
    }
  });

  it('never uses a human-scored Scenario, which a user could not finish [unit]', () => {
    const humans = catalog.evaluations.flatMap((e) =>
      e.scenarios.filter((s) => s.type === 'human').map((s) => s.id),
    );
    expect(humans).to.deep.equal([]);
  });

  it('uses each Scenario id once across the whole catalog, so Trials never collide [unit]', () => {
    const ids = catalog.evaluations.flatMap((e) => e.scenarios.map((s) => s.id));
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).to.deep.equal([]);
  });

  it('only names tools the eval harness actually offers, or the Scenario could never pass [unit]', () => {
    const missing: string[] = [];
    for (const e of catalog.evaluations) {
      for (const s of e.scenarios) {
        const named: string[] = [];
        if ('tool' in s && typeof s.tool === 'string') named.push(s.tool.replace(/^!/, ''));
        if ('turns' in s && Array.isArray(s.turns)) {
          for (const t of s.turns)
            if ('tool' in t && typeof t.tool === 'string') named.push(t.tool);
        }
        for (const n of named) if (!toolNames.has(n)) missing.push(`${e.id}/${s.id}: ${n}`);
      }
    }
    expect(missing).to.deep.equal([]);
  });
});

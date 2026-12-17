import { describe, it, beforeEach, afterEach } from 'mocha';
import { expect } from 'chai';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { StoredEvalCase } from '@tkottke90/evaluations';
import type { Skill } from '@tkottke90/skills-manager';
import {
  currentSkillHash,
  loadSkillPlanInput,
  skillFileResolver,
  type SkillPlanDeps,
} from './skill-plan-input.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'skill-plan-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const evalCase = (id: number): StoredEvalCase => ({ id, prompt: 'p', expected_output: 'e' });

const deps = (
  o: Partial<SkillPlanDeps> & { evals?: StoredEvalCase[] | 'none' } = {},
): SkillPlanDeps => ({
  manager: {
    load: async (name) =>
      ({ name, path: dir, frontmatter: { tools: 'read_file, write_file' } }) as unknown as Skill,
    loadEvals: async (name) => {
      if (o.evals === 'none') throw new Error(`No evals found for skill "${name}"`);
      return { skill_name: name, evals: o.evals ?? [evalCase(1)] };
    },
  },
  expand: async () => ({ ok: true, text: 'expanded' }),
  customCases: () => [evalCase(9)],
  isBuiltInSkill: (name) => name === 'create-skill',
  catalogVersion: '1',
  ...o,
});

describe('loadSkillPlanInput', () => {
  it("reads a user skill's evals.json cases and its gated tool names [unit]", async () => {
    const out = await loadSkillPlanInput(deps(), { skill: 'mine' });
    expect(out.ok && out.input.cases.map((c) => c.id)).to.deep.equal([1]);
    expect(out.ok && out.input.gatedToolNames).to.deep.equal(['read_file', 'write_file']);
    expect(out.ok && out.input.expandedSkillText).to.equal('expanded');
    expect(out.ok && out.input.evaluationId).to.equal('skill:mine');
  });

  it('ignores the custom flag for a user skill, which has no read-only evals.json [unit]', async () => {
    const out = await loadSkillPlanInput(deps(), { skill: 'mine', custom: true });
    expect(out.ok && out.usesCustomCases).to.equal(false);
  });

  it("reads a built-in skill's own evals.json unless custom is asked for [unit]", async () => {
    const own = await loadSkillPlanInput(deps(), { skill: 'create-skill' });
    expect(own.ok && own.input.cases.map((c) => c.id)).to.deep.equal([1]);
    const custom = await loadSkillPlanInput(deps(), { skill: 'create-skill', custom: true });
    expect(custom.ok && custom.input.cases.map((c) => c.id)).to.deep.equal([9]);
    expect(custom.ok && custom.input.evaluationId).to.equal('skill:create-skill:custom');
    expect(custom.ok && custom.input.evaluationName).to.equal('create-skill (custom)');
  });

  it('reports no_cases when a skill has no evals.json or no cases [unit]', async () => {
    expect(await loadSkillPlanInput(deps({ evals: 'none' }), { skill: 'mine' })).to.deep.equal({
      ok: false,
      reason: 'no_cases',
    });
    expect(await loadSkillPlanInput(deps({ evals: [] }), { skill: 'mine' })).to.deep.equal({
      ok: false,
      reason: 'no_cases',
    });
  });

  it('reports skill_not_found when the skill cannot be loaded or expanded [unit]', async () => {
    const missing = deps();
    missing.manager.load = async () => {
      throw new Error('nope');
    };
    expect(await loadSkillPlanInput(missing, { skill: 'x' })).to.deep.equal({
      ok: false,
      reason: 'skill_not_found',
    });
    const unexpandable = deps({ expand: async () => ({ ok: false }) });
    expect(await loadSkillPlanInput(unexpandable, { skill: 'x' })).to.deep.equal({
      ok: false,
      reason: 'skill_not_found',
    });
  });

  it('rethrows an unexpected evals read failure instead of hiding it as no cases [unit]', async () => {
    const broken = deps();
    broken.manager.loadEvals = async () => {
      throw new Error('disk on fire');
    };
    let caught: unknown;
    try {
      await loadSkillPlanInput(broken, { skill: 'mine' });
    } catch (err) {
      caught = err;
    }
    expect((caught as Error).message).to.equal('disk on fire');
  });
});

describe('skillFileResolver', () => {
  it('reads a text file inside the skill folder [unit]', () => {
    mkdirSync(join(dir, 'refs'));
    writeFileSync(join(dir, 'refs', 'a.txt'), 'hello');
    expect(skillFileResolver(dir)('refs/a.txt')).to.deep.equal({ kind: 'text', content: 'hello' });
  });

  it('treats a missing file or a directory as missing [unit]', () => {
    mkdirSync(join(dir, 'refs'));
    expect(skillFileResolver(dir)('nope.txt')).to.deep.equal({ kind: 'missing' });
    expect(skillFileResolver(dir)('refs')).to.deep.equal({ kind: 'missing' });
  });

  it('refuses a path that climbs out of the skill folder [unit]', () => {
    writeFileSync(join(dir, '..', 'outside-secret.txt'), 'secret');
    try {
      expect(skillFileResolver(dir)('../outside-secret.txt')).to.deep.equal({ kind: 'missing' });
    } finally {
      rmSync(join(dir, '..', 'outside-secret.txt'), { force: true });
    }
  });
});

describe('currentSkillHash', () => {
  it('is stable for the same skill and changes with its expanded text or its gated tools [unit]', async () => {
    const same = await currentSkillHash(deps(), 'mine');
    expect(same).to.be.a('string');
    expect(await currentSkillHash(deps(), 'mine')).to.equal(same);
    expect(
      await currentSkillHash(deps({ expand: async () => ({ ok: true, text: 'other' }) }), 'mine'),
    ).to.not.equal(same);
    const retooled = deps();
    retooled.manager.load = async (name) =>
      ({ name, path: dir, frontmatter: { tools: 'read_file' } }) as unknown as Skill;
    expect(await currentSkillHash(retooled, 'mine')).to.not.equal(same);
  });

  it('matches the hash a plan for the same skill carries [unit]', async () => {
    const loaded = await loadSkillPlanInput(deps(), { skill: 'mine' });
    const { skillContentHash } = await import('@tkottke90/evaluations');
    expect(await currentSkillHash(deps(), 'mine')).to.equal(
      loaded.ok
        ? skillContentHash({
            expandedSkillText: loaded.input.expandedSkillText,
            gatedToolNames: loaded.input.gatedToolNames,
          })
        : null,
    );
  });

  it('is null when the skill is gone or cannot expand [unit]', async () => {
    const gone = deps();
    gone.manager.load = async () => {
      throw new Error('missing');
    };
    expect(await currentSkillHash(gone, 'x')).to.equal(null);
    expect(await currentSkillHash(deps({ expand: async () => ({ ok: false }) }), 'x')).to.equal(
      null,
    );
  });
});

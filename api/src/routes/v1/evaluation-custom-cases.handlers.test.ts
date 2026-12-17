import { describe, it, beforeEach, afterEach } from 'mocha';
import { expect } from 'chai';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase, type SqliteDatabase } from '@tkottke90/llm-common-types/db';
import { UserEvaluationsStore } from '@tkottke90/evaluations';
import {
  deleteCustomCaseHandler,
  listCustomCasesHandler,
  upsertCustomCaseHandler,
  type CustomCaseDeps,
} from './evaluation-custom-cases.handlers.js';

let dir: string;
let db: SqliteDatabase;
let deps: CustomCaseDeps;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'eval-custom-'));
  db = openDatabase(join(dir, 'test.db'));
  deps = {
    store: new UserEvaluationsStore(db),
    skillExists: (name) => ['create-skill', 'mine'].includes(name),
    isBuiltInSkill: (name) => name === 'create-skill',
    now: () => '2026-12-17T00:00:00Z',
  };
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const goodCase = {
  id: 'c1',
  prompt: 'do it',
  expected_output: 'done',
  assertions: ['It is done'],
  checks: [{ kind: 'contains', text: 'done' }],
};

describe('custom cases for built-in skills', () => {
  it('round-trips a case through upsert and list [unit]', () => {
    expect(upsertCustomCaseHandler(deps, 'create-skill', goodCase).ok).to.equal(true);
    const out = listCustomCasesHandler(deps, 'create-skill');
    expect(out.ok && out.data).to.deep.equal([goodCase]);
  });

  it('replaces a case with the same id instead of duplicating it [unit]', () => {
    upsertCustomCaseHandler(deps, 'create-skill', goodCase);
    upsertCustomCaseHandler(deps, 'create-skill', { ...goodCase, prompt: 'changed' });
    const out = listCustomCasesHandler(deps, 'create-skill');
    expect(out.ok && out.data).to.have.length(1);
    expect(out.ok && out.data[0]!.prompt).to.equal('changed');
  });

  it('rejects an invalid case with field errors and stores nothing [unit]', () => {
    const out = upsertCustomCaseHandler(deps, 'create-skill', {
      ...goodCase,
      checks: [{ kind: 'telepathy' }],
    });
    expect(out).to.deep.include({ ok: false, status: 400 });
    const listed = listCustomCasesHandler(deps, 'create-skill');
    expect(listed.ok && listed.data).to.have.length(0);
  });

  it('deletes a case and 404s a case that is not there [unit]', () => {
    upsertCustomCaseHandler(deps, 'create-skill', goodCase);
    expect(deleteCustomCaseHandler(deps, 'create-skill', 'c1')).to.deep.equal({
      ok: true,
      data: { deleted: true },
    });
    expect(deleteCustomCaseHandler(deps, 'create-skill', 'c1')).to.deep.include({
      status: 404,
      code: 'case_not_found',
    });
  });

  it('answers 404 for an unknown skill [unit]', () => {
    expect(listCustomCasesHandler(deps, 'ghost')).to.deep.include({ status: 404 });
  });

  it('points a user skill at its own evals instead of storing a second copy [unit]', () => {
    for (const out of [
      listCustomCasesHandler(deps, 'mine'),
      upsertCustomCaseHandler(deps, 'mine', goodCase),
      deleteCustomCaseHandler(deps, 'mine', 'c1'),
    ]) {
      expect(out).to.deep.include({ ok: false, status: 409, code: 'not_builtin_skill' });
    }
  });
});

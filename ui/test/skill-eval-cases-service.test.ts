jest.mock('@/services/evaluations-api');
jest.mock('@/services/skills-manage-api');

import { addCaseToSkill } from '@/services/skill-eval-cases';
import * as evalApi from '@/services/evaluations-api';
import * as skillsApi from '@/services/skills-manage-api';
import { RequestError } from '@/utils/fetch.utils';

const e = evalApi as jest.Mocked<typeof evalApi>;
const s = skillsApi as jest.Mocked<typeof skillsApi>;
const newCase = { id: 'n', prompt: 'p', expected_output: '', assertions: ['ok'] };

beforeEach(() => jest.clearAllMocks());

describe('addCaseToSkill', () => {
  it("puts a built-in skill's case in its Custom Evaluation, leaving evals.json alone", async () => {
    e.listCustomCases.mockResolvedValue([]);
    await addCaseToSkill('create-skill', newCase);
    expect(e.saveCustomCase).toHaveBeenCalledWith('create-skill', newCase);
    expect(s.saveSkillEvals).not.toHaveBeenCalled();
  });

  it("appends to a user skill's own evals.json, keeping its existing cases", async () => {
    e.listCustomCases.mockRejectedValue(
      new RequestError('no', 409, undefined, 'not_builtin_skill'),
    );
    const old = { id: 1, prompt: 'old', expected_output: '' };
    s.fetchSkillEvals.mockResolvedValue({ skill_name: 'mine', evals: [old] });
    await addCaseToSkill('mine', newCase);
    expect(s.saveSkillEvals).toHaveBeenCalledWith('mine', {
      skill_name: 'mine',
      evals: [old, newCase],
    });
  });

  it('surfaces any other failure instead of silently writing elsewhere', async () => {
    e.listCustomCases.mockRejectedValue(
      new RequestError('gone', 404, undefined, 'skill_not_found'),
    );
    await expect(addCaseToSkill('x', newCase)).rejects.toThrow('gone');
    expect(s.saveSkillEvals).not.toHaveBeenCalled();
  });
});

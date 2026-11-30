import { describe, it } from 'mocha';
import { expect } from 'chai';
import { sanitizeRemoteUrl, stampGitAnchor } from './wiki-git-anchor.js';
import type { ExecFileFn } from './workspace-provision.js';
import type { WorkspaceStore } from './workspace-store.js';

function storeWith(workspace: unknown): WorkspaceStore {
  return { getWorkspace: () => workspace } as unknown as WorkspaceStore;
}

// Answers `rev-parse HEAD` and `ls-files` like git would.
function gitStub(opts: { head?: string | null; tracked?: string[] }): ExecFileFn {
  return (async (_cmd: string, args: string[]) => {
    if (args[0] === 'rev-parse') {
      if (opts.head === null) throw new Error('no commits');
      return { stdout: `${opts.head ?? 'abc123'}\n`, stderr: '' };
    }
    return { stdout: (opts.tracked ?? []).join('\0') + '\0', stderr: '' };
  }) as unknown as ExecFileFn;
}

const gitWorkspace = { location: '/work/repo', git: true, remoteUrl: null };

describe('services/wiki-git-anchor', () => {
  describe('sanitizeRemoteUrl()', () => {
    it('drops credentials embedded in an https remote [unit]', () => {
      expect(sanitizeRemoteUrl('https://user:secret@github.com/org/repo.git')).to.equal(
        'https://github.com/org/repo.git',
      );
    });

    it('leaves an scp-style remote untouched [unit]', () => {
      expect(sanitizeRemoteUrl('git@github.com:org/repo.git')).to.equal(
        'git@github.com:org/repo.git',
      );
    });
  });

  describe('stampGitAnchor()', () => {
    it('returns nothing without a workspace [unit]', async () => {
      expect(await stampGitAnchor({ store: storeWith(null), workspaceId: undefined })).to.equal(
        undefined,
      );
    });

    it('returns nothing for a workspace that is not git-backed [unit]', async () => {
      const store = storeWith({ ...gitWorkspace, git: false });
      expect(await stampGitAnchor({ store, workspaceId: 'w' })).to.equal(undefined);
    });

    it('returns nothing for a repository with no commits yet [unit]', async () => {
      const result = await stampGitAnchor({
        store: storeWith(gitWorkspace),
        workspaceId: 'w',
        execFileFn: gitStub({ head: null }),
      });
      expect(result).to.equal(undefined);
    });

    it('stamps repo, HEAD commit and only the paths git recognizes [unit]', async () => {
      const result = await stampGitAnchor({
        store: storeWith(gitWorkspace),
        workspaceId: 'w',
        proposedPaths: ['./src/a.ts', 'invented.ts', '/work/repo/src/b.ts', '/etc/passwd'],
        execFileFn: gitStub({ head: 'deadbeef', tracked: ['src/a.ts', 'src/b.ts'] }),
      });
      expect(result).to.deep.equal({
        repo: { location: '/work/repo' },
        commit: 'deadbeef',
        paths: ['src/a.ts', 'src/b.ts'],
      });
    });

    it('stamps an empty path list when the model proposed none [unit]', async () => {
      const result = await stampGitAnchor({
        store: storeWith(gitWorkspace),
        workspaceId: 'w',
        execFileFn: gitStub({}),
      });
      expect(result?.paths).to.deep.equal([]);
    });

    it('records the remote URL without its credentials [unit]', async () => {
      const result = await stampGitAnchor({
        store: storeWith({ ...gitWorkspace, remoteUrl: 'https://u:tok@host.com/o/r.git' }),
        workspaceId: 'w',
        execFileFn: gitStub({}),
      });
      expect(result?.repo.remoteUrl).to.equal('https://host.com/o/r.git');
    });
  });
});

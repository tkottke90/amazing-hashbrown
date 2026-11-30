import path from 'node:path';
import type { GitAnchor } from '@tkottke90/llm-wiki';
import type { ExecFileFn } from './workspace-provision.js';
import type { WorkspaceStore } from './workspace-store.js';
import { getHeadCommit, listRecognizedPaths } from './workspace-git.js';

// A workspace's remote URL can embed credentials (https://user:token@host/...).
// The anchor is written into page frontmatter that the agent reads back, so
// the credentials are dropped. An scp-style remote (git@host:org/repo.git) is
// not a URL, throws here, and carries no secret, so it passes through as is.
export function sanitizeRemoteUrl(remoteUrl: string): string {
  try {
    const url = new URL(remoteUrl);
    url.username = '';
    url.password = '';
    return url.toString();
  } catch {
    return remoteUrl;
  }
}

// A model may name a file with a leading "./", or by an absolute path inside
// the workspace. Both are reduced to the repo-relative form git lists. A path
// outside the workspace has no repo-relative form and is dropped.
function toRepoRelative(location: string, candidate: string): string | undefined {
  const trimmed = candidate.trim();
  if (!trimmed) return undefined;
  if (path.isAbsolute(trimmed)) {
    const relative = path.relative(location, trimmed);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return undefined;
    return relative.split(path.sep).join('/');
  }
  return trimmed.replace(/^(\.\/)+/, '');
}

export interface StampGitAnchorParams {
  store: WorkspaceStore;
  // The workspace the write happens from. Without one there is no repository to
  // anchor to (global chat, a workspace-less task).
  workspaceId: string | undefined;
  // Repository files the writing agent says the page is about. Only the ones git
  // recognizes are kept, so a weak model that names none, or wrong ones, simply
  // yields an anchor with no paths.
  proposedPaths?: string[];
  // Test-only escape hatch, same pattern as workspace-git.ts's own helpers.
  execFileFn?: ExecFileFn;
}

// Where a page's subject lived when it was written: the repository, its HEAD
// commit, and the files the page is about. Stamped by code, never supplied by
// the model, because a model cannot be trusted to write an exact commit.
// undefined when there is nothing to anchor to: no workspace, a workspace that
// is not git-backed, or a repository with no commits yet.
export async function stampGitAnchor(params: StampGitAnchorParams): Promise<GitAnchor | undefined> {
  const { store, workspaceId, proposedPaths = [], execFileFn } = params;
  if (!workspaceId) return undefined;
  const workspace = store.getWorkspace(workspaceId);
  if (!workspace?.git) return undefined;

  const commit = await getHeadCommit(workspace.location, execFileFn);
  if (!commit) return undefined;

  const candidates = proposedPaths
    .map((p) => toRepoRelative(workspace.location, p))
    .filter((p): p is string => p !== undefined);
  const paths = await listRecognizedPaths(workspace.location, candidates, execFileFn);

  return {
    repo: {
      location: workspace.location,
      ...(workspace.remoteUrl ? { remoteUrl: sanitizeRemoteUrl(workspace.remoteUrl) } : {}),
    },
    commit,
    paths,
  };
}

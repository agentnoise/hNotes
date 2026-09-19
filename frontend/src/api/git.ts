// §62 Git Integration — workspace repo status / init / commit.

import { request } from './http';
import type { GitStatus, GitCommitResponse } from '@app-types/index';

function rootQ(root?: string): string {
  return root ? `?root=${encodeURIComponent(root)}` : '';
}

/** Repo status. Never errors on a non-repo (returns initialized:false). */
export async function getGitStatus(root?: string): Promise<GitStatus> {
  return request<GitStatus>(`/git/status${rootQ(root)}`);
}

/** Initialize git for the workspace (idempotent). Returns the new status. */
export async function gitInit(root?: string): Promise<GitStatus> {
  return request<GitStatus>(`/git/init${rootQ(root)}`, { method: 'POST' });
}

/** Commit everything (dual-writes DB dumps first). */
export async function gitCommit(message: string, root?: string): Promise<GitCommitResponse> {
  return request<GitCommitResponse>(`/git/commit${rootQ(root)}`, {
    method: 'POST',
    body: JSON.stringify({ message }),
  });
}

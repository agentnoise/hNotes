// §62 Git Integration — workspace repo status / init / commit.

import { request } from './http';
import type { GitStatus, GitCommitResponse, GitCommit } from '@app-types/index';

function rootQ(root?: string): string {
  return root ? `?root=${encodeURIComponent(root)}` : '';
}

function params(obj: Record<string, string | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(obj)) if (v !== undefined && v !== '') p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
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

/** Commit history (newest first). With `path`, only commits touching that file. */
export async function gitLog(path?: string, root?: string, limit?: number): Promise<GitCommit[]> {
  return request<GitCommit[]>(
    `/git/log${params({ root, path, limit: limit?.toString() })}`,
  );
}

/** Unified diff for a file at a revision vs its parent. */
export async function gitDiff(rev: string, path: string, root?: string): Promise<string> {
  const res = await request<{ patch: string }>(`/git/diff${params({ root, rev, path })}`);
  return res.patch;
}

/** Restore a file to its content at a revision (rebuilds the DB for a dump). */
export async function gitRestore(rev: string, path: string, root?: string): Promise<GitStatus> {
  return request<GitStatus>(`/git/restore${rootQ(root)}`, {
    method: 'POST',
    body: JSON.stringify({ rev, path }),
  });
}

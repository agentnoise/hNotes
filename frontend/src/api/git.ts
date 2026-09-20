// §62 Git Integration — workspace repo status / init / commit.

import { request } from './http';
import type {
  GitStatus,
  GitCommitResponse,
  GitCommit,
  GitRemoteInfo,
  GitPushResponse,
  GitPullResponse,
} from '@app-types/index';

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

/** The workspace's origin URL + non-secret credential info. */
export async function getGitRemote(root?: string): Promise<GitRemoteInfo> {
  return request<GitRemoteInfo>(`/git/remote${rootQ(root)}`);
}

/**
 * Set the origin URL and optionally store the push token. Omit `token` to keep
 * the existing one; pass a non-empty string to replace it.
 */
export async function setGitRemote(
  url: string,
  opts: { username?: string; token?: string } = {},
  root?: string,
): Promise<GitRemoteInfo> {
  return request<GitRemoteInfo>(`/git/remote${rootQ(root)}`, {
    method: 'POST',
    body: JSON.stringify({ url, username: opts.username, token: opts.token }),
  });
}

/** Push the current branch to origin over HTTPS (uses the stored token). */
export async function gitPush(root?: string): Promise<GitPushResponse> {
  return request<GitPushResponse>(`/git/push${rootQ(root)}`, { method: 'POST' });
}

/** Fetch origin, refreshing ahead/behind. Returns the updated status. */
export async function gitFetch(root?: string): Promise<GitStatus> {
  return request<GitStatus>(`/git/fetch${rootQ(root)}`, { method: 'POST' });
}

/** Fetch + fast-forward the current branch (rebuilds databases from dumps). */
export async function gitPull(root?: string): Promise<GitPullResponse> {
  return request<GitPullResponse>(`/git/pull${rootQ(root)}`, { method: 'POST' });
}

/** Remove the origin remote and forget its stored token. */
export async function disconnectGitRemote(root?: string): Promise<GitRemoteInfo> {
  return request<GitRemoteInfo>(`/git/remote${rootQ(root)}`, { method: 'DELETE' });
}

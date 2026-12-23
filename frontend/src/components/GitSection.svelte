<script lang="ts">
  /**
   * GitSection (§62) — Settings → Sync / Git. Enable git for the workspace,
   * commit the current state ("Commit now"), configure an HTTPS remote, and
   * push (§62 Phase 2). History/diff/restore is per-note (Phase 1b); pull +
   * conflict UX land in Phase 2b/2c.
   */
  import { onMount } from 'svelte';
  import {
    getGitStatus,
    gitInit,
    gitCommit,
    getGitRemote,
    setGitRemote,
    gitPush,
    gitFetch,
    gitPull,
    disconnectGitRemote,
  } from '@api/client';
  import type { GitStatus, GitRemoteInfo } from '@app-types/index';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { showToast } from '@stores/toast.svelte';
  import GitBranch from 'lucide-svelte/icons/git-branch';
  import CheckCircle from 'lucide-svelte/icons/check-circle';

  let status = $state<GitStatus | null>(null);
  let loading = $state(true);
  let busy = $state(false);
  let message = $state('');

  // Remote config (Phase 2a). `remoteToken` is write-only — a stored token is
  // never returned, only its presence (`remote.has_token`).
  let remote = $state<GitRemoteInfo | null>(null);
  let remoteUrl = $state('');
  let remoteUser = $state('');
  let remoteToken = $state('');
  let savingRemote = $state(false);
  let pushing = $state(false);
  let pulling = $state(false);
  let disconnecting = $state(false);

  const root = (): string | undefined => getActiveWorkspace()?.root_path;

  // Push/pull need both a remote URL and a stored token.
  const ready = $derived(!!remote?.url && !!remote?.has_token);

  async function refresh(): Promise<void> {
    try {
      status = await getGitStatus(root());
      if (status.initialized) await refreshRemote();
    } catch {
      status = null;
    } finally {
      loading = false;
    }
  }

  async function refreshRemote(): Promise<void> {
    try {
      remote = await getGitRemote(root());
      remoteUrl = remote.url ?? '';
      remoteUser = remote.username ?? '';
    } catch {
      remote = null;
    }
  }

  onMount(refresh);

  async function saveRemote(): Promise<void> {
    if (!remoteUrl.trim()) {
      showToast('Enter a remote URL first');
      return;
    }
    savingRemote = true;
    try {
      remote = await setGitRemote(
        remoteUrl.trim(),
        {
          username: remoteUser.trim() || undefined,
          token: remoteToken || undefined,
        },
        root(),
      );
      remoteToken = '';
      showToast('Remote saved');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not save remote');
    } finally {
      savingRemote = false;
    }
  }

  async function push(): Promise<void> {
    pushing = true;
    try {
      const res = await gitPush(root());
      showToast(`Pushed ${res.branch} to origin`);
      // Refresh ahead/behind against the new remote tip.
      await fetch();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Push failed');
    } finally {
      pushing = false;
    }
  }

  async function fetch(): Promise<void> {
    try {
      status = await gitFetch(root());
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Fetch failed');
    }
  }

  async function pull(): Promise<void> {
    pulling = true;
    try {
      const res = await gitPull(root());
      status = res.status;
      if (res.conflicts.length > 0) {
        const n = res.conflicts.length;
        showToast(
          `Merged with ${n} conflict${n === 1 ? '' : 's'} — your version kept; ` +
            `remote saved as .conflict (${res.conflicts.join(', ')})`,
        );
      } else if (res.merged) {
        showToast(`Merged origin into ${res.branch}`);
      } else if (res.changed) {
        showToast(`Pulled ${res.branch} from origin`);
      } else {
        showToast('Already up to date');
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Pull failed');
    } finally {
      pulling = false;
    }
  }

  async function disconnect(): Promise<void> {
    disconnecting = true;
    try {
      remote = await disconnectGitRemote(root());
      remoteUrl = '';
      remoteUser = '';
      remoteToken = '';
      showToast('Remote disconnected');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not disconnect');
    } finally {
      disconnecting = false;
    }
  }

  async function enable(): Promise<void> {
    busy = true;
    try {
      status = await gitInit(root());
      await refreshRemote();
      showToast('Git enabled for this workspace');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not enable git');
    } finally {
      busy = false;
    }
  }

  async function commit(): Promise<void> {
    busy = true;
    try {
      const res = await gitCommit(message.trim(), root());
      status = res.status;
      showToast(res.committed ? `Committed ${res.committed}` : 'Nothing to commit');
      if (res.committed) message = '';
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Commit failed');
    } finally {
      busy = false;
    }
  }
</script>

<div class="git-section">
  <h3 class="section-heading"><GitBranch size={16} strokeWidth={1.75} /> Sync / Git</h3>
  <p class="blurb">
    Back this workspace with a git repository — commit note history and browse
    past versions. Each database is saved as text in a <code>.jsonl</code> file
    next to it, so changes can be compared and merged row by row.
  </p>

  {#if loading}
    <p class="status-line">Checking…</p>
  {:else if !status?.initialized}
    <button class="btn-confirm" onclick={enable} disabled={busy}>
      {busy ? 'Enabling…' : 'Enable git for this workspace'}
    </button>
  {:else}
    <div class="status-line">
      {#if status.dirty}
        <span class="dot dirty"></span>
        {status.changed} uncommitted change{status.changed === 1 ? '' : 's'}
      {:else}
        <span class="dot clean"><CheckCircle size={13} strokeWidth={2} /></span>
        Working tree clean
      {/if}
      <span class="sep">·</span>
      {status.commits} commit{status.commits === 1 ? '' : 's'}
      {#if status.ahead > 0}
        <span class="sep">·</span>
        <span class="track ahead" title="Commits not yet pushed">↑{status.ahead}</span>
      {/if}
      {#if status.behind > 0}
        <span class="sep">·</span>
        <span class="track behind" title="Commits on origin not yet pulled">↓{status.behind}</span>
      {/if}
    </div>
    {#if status.head_summary}
      <p class="head-summary">Latest: {status.head_summary}</p>
    {/if}

    <div class="commit-row">
      <input
        class="commit-input"
        type="text"
        bind:value={message}
        placeholder="Commit message (optional)"
        onkeydown={(e) => { if (e.key === 'Enter') commit(); }}
      />
      <button class="btn-confirm" onclick={commit} disabled={busy || !status.dirty}>
        {busy ? 'Committing…' : 'Commit now'}
      </button>
    </div>
    {#if !status.dirty}
      <p class="hint">Nothing to commit — make some edits first.</p>
    {/if}

    <div class="remote-block">
      <h4 class="sub-heading">Remote (push over HTTPS)</h4>
      <p class="hint">
        Set an <code>https://…</code> repository URL and a Personal Access Token.
        The token is encrypted with your PIN or password and never leaves this server.
      </p>

      <label class="field">
        <span class="field-label">Repository URL</span>
        <input
          class="commit-input"
          type="url"
          bind:value={remoteUrl}
          placeholder="https://github.com/you/notes.git"
        />
      </label>

      <label class="field">
        <span class="field-label">Username <span class="opt">(optional)</span></span>
        <input
          class="commit-input"
          type="text"
          bind:value={remoteUser}
          placeholder="git"
          autocomplete="off"
        />
      </label>

      <label class="field">
        <span class="field-label">
          Access token
          {#if remote?.has_token}<span class="opt">· stored — leave blank to keep</span>{/if}
        </span>
        <input
          class="commit-input"
          type="password"
          bind:value={remoteToken}
          placeholder={remote?.has_token ? '•••••••• (unchanged)' : 'ghp_… / glpat-…'}
          autocomplete="off"
        />
      </label>

      <div class="remote-actions">
        <button class="btn-secondary" onclick={saveRemote} disabled={savingRemote}>
          {savingRemote ? 'Saving…' : 'Save remote'}
        </button>
        <button
          class="btn-secondary"
          onclick={pull}
          disabled={pulling || !ready}
          title={ready ? 'Fetch and fast-forward from origin' : 'Set a remote URL and token first'}
        >
          {pulling ? 'Pulling…' : 'Pull'}
        </button>
        <button
          class="btn-confirm"
          onclick={push}
          disabled={pushing || !ready}
          title={!remote?.url
            ? 'Set a remote URL first'
            : !remote?.has_token
              ? 'Add an access token first'
              : 'Push the current branch to origin'}
        >
          {pushing ? 'Pushing…' : 'Push'}
        </button>
      </div>

      {#if remote?.url}
        <button class="disconnect" onclick={disconnect} disabled={disconnecting}>
          {disconnecting ? 'Disconnecting…' : 'Disconnect remote'}
        </button>
      {/if}
    </div>
  {/if}
</div>

<style>
  .section-heading {
    display: flex;
    align-items: center;
    gap: 6px;
    font-family: var(--font-disp);
    font-size: 22px;
    font-weight: 600;
    color: var(--color-text-heading);
    margin: 0 0 12px;
  }

  .blurb {
    font-size: 13px;
    line-height: 1.5;
    color: var(--color-text-secondary);
    margin: 0 0 16px;
  }

  .blurb code {
    font-family: var(--font-mono, monospace);
    font-size: 11px;
    background: var(--color-surface-secondary);
    padding: 1px 4px;
    border-radius: 3px;
  }

  .status-line {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    color: var(--color-text-primary);
    margin-bottom: 6px;
  }

  .dot {
    display: inline-flex;
    align-items: center;
    width: 14px;
    height: 14px;
    border-radius: 50%;
  }

  .dot.dirty {
    background: var(--color-interactive);
  }

  .dot.clean {
    color: var(--color-success);
  }

  .sep {
    color: var(--color-text-tertiary);
  }

  .head-summary {
    font-size: 12px;
    color: var(--color-text-tertiary);
    margin: 0 0 14px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .commit-row {
    display: flex;
    gap: 8px;
    margin-top: 10px;
  }

  .commit-input {
    flex: 1;
    padding: 7px 10px;
    font-size: 13px;
    font-family: var(--font-sans);
    color: var(--color-text-primary);
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-sm);
  }

  .hint {
    font-size: 12px;
    color: var(--color-text-tertiary);
    margin: 8px 0 0;
  }

  .remote-block {
    margin-top: 20px;
    padding-top: 16px;
    border-top: 1px solid var(--color-border-primary);
  }

  .sub-heading {
    font-size: 14px;
    font-weight: 600;
    color: var(--color-text-heading);
    margin: 0 0 4px;
  }

  .remote-block .hint code {
    font-family: var(--font-mono, monospace);
    font-size: 11px;
    background: var(--color-surface-secondary);
    padding: 1px 4px;
    border-radius: 3px;
  }

  .field {
    display: block;
    margin-top: 12px;
  }

  .field-label {
    display: block;
    font-size: 12px;
    font-weight: 500;
    color: var(--color-text-secondary);
    margin-bottom: 4px;
  }

  .field-label .opt {
    font-weight: 400;
    color: var(--color-text-tertiary);
  }

  .field .commit-input {
    width: 100%;
    box-sizing: border-box;
  }

  .remote-actions {
    display: flex;
    gap: 8px;
    margin-top: 14px;
  }

  .btn-secondary {
    padding: 7px 14px;
    font-size: 13px;
    font-family: var(--font-sans);
    color: var(--color-text-primary);
    background: var(--color-surface-secondary);
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-sm);
    cursor: pointer;
  }

  .btn-secondary:hover:not(:disabled) {
    background: var(--color-surface-tertiary);
  }

  .btn-secondary:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .track {
    font-variant-numeric: tabular-nums;
    font-weight: 600;
  }

  .track.ahead {
    color: var(--color-interactive);
  }

  .track.behind {
    color: var(--color-warning);
  }

  .disconnect {
    margin-top: 12px;
    padding: 0;
    font-size: 12px;
    font-family: var(--font-sans);
    color: var(--color-danger);
    background: none;
    border: none;
    cursor: pointer;
  }

  .disconnect:hover:not(:disabled) {
    text-decoration: underline;
  }

  .disconnect:disabled {
    opacity: 0.5;
    cursor: default;
  }
</style>

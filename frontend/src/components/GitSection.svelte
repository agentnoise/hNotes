<script lang="ts">
  /**
   * GitSection (§62) — Settings → Sync / Git. Enable git for the workspace,
   * commit the current state ("Commit now"), and see repo status. Push/pull and
   * history/restore are later phases.
   */
  import { onMount } from 'svelte';
  import { getGitStatus, gitInit, gitCommit } from '@api/client';
  import type { GitStatus } from '@app-types/index';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { showToast } from '@stores/toast.svelte';
  import GitBranch from 'lucide-svelte/icons/git-branch';
  import CheckCircle from 'lucide-svelte/icons/check-circle';

  let status = $state<GitStatus | null>(null);
  let loading = $state(true);
  let busy = $state(false);
  let message = $state('');

  const root = (): string | undefined => getActiveWorkspace()?.root_path;

  async function refresh(): Promise<void> {
    try {
      status = await getGitStatus(root());
    } catch {
      status = null;
    } finally {
      loading = false;
    }
  }

  onMount(refresh);

  async function enable(): Promise<void> {
    busy = true;
    try {
      status = await gitInit(root());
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
    past versions. Databases are versioned via deterministic <code>.sql</code>
    dumps; the binary files and derived indexes are ignored.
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
</style>

<script lang="ts">
  /**
   * GitHistoryModal (§62 Phase 1b) — per-note version history. Lists the
   * commits that touched the note, shows a diff for a selected commit, and
   * restores the note to that version (then signals the editor to reload).
   */
  import Modal from '@components/Modal.svelte';
  import {
    getIsOpen,
    getHistoryPath,
    closeGitHistory,
    notifyRestored,
  } from '@stores/gitHistoryModal.svelte';
  import { gitLog, gitDiff, gitRestore, getGitStatus } from '@api/client';
  import type { GitCommit } from '@app-types/index';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { showToast } from '@stores/toast.svelte';

  const titleId = 'git-history-title';

  let commits = $state<GitCommit[]>([]);
  let enabled = $state(true);
  let loading = $state(true);
  let selected = $state<GitCommit | null>(null);
  let diff = $state<string>('');
  let diffLoading = $state(false);
  let busy = $state(false);

  const root = (): string | undefined => getActiveWorkspace()?.root_path;

  // Load history whenever the modal opens for a (new) path.
  let loadedFor: string | null = null;
  $effect(() => {
    if (!getIsOpen()) {
      // Reset so reopening (even for the same note) re-fetches fresh history.
      loadedFor = null;
      return;
    }
    const path = getHistoryPath();
    if (!path || path === loadedFor) return;
    loadedFor = path;
    void load(path);
  });

  async function load(path: string): Promise<void> {
    loading = true;
    selected = null;
    diff = '';
    try {
      const status = await getGitStatus(root());
      enabled = status.initialized;
      commits = enabled ? await gitLog(path, root(), 100) : [];
    } catch {
      commits = [];
    } finally {
      loading = false;
    }
  }

  async function selectCommit(c: GitCommit): Promise<void> {
    selected = c;
    diffLoading = true;
    diff = '';
    const path = getHistoryPath();
    if (!path) return;
    try {
      diff = await gitDiff(c.full_id, path, root());
    } catch {
      diff = '(couldn’t load diff)';
    } finally {
      diffLoading = false;
    }
  }

  async function restore(): Promise<void> {
    const path = getHistoryPath();
    if (!selected || !path) return;
    busy = true;
    try {
      await gitRestore(selected.full_id, path, root());
      notifyRestored(path);
      showToast(`Restored to ${selected.id}`);
      closeGitHistory();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Restore failed');
    } finally {
      busy = false;
    }
  }

  function when(ts: number): string {
    return new Date(ts * 1000).toLocaleString();
  }

  function lineClass(line: string): string {
    if (line.startsWith('@@')) return 'hunk';
    if (line.startsWith('+')) return 'add';
    if (line.startsWith('-')) return 'del';
    if (line.startsWith('diff ') || line.startsWith('index ') || line.startsWith('--- ') || line.startsWith('+++ ')) return 'meta';
    return 'ctx';
  }
</script>

<Modal isOpen={getIsOpen()} onClose={closeGitHistory} {titleId}>
  <h3 id={titleId} class="modal-title">Version history</h3>

  {#if loading}
    <p class="gh-empty">Loading…</p>
  {:else if !enabled}
    <p class="gh-empty">Git isn’t enabled for this workspace. Enable it in Settings → Sync / Git.</p>
  {:else if commits.length === 0}
    <p class="gh-empty">No committed versions of this note yet.</p>
  {:else}
    <div class="gh-body">
      <ul class="gh-commits">
        {#each commits as c (c.full_id)}
          <li>
            <button class="gh-commit" class:active={selected?.full_id === c.full_id} onclick={() => selectCommit(c)}>
              <span class="gh-summary">{c.summary || '(no message)'}</span>
              <span class="gh-meta">{c.id} · {when(c.timestamp)}</span>
            </button>
          </li>
        {/each}
      </ul>

      <div class="gh-diff">
        {#if !selected}
          <p class="gh-empty">Select a version to see what changed.</p>
        {:else if diffLoading}
          <p class="gh-empty">Loading diff…</p>
        {:else}
          <div class="gh-diff-actions">
            <span class="gh-diff-label">Changes in {selected.id}</span>
            <button class="btn-confirm" onclick={restore} disabled={busy}>
              {busy ? 'Restoring…' : 'Restore this version'}
            </button>
          </div>
          <pre class="gh-patch">{#each diff.split('\n') as line}<span class="ln {lineClass(line)}">{line + '\n'}</span>{/each}</pre>
        {/if}
      </div>
    </div>
  {/if}
</Modal>

<style>
  .gh-empty {
    font-size: 13px;
    color: var(--color-text-tertiary);
    padding: 8px 0;
  }

  .gh-body {
    display: flex;
    gap: 12px;
    min-height: 320px;
    max-height: 60vh;
  }

  .gh-commits {
    list-style: none;
    margin: 0;
    padding: 0;
    width: 240px;
    flex-shrink: 0;
    overflow-y: auto;
    border-right: 1px solid var(--color-border-primary);
  }

  .gh-commit {
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: 100%;
    padding: 7px 8px;
    border: none;
    border-radius: var(--border-radius-sm);
    background: none;
    text-align: left;
    cursor: pointer;
    color: var(--color-text-primary);
  }

  .gh-commit:hover {
    background: var(--color-surface-secondary);
  }

  .gh-commit.active {
    background: var(--color-interactive-light);
  }

  .gh-summary {
    font-size: 13px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .gh-meta {
    font-size: 10px;
    color: var(--color-text-tertiary);
  }

  .gh-diff {
    flex: 1;
    min-width: 0;
    overflow: auto;
  }

  .gh-diff-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 8px;
  }

  .gh-diff-label {
    font-size: 12px;
    font-weight: 600;
    color: var(--color-text-secondary);
  }

  .gh-patch {
    margin: 0;
    font-family: var(--font-mono, monospace);
    font-size: 11px;
    line-height: 1.5;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .ln.add {
    background: var(--color-success-light);
    color: var(--color-success-text);
  }

  .ln.del {
    background: var(--color-danger-light);
    color: var(--color-danger);
  }

  .ln.hunk {
    color: var(--color-interactive);
  }

  .ln.meta {
    color: var(--color-text-tertiary);
  }
</style>

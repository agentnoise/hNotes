<script lang="ts">
  import { onMount } from 'svelte';
  import {
    getItems,
    isLoading,
    getError,
    isRestoring,
    isEmptying,
    fetchTrash,
    restoreItem,
    emptyAllTrash,
  } from '@stores/trash.svelte';
  import type { TrashEntry } from '@app-types/index';
  import ConfirmModal from '@components/ConfirmModal.svelte';
  import { formatRelativeTimeISO } from '@utils/format';
  import Trash2 from 'lucide-svelte/icons/trash-2';
  import RefreshCw from 'lucide-svelte/icons/refresh-cw';
  import AlertCircle from 'lucide-svelte/icons/alert-circle';
  import CheckCircle from 'lucide-svelte/icons/check-circle';
  import Check from 'lucide-svelte/icons/check';
  import Undo2 from 'lucide-svelte/icons/undo-2';
  import FolderInput from 'lucide-svelte/icons/folder-input';
  import Folder from 'lucide-svelte/icons/folder';
  import FileText from 'lucide-svelte/icons/file-text';
  import Database from 'lucide-svelte/icons/database';
  import ImageIcon from 'lucide-svelte/icons/image';
  import GitForkIcon from 'lucide-svelte/icons/git-fork';
  let showEmptyConfirm = $state(false);
  let restoreTargetPath = $state<Record<string, string>>({});
  let showCustomPath = $state<Record<string, boolean>>({});
  let restoreError = $state<string | null>(null);
  let restoreSuccess = $state<string | null>(null);

  onMount(() => {
    fetchTrash();
  });


  /** Get Lucide glyph component for a trashed item based on type. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function getItemIcon(item: TrashEntry): any {
    if (item.is_dir) return Folder;
    if (item.original_path.endsWith('.hnotesdb')) return Database;
    if (item.original_path.endsWith('.whiteboard')) return ImageIcon;
    if (item.original_path.endsWith('.diagram')) return GitForkIcon;
    return FileText;
  }

  function getItemKind(item: TrashEntry): string {
    if (item.is_dir) return 'Folder';
    if (item.original_path.endsWith('.hnotesdb')) return 'Database';
    if (item.original_path.endsWith('.whiteboard')) return 'Whiteboard';
    if (item.original_path.endsWith('.diagram')) return 'Diagram';
    return 'File';
  }

  /** Toggle custom path input for an item */
  function toggleCustomPath(trashId: string): void {
    showCustomPath[trashId] = !showCustomPath[trashId];
    if (!showCustomPath[trashId]) {
      // Clear custom path when hiding input
      restoreTargetPath[trashId] = '';
    }
  }

  /** Handle restore for a single item */
  async function handleRestore(item: TrashEntry): Promise<void> {
    restoreError = null;
    restoreSuccess = null;
    const targetPath = restoreTargetPath[item.id]?.trim() || undefined;
    // Validate custom path doesn't contain path traversal sequences
    if (targetPath && targetPath.includes('..')) {
      restoreError = 'Path cannot contain ".." (path traversal not allowed)';
      return;
    }
    const result = await restoreItem(item.id, targetPath);
    if (result) {
      restoreSuccess = `Restored to ${result}`;
      // Clear custom path state for this item
      delete restoreTargetPath[item.id];
      delete showCustomPath[item.id];
    } else {
      restoreError = `Failed to restore ${item.original_path}`;
    }
  }

  /** Show empty trash confirmation modal */
  function requestEmptyTrash(): void {
    showEmptyConfirm = true;
  }

  /** Confirm and execute empty trash */
  async function confirmEmptyTrash(): Promise<void> {
    showEmptyConfirm = false;
    restoreError = null;
    restoreSuccess = null;
    const success = await emptyAllTrash();
    if (!success) {
      restoreError = 'Failed to empty trash';
    }
  }

  /** Refresh the trash list and clear status messages */
  function handleRefresh(): void {
    restoreError = null;
    restoreSuccess = null;
    fetchTrash();
  }

  let items = $derived(getItems());
  let loading = $derived(isLoading());
  let error = $derived(getError());
  let restoringState = $derived(isRestoring());
  let emptyingState = $derived(isEmptying());
</script>

<div class="trash-view">
  <div class="trash-header">
    <span class="trash-title"><Trash2 size={16} strokeWidth={1.75} /> Trash</span>
    <div class="trash-actions">
      <button class="icon-btn" onclick={handleRefresh} title="Refresh" aria-label="Refresh trash">
        <RefreshCw size={15} strokeWidth={1.75} />
      </button>
      {#if items.length > 0}
        <button
          class="danger-btn"
          onclick={requestEmptyTrash}
          disabled={emptyingState}
          title="Empty trash permanently"
          aria-label="Empty trash"
        >
          Empty Trash
        </button>
      {/if}
    </div>
  </div>

  {#if error}
    <div class="trash-error"><AlertCircle size={14} strokeWidth={1.75} /> {error}</div>
  {/if}

  {#if restoreError}
    <div class="trash-error"><AlertCircle size={14} strokeWidth={1.75} /> {restoreError}</div>
  {/if}

  {#if restoreSuccess}
    <div class="trash-success"><CheckCircle size={14} strokeWidth={1.75} /> {restoreSuccess}</div>
  {/if}

  {#if showEmptyConfirm}
    <ConfirmModal
      isOpen={showEmptyConfirm}
      title="Empty Trash?"
      message="This will permanently delete all {items.length} item{items.length !== 1 ? 's' : ''} in the trash. This action cannot be undone."
      onConfirm={confirmEmptyTrash}
      onCancel={() => showEmptyConfirm = false}
      confirmLabel="Yes, Empty Trash"
      destructive={true}
    />
  {/if}

  <div class="trash-content">
    {#if loading}
      <div class="trash-status">Loading...</div>
    {:else if items.length === 0}
      <div class="empty-trash">
        <div class="empty-icon"><Trash2 size={48} strokeWidth={1.25} /></div>
        <p class="empty-message">Trash is empty</p>
        <p class="empty-hint">Deleted notes and folders will appear here</p>
      </div>
    {:else}
      <ul class="trash-list" aria-label="Trashed items">
        {#each items as item (item.id)}
          <li class="trash-item">
            <div class="item-info">
              <span class="item-icon">
                <svelte:component this={getItemIcon(item)} size={16} strokeWidth={1.75} />
              </span>
              <div class="item-details">
                <span class="item-path">{item.original_path}</span>
                <span class="item-meta">
                   {getItemKind(item)} · Deleted {formatRelativeTimeISO(item.deleted_at)}
                </span>
              </div>
            </div>
            <div class="item-actions">
              {#if showCustomPath[item.id]}
                <div class="custom-path-row">
                  <input
                    type="text"
                    class="custom-path-input"
                    placeholder="Custom restore path..."
                    bind:value={restoreTargetPath[item.id]}
                    aria-label="Custom restore path for {item.original_path}"
                  />
                  <button
                    class="restore-btn"
                    onclick={() => handleRestore(item)}
                    disabled={restoringState}
                    title="Restore to custom path"
                    aria-label="Restore {item.original_path} to custom path"
                  >
                    {#if restoringState}…{:else}<Check size={14} strokeWidth={2} />{/if}
                  </button>
                </div>
              {/if}
              <button
                class="restore-btn"
                onclick={() => handleRestore(item)}
                disabled={restoringState}
                title="Restore to original location"
                aria-label="Restore {item.original_path}"
              >
                <Undo2 size={14} strokeWidth={1.75} /> Restore
              </button>
              <button
                class="icon-btn"
                onclick={() => toggleCustomPath(item.id)}
                title="Restore to custom path"
                aria-label="Set custom restore path for {item.original_path}"
              >
                <FolderInput size={14} strokeWidth={1.75} />
              </button>
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</div>

<style>
  .trash-view {
    display: flex;
    flex-direction: column;
    height: 100%;
    max-width: 800px;
    margin: 0 auto;
    padding: 24px;
  }

  .trash-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-bottom: 16px;
    border-bottom: 1px solid var(--color-border-primary);
    flex-shrink: 0;
  }

  .trash-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 20px;
    font-weight: 600;
    color: var(--color-text-primary);
  }

  .trash-actions {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .icon-btn {
    background: none;
    border: none;
    cursor: pointer;
    padding: 6px;
    font-size: 14px;
    border-radius: var(--border-radius-sm);
    line-height: 1;
  }

  .icon-btn:hover {
    background: var(--color-surface-hover-strong);
  }

  .icon-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .danger-btn {
    background: var(--color-danger-bright);
    color: var(--color-text-inverse);
    border: none;
    padding: 6px 14px;
    font-size: 13px;
    border-radius: var(--border-radius-md);
    cursor: pointer;
    font-weight: 500;
  }

  .danger-btn:hover {
    background: var(--color-danger);
  }

  .danger-btn:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .restore-btn {
    background: var(--color-interactive);
    color: var(--color-text-inverse);
    border: none;
    padding: 4px 10px;
    font-size: 12px;
    border-radius: var(--border-radius-sm);
    cursor: pointer;
    font-weight: 500;
  }

  .restore-btn:hover {
    background: var(--color-interactive-hover);
  }

  .restore-btn:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .trash-error {
    padding: 8px 12px;
    margin: 8px 0;
    font-size: 13px;
    color: var(--color-danger-bright);
    background: var(--color-danger-light);
    border-radius: var(--border-radius-md);
  }

  .trash-success {
    padding: 8px 12px;
    margin: 8px 0;
    font-size: 13px;
    color: var(--color-success-text);
    background: var(--color-success-light);
    border-radius: var(--border-radius-md);
  }

  .trash-content {
    flex: 1;
    overflow-y: auto;
    padding-top: 16px;
  }

  .trash-status {
    padding: 32px;
    font-size: 14px;
    color: var(--color-text-tertiary);
    text-align: center;
  }

  .empty-trash {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 48px 24px;
    text-align: center;
  }

  .empty-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin-bottom: 16px;
    color: var(--color-text-tertiary);
  }

  .empty-message {
    font-size: 18px;
    color: var(--color-text-primary);
    font-weight: 500;
    margin: 0 0 8px;
  }

  .empty-hint {
    font-size: 14px;
    color: var(--color-text-tertiary);
    margin: 0;
  }

  .trash-list {
    list-style: none;
    padding: 0;
    margin: 0;
  }

  .trash-item {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    padding: 12px 16px;
    margin-bottom: 8px;
    background: var(--color-surface-secondary);
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-lg);
    gap: 12px;
  }

  .trash-item:hover {
    background: var(--color-surface-tertiary);
  }

  .item-info {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    min-width: 0;
    flex: 1;
  }

  .item-icon {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
    margin-top: 2px;
    color: var(--color-text-secondary);
  }

  .item-details {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .item-path {
    font-size: 14px;
    color: var(--color-text-primary);
    font-weight: 500;
    word-break: break-all;
  }

  .item-meta {
    font-size: 12px;
    color: var(--color-text-tertiary);
  }

  .item-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
    flex-wrap: wrap;
  }

  .custom-path-row {
    display: flex;
    gap: 6px;
    align-items: center;
  }

  .custom-path-input {
    padding: 4px 8px;
    font-size: 12px;
    border: 1px solid var(--color-border-secondary);
    border-radius: var(--border-radius-sm);
    width: 200px;
    outline: none;
  }

  .custom-path-input:focus {
    border-color: var(--color-border-focus);
    box-shadow: var(--shadow-focus-ring);
  }
</style>

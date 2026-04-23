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
  let showEmptyConfirm = $state(false);
  let restoreTargetPath = $state<Record<string, string>>({});
  let showCustomPath = $state<Record<string, boolean>>({});
  let restoreError = $state<string | null>(null);
  let restoreSuccess = $state<string | null>(null);

  onMount(() => {
    fetchTrash();
  });

  /** Convert ISO timestamp to human-readable relative time */
  function formatDeletedAt(isoString: string): string {
    try {
      const date = new Date(isoString);
      const now = Date.now();
      const diff = now - date.getTime();
      const seconds = Math.floor(diff / 1000);
      const minutes = Math.floor(seconds / 60);
      const hours = Math.floor(minutes / 60);
      const days = Math.floor(hours / 24);
      const weeks = Math.floor(days / 7);
      const months = Math.floor(days / 30);
      const years = Math.floor(days / 365);

      if (seconds < 60) return 'just now';
      if (minutes === 1) return '1 min ago';
      if (minutes < 60) return `${minutes} min ago`;
      if (hours === 1) return '1 hour ago';
      if (hours < 24) return `${hours} hours ago`;
      if (days === 1) return '1 day ago';
      if (days < 7) return `${days} days ago`;
      if (weeks === 1) return '1 week ago';
      if (days < 30) return `${weeks} weeks ago`;
      if (months === 1) return '1 month ago';
      if (months < 12) return `${months} months ago`;
      if (years === 1) return '1 year ago';
      return `${years} years ago`;
    } catch {
      return isoString;
    }
  }

  /** Get icon for item based on is_dir */
  function getItemIcon(item: TrashEntry): string {
    return item.is_dir ? '📁' : '📄';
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
    <span class="trash-title">🗑️ Trash</span>
    <div class="trash-actions">
      <button class="icon-btn" onclick={handleRefresh} title="Refresh" aria-label="Refresh trash">
        🔄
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
    <div class="trash-error">⚠️ {error}</div>
  {/if}

  {#if restoreError}
    <div class="trash-error">⚠️ {restoreError}</div>
  {/if}

  {#if restoreSuccess}
    <div class="trash-success">✅ {restoreSuccess}</div>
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
        <div class="empty-icon">🗑️</div>
        <p class="empty-message">Trash is empty</p>
        <p class="empty-hint">Deleted notes and folders will appear here</p>
      </div>
    {:else}
      <ul class="trash-list" aria-label="Trashed items">
        {#each items as item (item.id)}
          <li class="trash-item">
            <div class="item-info">
              <span class="item-icon">{getItemIcon(item)}</span>
              <div class="item-details">
                <span class="item-path">{item.original_path}</span>
                <span class="item-meta">
                  {item.is_dir ? 'Folder' : 'File'} · Deleted {formatDeletedAt(item.deleted_at)}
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
                    {restoringState ? '...' : '✓'}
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
                ↩ Restore
              </button>
              <button
                class="icon-btn"
                onclick={() => toggleCustomPath(item.id)}
                title="Restore to custom path"
                aria-label="Set custom restore path for {item.original_path}"
              >
                📂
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
    border-bottom: 1px solid var(--color-border-primary, #e5e7eb);
    flex-shrink: 0;
  }

  .trash-title {
    font-size: 20px;
    font-weight: 600;
    color: var(--color-text-primary, #374151);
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
    border-radius: 4px;
    line-height: 1;
  }

  .icon-btn:hover {
    background: var(--color-surface-hover-strong, rgba(0, 0, 0, 0.08));
  }

  .icon-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .danger-btn {
    background: var(--color-danger-bright, #ef4444);
    color: var(--color-text-inverse, #ffffff);
    border: none;
    padding: 6px 14px;
    font-size: 13px;
    border-radius: 6px;
    cursor: pointer;
    font-weight: 500;
  }

  .danger-btn:hover {
    background: var(--color-danger, #dc2626);
  }

  .danger-btn:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .restore-btn {
    background: var(--color-interactive, #3b82f6);
    color: var(--color-text-inverse, #ffffff);
    border: none;
    padding: 4px 10px;
    font-size: 12px;
    border-radius: 4px;
    cursor: pointer;
    font-weight: 500;
  }

  .restore-btn:hover {
    background: var(--color-interactive-hover, #2563eb);
  }

  .restore-btn:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .trash-error {
    padding: 8px 12px;
    margin: 8px 0;
    font-size: 13px;
    color: var(--color-danger-bright, #ef4444);
    background: var(--color-danger-light, #fef2f2);
    border-radius: 6px;
  }

  .trash-success {
    padding: 8px 12px;
    margin: 8px 0;
    font-size: 13px;
    color: var(--color-success-text, #059669);
    background: var(--color-success-light, #ecfdf5);
    border-radius: 6px;
  }

  .trash-content {
    flex: 1;
    overflow-y: auto;
    padding-top: 16px;
  }

  .trash-status {
    padding: 32px;
    font-size: 14px;
    color: var(--color-text-tertiary, #9ca3af);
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
    font-size: 48px;
    margin-bottom: 16px;
    opacity: 0.5;
  }

  .empty-message {
    font-size: 18px;
    color: var(--color-text-primary, #374151);
    font-weight: 500;
    margin: 0 0 8px;
  }

  .empty-hint {
    font-size: 14px;
    color: var(--color-text-tertiary, #9ca3af);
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
    background: var(--color-surface-secondary, #f9fafb);
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: 8px;
    gap: 12px;
  }

  .trash-item:hover {
    background: var(--color-surface-tertiary, #f3f4f6);
  }

  .item-info {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    min-width: 0;
    flex: 1;
  }

  .item-icon {
    font-size: 18px;
    flex-shrink: 0;
    margin-top: 2px;
  }

  .item-details {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .item-path {
    font-size: 14px;
    color: var(--color-text-primary, #374151);
    font-weight: 500;
    word-break: break-all;
  }

  .item-meta {
    font-size: 12px;
    color: var(--color-text-tertiary, #9ca3af);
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
    border: 1px solid var(--color-border-secondary, #d1d5db);
    border-radius: 4px;
    width: 200px;
    outline: none;
  }

  .custom-path-input:focus {
    border-color: var(--color-border-focus, #3b82f6);
    box-shadow: var(--shadow-focus-ring, 0 0 0 2px rgba(59, 130, 246, 0.1));
  }
</style>

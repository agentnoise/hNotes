<script lang="ts">
  import {
    getEmojiSetSummaries,
    loadEmojiSets,
    refreshEmojiSets,
  } from '@stores/emojiSets.svelte';
  import { updateEmojiSet, deleteEmojiSet, createEmojiSet } from '@api/client';
  import { getCurrentRootPath } from '@stores/fileTree.svelte';
  import { showToast } from '@stores/toast.svelte';
  import { importFromFile, importFromUrl, checkIdConflict } from '@utils/emojiPackImport';
  import ConfirmModal from './ConfirmModal.svelte';

  const summaries = $derived(getEmojiSetSummaries());
  const defaultSummary = $derived(summaries.find((s) => s.id === 'default'));
  const customSummaries = $derived(summaries.filter((s) => s.id !== 'default'));

  $effect(() => {
    loadEmojiSets();
  });

  let renamingId = $state<string | null>(null);
  let renameValue = $state('');
  let showDeleteConfirm = $state(false);
  let deleteTargetId = $state<string | null>(null);
  let deleteTargetName = $state('');

  let showUrlInput = $state(false);
  let importUrl = $state('');
  let importing = $state(false);
  let fileInput: HTMLInputElement;

  function startRename(id: string, name: string) {
    renamingId = id;
    renameValue = name;
  }

  async function commitRename(id: string) {
    const trimmed = renameValue.trim();
    if (!trimmed) {
      renamingId = null;
      return;
    }
    try {
      const root = getCurrentRootPath() || undefined;
      await updateEmojiSet(id, { name: trimmed }, root);
      await refreshEmojiSets();
      showToast(`Pack renamed to "${trimmed}"`);
    } catch (err) {
      showToast(`Rename failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    }
    renamingId = null;
  }

  function cancelRename() {
    renamingId = null;
  }

  function promptDelete(id: string, name: string) {
    deleteTargetId = id;
    deleteTargetName = name;
    showDeleteConfirm = true;
  }

  async function handleDeleteConfirm() {
    if (!deleteTargetId) return;
    try {
      const root = getCurrentRootPath() || undefined;
      await deleteEmojiSet(deleteTargetId, root);
      await refreshEmojiSets();
      showToast(`Pack "${deleteTargetName}" deleted`);
    } catch (err) {
      showToast(`Delete failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    }
    showDeleteConfirm = false;
    deleteTargetId = null;
    deleteTargetName = '';
  }

  function handleImportFileClick() {
    fileInput.click();
  }

  async function handleFileSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    input.value = '';
    await doImport(() => importFromFile(file));
  }

  function toggleUrlInput() {
    showUrlInput = !showUrlInput;
    if (showUrlInput) importUrl = '';
  }

  async function handleUrlImport() {
    if (!importUrl.trim()) return;
    await doImport(() => importFromUrl(importUrl.trim()));
  }

  async function doImport(validate: () => Promise<{ valid: boolean; data?: unknown; error?: string }>) {
    if (importing) return;
    importing = true;
    try {
      const result = await validate();
      if (!result.valid) {
        showToast(result.error ?? 'Invalid emoji pack');
        return;
      }
      const conflict = checkIdConflict((result.data as { id: string }).id, summaries);
      if (conflict) {
        showToast(conflict);
        return;
      }
      const root = getCurrentRootPath() || undefined;
      await createEmojiSet(result.data as import('@app-types/index').CreateEmojiSetRequest, root);
      await refreshEmojiSets();
      showUrlInput = false;
      showToast('Imported emoji pack successfully');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Import failed';
      showToast(`Import failed: ${msg}`);
    } finally {
      importing = false;
    }
  }
</script>

<div class="icon-packs-section">
  <h2 class="section-heading">Icon Packs</h2>

  <div class="import-row">
    <button class="import-file-btn" onclick={handleImportFileClick} disabled={importing}>
      Import from File
    </button>
    <button class="import-url-toggle" onclick={toggleUrlInput} disabled={importing}>
      {showUrlInput ? 'Hide URL input' : 'Import from URL'}
    </button>
    {#if showUrlInput}
      <div class="import-url-row">
        <input
          class="import-url-input"
          type="text"
          placeholder="https://example.com/pack.json"
          bind:value={importUrl}
          onkeydown={(e) => { if (e.key === 'Enter') handleUrlImport(); }}
          disabled={importing}
        />
        <button class="import-url-submit" onclick={handleUrlImport} disabled={importing || !importUrl.trim()}>
          Go
        </button>
      </div>
    {/if}
  </div>

  <div class="pack-list">
    {#if defaultSummary}
      <div class="pack-item pack-item-default">
        <div class="pack-info">
          <span class="pack-name">Default</span>
          <span class="pack-badge">Built-in</span>
        </div>
        <span class="pack-count">{defaultSummary.group_count} groups, {defaultSummary.emoji_count} emojis</span>
      </div>
    {/if}

    {#each customSummaries as summary}
      <div class="pack-item">
        <div class="pack-info">
          {#if renamingId === summary.id}
            <input
              class="rename-input"
              type="text"
              bind:value={renameValue}
              onblur={() => commitRename(summary.id)}
              onkeydown={(e) => {
                if (e.key === 'Enter') commitRename(summary.id);
                if (e.key === 'Escape') cancelRename();
              }}
            />
          {:else}
            <span class="pack-name">{summary.name}</span>
          {/if}
          <span class="pack-count">{summary.group_count} groups, {summary.emoji_count} emojis</span>
        </div>
        <div class="pack-actions">
          {#if renamingId !== summary.id}
            <button
              class="action-btn rename-btn"
              onclick={() => startRename(summary.id, summary.name)}
              title="Rename"
            >✏️</button>
          {/if}
          <button
            class="action-btn delete-btn"
            onclick={() => promptDelete(summary.id, summary.name)}
            title="Delete"
          >🗑️</button>
        </div>
      </div>
    {/each}

    {#if customSummaries.length === 0}
      <div class="pack-empty">No custom icon packs. Import a pack to get started.</div>
    {/if}
  </div>
</div>

<input
  bind:this={fileInput}
  class="file-input-hidden"
  type="file"
  accept=".json"
  onchange={handleFileSelected}
/>

<ConfirmModal
  isOpen={showDeleteConfirm}
  title="Delete Icon Pack"
  message="Are you sure you want to delete &quot;{deleteTargetName}&quot;? This cannot be undone."
  confirmLabel="Delete"
  destructive={true}
  onConfirm={handleDeleteConfirm}
  onCancel={() => { showDeleteConfirm = false; deleteTargetId = null; deleteTargetName = ''; }}
/>

<style>
  .icon-packs-section {
    padding: 8px 0;
  }

  .section-heading {
    font-size: 18px;
    font-weight: 600;
    color: var(--color-text-primary);
    margin: 0 0 16px 0;
  }

  .import-row {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-bottom: 16px;
  }

  .import-file-btn {
    padding: 6px 12px;
    font-size: 13px;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-md);
    background: var(--color-surface-secondary);
    color: var(--color-text-primary);
    cursor: pointer;
  }

  .import-file-btn:hover {
    background: var(--color-surface-hover);
  }

  .import-file-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .import-url-toggle {
    padding: 4px 8px;
    font-size: 12px;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-sm);
    background: transparent;
    color: var(--color-text-secondary);
    cursor: pointer;
    align-self: flex-start;
  }

  .import-url-toggle:hover {
    background: var(--color-surface-hover);
  }

  .import-url-toggle:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .import-url-row {
    display: flex;
    gap: 4px;
  }

  .import-url-input {
    flex: 1;
    padding: 4px 8px;
    font-size: 12px;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-sm);
    background: var(--color-surface-secondary);
    color: var(--color-text-primary);
    outline: none;
  }

  .import-url-input:focus {
    border-color: var(--color-primary);
  }

  .import-url-input:disabled {
    opacity: 0.5;
  }

  .import-url-submit {
    padding: 4px 10px;
    font-size: 12px;
    border: 1px solid var(--color-primary);
    border-radius: var(--border-radius-sm);
    background: var(--color-primary);
    color: var(--color-text-inverse);
    cursor: pointer;
  }

  .import-url-submit:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .pack-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .pack-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 12px;
    border-radius: var(--border-radius-md);
    border: 1px solid var(--color-border-primary);
    background: var(--color-surface-primary);
    transition: background 0.1s ease;
  }

  .pack-item:hover:not(.pack-item-default) {
    background: var(--color-surface-hover);
  }

  .pack-item-default {
    background: var(--color-surface-secondary);
  }

  .pack-info {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    flex-wrap: wrap;
  }

  .pack-name {
    font-size: 14px;
    font-weight: 500;
    color: var(--color-text-primary);
  }

  .pack-badge {
    font-size: 10px;
    font-weight: 600;
    color: var(--color-primary);
    background: var(--color-surface-active);
    border: 1px solid var(--color-primary);
    border-radius: var(--border-radius-sm);
    padding: 1px 6px;
  }

  .pack-count {
    font-size: 12px;
    color: var(--color-text-tertiary);
  }

  .pack-actions {
    display: flex;
    gap: 4px;
    flex-shrink: 0;
  }

  .action-btn {
    background: none;
    border: none;
    cursor: pointer;
    padding: 4px 6px;
    font-size: 14px;
    border-radius: var(--border-radius-sm);
    line-height: 1;
    transition: background 0.1s ease;
    color: var(--color-text-secondary);
  }

  .action-btn:hover {
    background: var(--color-surface-hover);
  }

  .delete-btn:hover {
    color: var(--color-danger);
  }

  .rename-btn:hover {
    color: var(--color-primary);
  }

  .rename-input {
    padding: 2px 6px;
    font-size: 14px;
    font-weight: 500;
    border: 1px solid var(--color-primary);
    border-radius: var(--border-radius-sm);
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    outline: none;
    min-width: 120px;
  }

  .pack-empty {
    padding: 16px;
    text-align: center;
    color: var(--color-text-tertiary);
    font-size: 13px;
  }

  .file-input-hidden {
    display: none;
  }
</style>
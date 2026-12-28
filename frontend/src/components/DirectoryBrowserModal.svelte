<script lang="ts">
  import { listDirectory, createDirectory, ApiRequestError } from '@api/client';
  import type { DirectoryEntry } from '@app-types/index';
  import { joinPath, pathBreadcrumbs } from '@utils/pathUtils';
  import StorageWarning from './StorageWarning.svelte';
  import Folder from 'lucide-svelte/icons/folder';
  import FileText from 'lucide-svelte/icons/file-text';

  interface Props {
    isOpen: boolean;
    onSelect: (path: string) => void;
    onCancel: () => void;
    /** Path to load initially. When omitted, the backend's $HOME is used. */
    initialPath?: string;
  }

  let { isOpen, onSelect, onCancel, initialPath }: Props = $props();

  let currentPath = $state<string | null>(null);
  let parent = $state<string | null>(null);
  let entries = $state<DirectoryEntry[]>([]);
  let loading = $state(false);
  let error = $state<string | null>(null);
  let typedPath = $state('');

  // New folder form state
  let showNewFolder = $state(false);
  let newFolderName = $state('');
  let newFolderError = $state<string | null>(null);
  let creating = $state(false);
  let newFolderInputEl = $state<HTMLInputElement | null>(null);

  // Re-load whenever the modal opens. The effect tracks `isOpen` only —
  // load() mutates other state but those vars aren't read here, so the
  // mutations don't re-trigger this effect.
  $effect(() => {
    if (isOpen) {
      load(initialPath ?? null);
    }
  });

  async function load(path: string | null): Promise<void> {
    loading = true;
    error = null;
    try {
      const r = await listDirectory(path ?? undefined);
      currentPath = r.path;
      parent = r.parent;
      entries = r.entries;
      typedPath = r.path;
    } catch (e) {
      error =
        e instanceof ApiRequestError ? (e.body?.error ?? e.message) : 'Failed to list directory';
    } finally {
      loading = false;
    }
  }

  function enter(entry: DirectoryEntry): void {
    if (!entry.is_dir || !currentPath) return;
    // Join with the current path's own separator so Windows (`\`) paths don't
    // get a stray forward slash appended.
    load(joinPath(currentPath, entry.name));
  }

  function goUp(): void {
    if (parent) load(parent);
  }

  function goToTyped(): void {
    const p = typedPath.trim();
    if (p) load(p);
  }

  function selectCurrent(): void {
    if (currentPath) onSelect(currentPath);
  }

  function openNewFolder(): void {
    if (!currentPath) return;
    showNewFolder = true;
    newFolderName = '';
    newFolderError = null;
    // Focus the input on the next tick so it's visible in the DOM first.
    requestAnimationFrame(() => newFolderInputEl?.focus());
  }

  function cancelNewFolder(): void {
    showNewFolder = false;
    newFolderName = '';
    newFolderError = null;
  }

  async function submitNewFolder(): Promise<void> {
    if (!currentPath) return;
    const name = newFolderName.trim();
    if (!name) {
      newFolderError = 'Name is required';
      return;
    }
    if (name.includes('/') || name.includes('\\')) {
      newFolderError = 'Name cannot contain slashes';
      return;
    }
    if (name === '.' || name === '..') {
      newFolderError = "Name cannot be '.' or '..'";
      return;
    }
    creating = true;
    newFolderError = null;
    try {
      const r = await createDirectory(currentPath, name);
      showNewFolder = false;
      newFolderName = '';
      // Enter the newly created folder so the user sees the result and can
      // continue navigating into it if they want.
      load(r.path);
    } catch (e) {
      newFolderError =
        e instanceof ApiRequestError ? (e.body?.error ?? e.message) : 'Failed to create folder';
    } finally {
      creating = false;
    }
  }

  function handleNewFolderKey(e: KeyboardEvent): void {
    if (e.key === 'Enter') {
      e.preventDefault();
      submitNewFolder();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancelNewFolder();
    }
  }

  function handleKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      onCancel();
    }
  }

  function handleTypedKey(e: KeyboardEvent): void {
    if (e.key === 'Enter') {
      e.preventDefault();
      goToTyped();
    }
  }

  const breadcrumbs = $derived.by(() => pathBreadcrumbs(currentPath ?? ''));
</script>

{#if isOpen}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="dir-backdrop" onclick={onCancel} onkeydown={handleKey}>
    <div
      class="dir-modal"
      role="dialog"
      tabindex={-1}
      aria-modal="true"
      aria-label="Select folder"
      onclick={(e) => e.stopPropagation()}
    >
      <header class="dir-header">
        <h2 class="dir-title">Select Folder</h2>
        <button class="dir-close" onclick={onCancel} aria-label="Close">&times;</button>
      </header>

      <div class="dir-toolbar">
        <button
          class="dir-up-btn"
          onclick={goUp}
          disabled={!parent || loading}
          aria-label="Go to parent directory"
          title="Go up"
        >↑ Up</button>
        <input
          class="dir-path-input"
          type="text"
          bind:value={typedPath}
          onkeydown={handleTypedKey}
          placeholder="Absolute path"
          aria-label="Path"
        />
        <button class="dir-go-btn" onclick={goToTyped} disabled={loading}>Go</button>
        <button
          class="dir-newfolder-btn"
          onclick={openNewFolder}
          disabled={!currentPath || loading || showNewFolder}
          title="Create a new folder in the current directory"
        >+ New Folder</button>
      </div>

      {#if showNewFolder}
        <div class="dir-newfolder-row">
          <input
            bind:this={newFolderInputEl}
            class="dir-newfolder-input"
            type="text"
            bind:value={newFolderName}
            onkeydown={handleNewFolderKey}
            placeholder="Folder name"
            disabled={creating}
            aria-label="New folder name"
          />
          <button class="dir-newfolder-cancel" onclick={cancelNewFolder} disabled={creating}>Cancel</button>
          <button
            class="dir-newfolder-create"
            onclick={submitNewFolder}
            disabled={creating || !newFolderName.trim()}
          >{creating ? 'Creating…' : 'Create'}</button>
        </div>
        {#if newFolderError}
          <div class="dir-newfolder-error" role="alert">{newFolderError}</div>
        {/if}
      {/if}

      <nav class="dir-breadcrumbs" aria-label="Breadcrumb">
        {#each breadcrumbs as seg, i (i + ':' + seg.path)}
          <button class="dir-crumb" onclick={() => load(seg.path)} disabled={loading}>
            {seg.label}
          </button>
          {#if i < breadcrumbs.length - 1}<span class="dir-crumb-sep">/</span>{/if}
        {/each}
      </nav>

      {#if error}
        <div class="dir-error" role="alert">{error}</div>
      {/if}

      <ul class="dir-list" aria-busy={loading}>
        {#if loading && entries.length === 0}
          <li class="dir-empty">Loading…</li>
        {:else if entries.length === 0}
          <li class="dir-empty">Empty folder</li>
        {:else}
          {#each entries as entry (entry.name)}
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
            <li
              class="dir-entry"
              class:is-file={!entry.is_dir}
              ondblclick={() => enter(entry)}
              onclick={() => entry.is_dir && enter(entry)}
              title={entry.is_dir ? `Open ${entry.name}` : `${entry.name} (file)`}
            >
              <span class="dir-icon" aria-hidden="true">
                {#if entry.is_dir}
                  <Folder size={14} strokeWidth={1.75} />
                {:else}
                  <FileText size={14} strokeWidth={1.75} />
                {/if}
              </span>
              <span class="dir-name">{entry.name}</span>
            </li>
          {/each}
        {/if}
      </ul>

      {#if currentPath}
        <div class="dir-warning"><StorageWarning path={currentPath} onGo={load} /></div>
      {/if}

      <footer class="dir-footer">
        <div class="dir-current" title={currentPath ?? ''}>
          {currentPath ?? ''}
        </div>
        <div class="dir-actions">
          <button class="dir-cancel-btn" onclick={onCancel}>Cancel</button>
          <button class="dir-select-btn" onclick={selectCurrent} disabled={!currentPath || loading}>
            Use this folder
          </button>
        </div>
      </footer>
    </div>
  </div>
{/if}

<style>
  .dir-warning {
    padding: 0 16px 8px;
  }

  .dir-warning:empty {
    display: none;
  }

  .dir-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.4);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 1000;
  }
  .dir-modal {
    width: min(640px, 92vw);
    max-height: 80vh;
    display: flex;
    flex-direction: column;
    background: var(--color-surface-primary);
    border-radius: var(--border-radius-lg, 10px);
    border: 1px solid var(--color-border-primary);
    box-shadow: 0 10px 40px rgba(0, 0, 0, 0.18);
    overflow: hidden;
  }
  .dir-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 16px;
    border-bottom: 1px solid var(--color-border-primary);
  }
  .dir-title {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    color: var(--color-text-primary);
  }
  .dir-close {
    background: none;
    border: none;
    font-size: 22px;
    line-height: 1;
    color: var(--color-text-secondary);
    cursor: pointer;
    padding: 0 4px;
  }
  .dir-toolbar {
    display: flex;
    gap: 8px;
    padding: 10px 16px;
    border-bottom: 1px solid var(--color-border-primary);
  }
  .dir-up-btn,
  .dir-go-btn,
  .dir-newfolder-btn {
    padding: 6px 12px;
    font-size: 13px;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-md, 6px);
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    cursor: pointer;
    white-space: nowrap;
  }
  .dir-up-btn:hover:not(:disabled),
  .dir-go-btn:hover:not(:disabled),
  .dir-newfolder-btn:hover:not(:disabled) {
    background: var(--color-surface-hover);
  }
  .dir-up-btn:disabled,
  .dir-go-btn:disabled,
  .dir-newfolder-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .dir-newfolder-row {
    display: flex;
    gap: 8px;
    padding: 8px 16px;
    border-bottom: 1px solid var(--color-border-primary);
    background: var(--color-surface-secondary);
  }
  .dir-newfolder-input {
    flex: 1;
    padding: 6px 10px;
    font-size: 13px;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-md, 6px);
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
  }
  .dir-newfolder-input:focus {
    outline: 2px solid var(--color-border-focus);
    outline-offset: -1px;
  }
  .dir-newfolder-cancel,
  .dir-newfolder-create {
    padding: 6px 12px;
    font-size: 13px;
    border-radius: var(--border-radius-md, 6px);
    cursor: pointer;
    border: 1px solid var(--color-border-primary);
    white-space: nowrap;
  }
  .dir-newfolder-cancel {
    background: var(--color-surface-primary);
    color: var(--color-text-secondary);
  }
  .dir-newfolder-create {
    background: var(--color-primary);
    color: var(--color-text-inverse);
    border-color: var(--color-primary);
  }
  .dir-newfolder-create:disabled,
  .dir-newfolder-cancel:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }
  .dir-newfolder-error {
    margin: 4px 16px 8px;
    padding: 6px 10px;
    font-size: 12px;
    color: var(--color-danger-dark);
    background: var(--color-danger-light);
    border: 1px solid var(--color-border-danger);
    border-radius: var(--border-radius-md, 6px);
  }
  .dir-path-input {
    flex: 1;
    padding: 6px 10px;
    font-family: var(--font-mono, monospace);
    font-size: 13px;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-md, 6px);
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
  }
  .dir-breadcrumbs {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    padding: 8px 16px;
    border-bottom: 1px solid var(--color-border-primary);
    font-family: var(--font-mono, monospace);
    font-size: 12px;
  }
  .dir-crumb {
    background: none;
    border: none;
    color: var(--color-interactive);
    cursor: pointer;
    padding: 2px 4px;
    border-radius: var(--border-radius-sm, 4px);
  }
  .dir-crumb:hover:not(:disabled) {
    background: var(--color-surface-hover);
    text-decoration: underline;
  }
  .dir-crumb:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .dir-crumb-sep {
    color: var(--color-text-tertiary);
  }
  .dir-error {
    margin: 8px 16px 0;
    padding: 8px 12px;
    font-size: 13px;
    color: var(--color-danger-dark);
    background: var(--color-danger-light);
    border: 1px solid var(--color-border-danger);
    border-radius: var(--border-radius-md, 6px);
  }
  .dir-list {
    list-style: none;
    margin: 0;
    padding: 4px 0;
    overflow-y: auto;
    flex: 1;
  }
  .dir-entry {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 16px;
    cursor: pointer;
    font-size: 14px;
    color: var(--color-text-primary);
  }
  .dir-entry:hover {
    background: var(--color-surface-hover);
  }
  .dir-entry.is-file {
    color: var(--color-text-tertiary);
    cursor: default;
  }
  .dir-entry.is-file:hover {
    background: transparent;
  }
  .dir-icon {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
    color: var(--color-text-secondary);
  }
  .dir-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .dir-empty {
    padding: 16px;
    text-align: center;
    color: var(--color-text-tertiary);
    font-style: italic;
    font-size: 13px;
  }
  .dir-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 16px;
    border-top: 1px solid var(--color-border-primary);
    background: var(--color-surface-secondary);
  }
  .dir-current {
    flex: 1;
    font-family: var(--font-mono, monospace);
    font-size: 12px;
    color: var(--color-text-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .dir-actions {
    display: flex;
    gap: 8px;
    flex-shrink: 0;
  }
  .dir-cancel-btn,
  .dir-select-btn {
    padding: 8px 16px;
    font-size: 14px;
    font-weight: 500;
    border-radius: var(--border-radius-md, 6px);
    cursor: pointer;
    border: 1px solid var(--color-border-primary);
  }
  .dir-cancel-btn {
    background: var(--color-surface-primary);
    color: var(--color-text-secondary);
  }
  .dir-cancel-btn:hover {
    background: var(--color-surface-hover);
  }
  .dir-select-btn {
    background: var(--color-primary);
    color: var(--color-text-inverse);
    border-color: var(--color-primary);
  }
  .dir-select-btn:hover:not(:disabled) {
    background: var(--color-primary-dark);
  }
  .dir-select-btn:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }
</style>

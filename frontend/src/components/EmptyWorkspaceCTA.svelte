<script lang="ts">
  import { ApiRequestError } from '@api/client';
  import { createWorkspace, getWorkspaces } from '@stores/workspaceStore.svelte';
  import { basename } from '@utils/pathUtils';
  import DirectoryBrowserModal from './DirectoryBrowserModal.svelte';
  import StorageWarning from './StorageWarning.svelte';
  import { showToast } from '@stores/toast.svelte';
  import {
    STARTER_FOLDERS_HINT,
    STARTER_FOLDERS_LABEL,
    starterFoldersMessage,
  } from '@utils/starterFolders';

  interface Props {
    class?: string;
  }

  let { class: className = '' }: Props = $props();

  /** Phase: 'idle' | 'picking' | 'naming' | 'creating' | 'error' */
  let phase = $state<'idle' | 'picking' | 'naming' | 'creating' | 'error'>('idle');
  /** The selected directory path */
  let selectedPath = $state<string | null>(null);
  /** The auto-derived (and editable) workspace name */
  let workspaceName = $state('');
  /** Error message from API call */
  let errorMessage = $state('');
  /** Whether the name input is currently visible (for transitions) */
  let showNameInput = $state(false);
  /** Whether the directory browser modal is open */
  let showDirectoryBrowser = $state(false);
  /** §73 — start the new workspace with Inbox / Projects / Journal / Learning. */
  let starterFolders = $state(true);

  function handleChooseFolder(): void {
    // Guard: only allow if workspaces are still empty. Prevents the dialog
    // from opening during init races where the CTA briefly mounts before
    // initWorkspaces() completes.
    if (getWorkspaces().length > 0) return;
    phase = 'picking';
    showDirectoryBrowser = true;
  }

  function handleDirectorySelected(path: string): void {
    showDirectoryBrowser = false;
    // Re-check init race after the modal closes.
    if (getWorkspaces().length > 0) {
      phase = 'idle';
      return;
    }
    selectedPath = path;
    workspaceName = basename(path);
    showNameInput = true;
    phase = 'naming';
  }

  function handleDirectoryCancel(): void {
    showDirectoryBrowser = false;
    if (phase === 'picking') phase = 'idle';
  }

  async function handleCreate(): Promise<void> {
    if (!selectedPath || !workspaceName.trim()) return;
    phase = 'creating';
    errorMessage = '';
    try {
      const ws = await createWorkspace(workspaceName.trim(), selectedPath, { starterFolders });
      const note = starterFoldersMessage(starterFolders, ws.starter_folders);
      if (note) showToast(note);
      // On success, the CTA disappears because getWorkspaces().length is now > 0.
      // No need to manually reset state — the component will be unmounted.
    } catch (err) {
      errorMessage =
        err instanceof ApiRequestError ? (err.body?.error ?? err.message) : 'Failed to create workspace';
      phase = 'error';
      showNameInput = true; // Keep input visible so user can retry
    }
  }

  function handleKeydown(e: KeyboardEvent): void {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleCreate();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      // Cancel naming: go back to idle
      showNameInput = false;
      selectedPath = null;
      workspaceName = '';
      errorMessage = '';
      phase = 'idle';
    }
  }

  function handleDismissError(): void {
    errorMessage = '';
    phase = showNameInput ? 'naming' : 'idle';
  }
</script>

<div class="empty-workspace-cta {className}" class:has-input={showNameInput}>
  <div class="cta-content">
    <h1 class="cta-title">Welcome to hnotes</h1>
    <p class="cta-subtitle">Create a workspace to get started</p>

    {#if phase === 'error' && errorMessage}
      <div class="cta-error" role="alert">
        <span class="cta-error-text">{errorMessage}</span>
        <button
          class="cta-error-dismiss"
          onclick={handleDismissError}
          aria-label="Dismiss error"
          title="Dismiss"
        >&times;</button>
      </div>
    {/if}

    {#if phase === 'idle' || phase === 'error' || phase === 'picking'}
      <button
        class="cta-button"
        onclick={handleChooseFolder}
        disabled={phase === 'picking'}
      >
        {#if phase === 'picking'}
          <span class="spinner" aria-hidden="true"></span>
          Opening browser...
        {:else}
          Choose Folder...
        {/if}
      </button>
    {/if}

    {#if showNameInput && phase !== 'idle'}
      <div class="cta-name-section" class:visible={showNameInput}>
        <div class="cta-path-display" title={selectedPath ?? ''}>
          {selectedPath}
        </div>
        {#if selectedPath}<StorageWarning path={selectedPath} />{/if}
        <div class="cta-name-row">
          <input
            type="text"
            class="cta-name-input"
            bind:value={workspaceName}
            placeholder="Workspace name"
            disabled={phase === 'creating'}
            onkeydown={handleKeydown}
            aria-label="Workspace name"
          />
          <button
            class="cta-create-button"
            onclick={handleCreate}
            disabled={phase === 'creating' || !workspaceName.trim()}
          >
            {#if phase === 'creating'}
              <span class="spinner" aria-hidden="true"></span>
              Creating...
            {:else}
              Create
            {/if}
          </button>
        </div>
        <label class="cta-starter" title={STARTER_FOLDERS_HINT}>
          <input type="checkbox" bind:checked={starterFolders} disabled={phase === 'creating'} />
          {STARTER_FOLDERS_LABEL}
        </label>
      </div>
    {/if}
  </div>
</div>

<DirectoryBrowserModal
  isOpen={showDirectoryBrowser}
  onSelect={handleDirectorySelected}
  onCancel={handleDirectoryCancel}
/>

<style>
  .empty-workspace-cta {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    background: var(--color-surface-primary);
  }

  .cta-content {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    max-width: 480px;
    padding: 40px 24px;
  }

  .cta-title {
    margin: 0 0 8px;
    font-family: var(--font-sans);
    font-size: 2rem;
    font-weight: 700;
    color: var(--color-text-heading);
    line-height: 1.2;
  }

  .cta-subtitle {
    margin: 0 0 32px;
    font-family: var(--font-sans);
    font-size: 1.1rem;
    color: var(--color-text-secondary);
    line-height: 1.5;
  }

  .cta-error {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    width: 100%;
    padding: 10px 14px;
    margin-bottom: 20px;
    background: var(--color-danger-light);
    border: 1px solid var(--color-border-danger);
    border-radius: var(--border-radius-md);
    text-align: left;
  }

  .cta-error-text {
    flex: 1;
    font-family: var(--font-sans);
    font-size: 13px;
    color: var(--color-danger-dark);
    line-height: 1.4;
    word-break: break-word;
  }

  .cta-error-dismiss {
    flex-shrink: 0;
    background: none;
    border: none;
    font-size: 18px;
    line-height: 1;
    color: var(--color-danger);
    cursor: pointer;
    padding: 0 2px;
    opacity: 0.7;
    transition: opacity 0.15s ease;
  }

  .cta-error-dismiss:hover {
    opacity: 1;
  }

  .cta-button {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 14px 36px;
    font-family: var(--font-sans);
    font-size: 1.05rem;
    font-weight: 600;
    color: var(--color-text-inverse);
    background: var(--color-interactive);
    border: none;
    border-radius: var(--border-radius-lg);
    cursor: pointer;
    transition: background 0.15s ease, transform 0.1s ease;
  }

  .cta-button:hover:not(:disabled) {
    background: var(--color-interactive-hover);
    transform: translateY(-1px);
  }

  .cta-button:active:not(:disabled) {
    transform: translateY(0);
  }

  .cta-button:disabled {
    opacity: 0.7;
    cursor: not-allowed;
  }

  .cta-name-section {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    width: 100%;
    max-width: 400px;
    margin-top: 24px;
    opacity: 0;
    transform: translateY(6px);
    transition: opacity 0.25s ease, transform 0.25s ease;
  }

  .cta-name-section.visible {
    opacity: 1;
    transform: translateY(0);
  }

  .cta-path-display {
    width: 100%;
    padding: 8px 12px;
    font-family: var(--font-mono);
    font-size: 12px;
    color: var(--color-text-tertiary);
    background: var(--color-surface-secondary);
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-md);
    text-align: left;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    box-sizing: border-box;
  }

  .cta-name-row {
    display: flex;
    gap: 8px;
    width: 100%;
  }

  .cta-name-input {
    flex: 1;
    padding: 10px 14px;
    font-family: var(--font-sans);
    font-size: 15px;
    color: var(--color-text-primary);
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-secondary);
    border-radius: var(--border-radius-md);
    outline: none;
    transition: border-color 0.15s ease, box-shadow 0.15s ease;
    box-sizing: border-box;
  }

  .cta-name-input:focus {
    border-color: var(--color-border-focus);
    box-shadow: var(--shadow-focus-ring);
  }

  .cta-name-input:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .cta-create-button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
    padding: 10px 20px;
    font-family: var(--font-sans);
    font-size: 14px;
    font-weight: 600;
    color: var(--color-text-inverse);
    background: var(--color-primary);
    border: none;
    border-radius: var(--border-radius-md);
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .cta-create-button:hover:not(:disabled) {
    background: var(--color-primary-medium);
  }

  .cta-create-button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  /* Inline spinner */
  .spinner {
    display: inline-block;
    width: 16px;
    height: 16px;
    border: 2px solid transparent;
    border-top-color: currentColor;
    border-radius: 50%;
    animation: cta-spin 0.6s linear infinite;
  }

  @keyframes cta-spin {
    to {
      transform: rotate(360deg);
    }
  }

  .cta-starter {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    margin-top: 10px;
    font-size: 13px;
    color: var(--color-text-secondary);
    cursor: pointer;
  }
</style>

<script lang="ts">
  import { ApiRequestError } from '@api/client';
  import { createWorkspace, getWorkspaces } from '@stores/workspaceStore.svelte';
  import DirectoryBrowserModal from './DirectoryBrowserModal.svelte';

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

  /** Extract folder name from an absolute path (e.g. "/home/user/MyNotes" → "MyNotes") */
  function folderNameFromPath(path: string): string {
    // Remove trailing slashes, take the last segment
    const trimmed = path.replace(/\/+$/, '');
    const lastSlash = trimmed.lastIndexOf('/');
    return lastSlash >= 0 ? trimmed.slice(lastSlash + 1) : trimmed;
  }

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
    workspaceName = folderNameFromPath(path);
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
      await createWorkspace(workspaceName.trim(), selectedPath);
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
    background: var(--color-surface-primary, #ffffff);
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
    color: var(--color-text-heading, #111827);
    line-height: 1.2;
  }

  .cta-subtitle {
    margin: 0 0 32px;
    font-family: var(--font-sans);
    font-size: 1.1rem;
    color: var(--color-text-secondary, #6b7280);
    line-height: 1.5;
  }

  .cta-error {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    width: 100%;
    padding: 10px 14px;
    margin-bottom: 20px;
    background: var(--color-danger-light, #fef2f2);
    border: 1px solid var(--color-border-danger, #fca5a5);
    border-radius: var(--border-radius-md);
    text-align: left;
  }

  .cta-error-text {
    flex: 1;
    font-family: var(--font-sans);
    font-size: 13px;
    color: var(--color-danger-dark, #991b1b);
    line-height: 1.4;
    word-break: break-word;
  }

  .cta-error-dismiss {
    flex-shrink: 0;
    background: none;
    border: none;
    font-size: 18px;
    line-height: 1;
    color: var(--color-danger, #dc2626);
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
    color: var(--color-text-inverse, #ffffff);
    background: var(--color-interactive, #3b82f6);
    border: none;
    border-radius: var(--border-radius-lg);
    cursor: pointer;
    transition: background 0.15s ease, transform 0.1s ease;
  }

  .cta-button:hover:not(:disabled) {
    background: var(--color-interactive-hover, #2563eb);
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
    color: var(--color-text-tertiary, #9ca3af);
    background: var(--color-surface-secondary, #f9fafb);
    border: 1px solid var(--color-border-primary, #e5e7eb);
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
    color: var(--color-text-primary, #374151);
    background: var(--color-surface-primary, #ffffff);
    border: 1px solid var(--color-border-secondary, #d1d5db);
    border-radius: var(--border-radius-md);
    outline: none;
    transition: border-color 0.15s ease, box-shadow 0.15s ease;
    box-sizing: border-box;
  }

  .cta-name-input:focus {
    border-color: var(--color-border-focus, #3b82f6);
    box-shadow: var(--shadow-focus-ring, 0 0 0 2px rgba(59, 130, 246, 0.1));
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
    color: var(--color-text-inverse, #ffffff);
    background: var(--color-primary, #6366f1);
    border: none;
    border-radius: var(--border-radius-md);
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .cta-create-button:hover:not(:disabled) {
    background: var(--color-primary-medium, #4f46e5);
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
</style>

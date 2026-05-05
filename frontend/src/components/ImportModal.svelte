<script lang="ts">
  /**
   * ImportModal — shows import progress and results.
   *
   * Displays import progress while files are being uploaded,
   * then shows a summary with expandable failure details.
   * Supports keyboard accessibility: Escape to dismiss,
   * focus trap on Tab, auto-focus on open.
   */
  import {
    getIsImporting,
    getImportProgress,
    getImported,
    getFailed,
    getImportError,
    getShowResults,
    dismissResults,
  } from '@stores/import.svelte';

  let showFailed = $state(false);
  let dialogEl: HTMLDivElement | null = $state(null);
  let previouslyFocusedEl: HTMLElement | null = null;

  let isImporting = $derived(getIsImporting());
  let progress = $derived(getImportProgress());
  let imported = $derived(getImported());
  let failed = $derived(getFailed());
  let importError = $derived(getImportError());
  let showResults = $derived(getShowResults());
  let hasFailed = $derived(failed.length > 0);
  let totalImported = $derived(imported.length);
  let totalFailed = $derived(failed.length);

  function handleDismiss(): void {
    showFailed = false;
    dismissResults();
    // Restore focus to previously focused element
    if (previouslyFocusedEl) {
      previouslyFocusedEl.focus();
      previouslyFocusedEl = null;
    }
  }

  function toggleFailed(): void {
    showFailed = !showFailed;
  }

  function getFocusableElements(): HTMLElement[] {
    if (!dialogEl) return [];
    const selector = [
      'a[href]',
      'button:not([disabled])',
      'input:not([disabled])',
      'select:not([disabled])',
      'textarea:not([disabled])',
      '[tabindex]:not([tabindex="-1"])',
    ].join(', ');
    return Array.from(dialogEl.querySelectorAll(selector));
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      handleDismiss();
      return;
    }

    if (event.key === 'Tab') {
      const focusableEls = getFocusableElements();
      if (focusableEls.length === 0) return;

      const firstEl = focusableEls[0];
      const lastEl = focusableEls[focusableEls.length - 1];

      if (event.shiftKey) {
        if (document.activeElement === firstEl) {
          event.preventDefault();
          lastEl.focus();
        }
      } else {
        if (document.activeElement === lastEl) {
          event.preventDefault();
          firstEl.focus();
        }
      }
    }
  }

  // When results appear, save focus and auto-focus the dialog
  $effect(() => {
    if (showResults) {
      previouslyFocusedEl = document.activeElement as HTMLElement;
      requestAnimationFrame(() => {
        const focusableEls = getFocusableElements();
        if (focusableEls.length > 0) {
          focusableEls[0].focus();
        } else if (dialogEl) {
          dialogEl.focus();
        }
      });
    }
  });
</script>

{#if showResults}
  <div class="click-overlay" onclick={handleDismiss} role="presentation"></div>
  <div class="import-modal-overlay" role="dialog" aria-modal="true" aria-label="Import results">
    <div class="import-modal" bind:this={dialogEl} tabindex="-1" onkeydown={handleKeydown}>
      {#if isImporting}
        <div class="import-progress">
          <div class="import-spinner"></div>
          <span>Importing file {progress.current} of {progress.total}...</span>
        </div>
      {:else if importError}
        <div class="import-header">
          <h3 class="modal-title">Import Failed</h3>
        </div>
        <p class="import-error">{importError}</p>
      {:else}
        <div class="import-header">
          <h3 class="modal-title">Import Complete</h3>
        </div>
        <div class="import-summary">
          <span class="import-count">{totalImported} file{totalImported !== 1 ? 's' : ''} imported</span>
          {#if hasFailed}
            <span class="import-failed-count">{totalFailed} failed</span>
          {/if}
        </div>
        {#if hasFailed}
          <button class="btn-failed-toggle" onclick={toggleFailed}>
            {showFailed ? 'Hide' : 'Show'} failed items
          </button>
          {#if showFailed}
            <ul class="import-failed-list">
              {#each failed as item}
                <li>
                  <span class="failed-path">{item.original}</span>
                  <span class="failed-error">{item.error}</span>
                </li>
              {/each}
            </ul>
          {/if}
        {/if}
      {/if}
      {#if !isImporting}
        <div class="import-actions">
          <button class="btn-confirm" onclick={handleDismiss}>OK</button>
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .import-modal-overlay {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 60;
  }

  .import-modal {
    background: var(--color-surface-primary, #ffffff);
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: var(--border-radius-lg, 12px);
    box-shadow: var(--shadow-modal, 0 8px 30px rgba(0, 0, 0, 0.12));
    padding: 24px;
    min-width: 360px;
    max-width: 480px;
  }

  .import-header {
    margin-bottom: 12px;
  }

  .import-progress {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 0;
  }

  .import-spinner {
    width: 18px;
    height: 18px;
    border: 2px solid var(--color-border-primary, #e5e7eb);
    border-top-color: var(--color-interactive, #3b82f6);
    border-radius: 50%;
    animation: import-spin 0.6s linear infinite;
    flex-shrink: 0;
  }

  @keyframes import-spin {
    to {
      transform: rotate(360deg);
    }
  }

  .import-summary {
    display: flex;
    gap: 16px;
    margin-bottom: 8px;
  }

  .import-count {
    font-size: 14px;
    color: var(--color-text-secondary, #6b7280);
  }

  .import-failed-count {
    font-size: 14px;
    color: var(--color-danger, #dc2626);
  }

  .import-error {
    font-size: 14px;
    color: var(--color-danger, #dc2626);
    margin: 8px 0;
  }

  .btn-failed-toggle {
    background: none;
    border: none;
    color: var(--color-interactive, #3b82f6);
    cursor: pointer;
    font-size: 13px;
    padding: 4px 0;
    font-family: var(--font-sans);
  }

  .btn-failed-toggle:hover {
    text-decoration: underline;
  }

  .import-failed-list {
    list-style: none;
    padding: 0;
    margin: 8px 0;
    max-height: 160px;
    overflow-y: auto;
  }

  .import-failed-list li {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 6px 8px;
    border-bottom: 1px solid var(--color-border-primary, #e5e7eb);
  }

  .import-failed-list li:last-child {
    border-bottom: none;
  }

  .failed-path {
    font-size: 13px;
    font-weight: 500;
    color: var(--color-text-primary, #374151);
    word-break: break-all;
  }

  .failed-error {
    font-size: 12px;
    color: var(--color-text-tertiary, #9ca3af);
  }

  .import-actions {
    display: flex;
    justify-content: flex-end;
    margin-top: 16px;
  }
</style>
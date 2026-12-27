<script lang="ts">
  import { getToast, dismissToast, handleUndo } from '@stores/toast.svelte';
  import X from 'lucide-svelte/icons/x';

  let toast = $derived(getToast());

  async function onUndo(): Promise<void> {
    await handleUndo();
  }

  function onAlso(): void {
    const run = toast?.also?.run; // Gone once the message is.
    dismissToast();
    run?.();
  }

  function onDismiss(): void {
    dismissToast();
  }
</script>

{#if toast}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="toast-container"
    role="status"
  >
    <span class="toast-message">{toast.message}</span>
    {#if toast.undoError}
      <span class="toast-error">{toast.undoError}</span>
    {/if}
    {#if toast.also}
      <button class="toast-undo-btn" onclick={onAlso}>{toast.also.label}</button>
    {/if}
    {#if toast.onUndo}
      <button
        class="toast-undo-btn"
        onclick={onUndo}
        disabled={toast.undoInProgress}
      >
        {toast.undoError ? 'Retry' : (toast.actionLabel ?? (toast.undoInProgress ? 'Restoring…' : 'Undo'))}
      </button>
    {/if}
    <button class="toast-dismiss-btn" onclick={onDismiss} aria-label="Dismiss">
      <X size={13} strokeWidth={2} />
    </button>
  </div>
{/if}

<style>
  .toast-container {
    position: fixed;
    bottom: 24px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 16px;
    background: var(--color-surface-toast);
    color: var(--color-text-toast);
    border-radius: var(--border-radius-lg);
    box-shadow: var(--shadow-toast);
    z-index: var(--z-index-toast);
    font-size: 14px;
    animation: slide-up 0.25s ease-out;
    max-width: 480px;
  }

  .toast-message {
    flex: 1;
    min-width: 0;
  }

  .toast-error {
    color: var(--color-text-danger-soft);
    font-size: 13px;
  }

  .toast-undo-btn {
    background: var(--color-interactive);
    color: var(--color-text-inverse);
    border: none;
    border-radius: var(--border-radius-sm);
    padding: 4px 12px;
    cursor: pointer;
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
    transition: background 0.15s ease;
  }

  .toast-undo-btn:hover:not(:disabled) {
    background: var(--color-interactive-hover);
  }

  .toast-undo-btn:disabled {
    opacity: 0.7;
    cursor: wait;
  }

  .toast-dismiss-btn {
    background: none;
    border: none;
    color: var(--color-text-tertiary);
    cursor: pointer;
    font-size: 16px;
    padding: 0 2px;
    line-height: 1;
    transition: color 0.15s ease;
  }

  .toast-dismiss-btn:hover {
    color: var(--color-border-primary);
  }

  @keyframes slide-up {
    from {
      opacity: 0;
      transform: translateX(-50%) translateY(12px);
    }
    to {
      opacity: 1;
      transform: translateX(-50%) translateY(0);
    }
  }
</style>

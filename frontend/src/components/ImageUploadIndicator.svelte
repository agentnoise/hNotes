<script lang="ts">
  /**
   * ImageUploadIndicator — a small fixed indicator shown while a pasted
   * or dropped image is uploading, and an error toast if it fails.
   * Driven entirely by the imageUpload store; mounted once in NoteEditor.
   */
  import {
    isUploading,
    getError,
    clearError,
  } from '@stores/imageUpload.svelte';
  import AlertCircle from 'lucide-svelte/icons/alert-circle';
  import X from 'lucide-svelte/icons/x';

  const uploading = $derived(isUploading());
  const error = $derived(getError());
</script>

{#if uploading || error}
  <div class="img-upload" role="status" aria-live="polite">
    {#if error}
      <span class="img-upload-error"><AlertCircle size={14} strokeWidth={1.75} /> {error}</span>
      <button class="img-upload-dismiss" onclick={clearError} aria-label="Dismiss">
        <X size={13} strokeWidth={2} />
      </button>
    {:else}
      <span class="img-upload-spinner"></span>
      <span>Uploading image…</span>
    {/if}
  </div>
{/if}

<style>
  .img-upload {
    position: fixed;
    bottom: 20px;
    right: 20px;
    z-index: var(--z-index-dropdown);
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 14px;
    font-size: 13px;
    border-radius: var(--border-radius-lg);
    background: var(--color-surface-inverse);
    color: var(--color-text-inverse);
    box-shadow: var(--shadow-sm);
  }
  .img-upload-spinner {
    width: 14px;
    height: 14px;
    border: 2px solid var(--color-text-inverse);
    border-top-color: transparent;
    border-radius: 50%;
    animation: spin 0.6s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .img-upload-error {
    color: var(--color-text-inverse);
  }
  .img-upload-dismiss {
    background: transparent;
    border: none;
    color: var(--color-text-inverse);
    cursor: pointer;
    font-size: 12px;
    padding: 0 2px;
    opacity: 0.8;
  }
</style>

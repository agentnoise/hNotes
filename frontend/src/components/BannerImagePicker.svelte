<script lang="ts">
  /**
   * BannerImagePicker — a modal for selecting a banner image path.
   * Shows a text input with live image preview and buttons to
   * set, change, or remove the banner.
   *
   * Props:
   *   isOpen — whether the modal is open
   *   currentBanner — the current banner path (if any), for pre-filling and showing Remove
   *   workspaceRoot — the current workspace root for building asset URLs
   *   onSubmit — callback with the new path when user submits
   *   onRemove — callback when user clicks Remove (only shown when currentBanner is set)
   *   onCancel — callback when user cancels
   */
  import Modal from './Modal.svelte';

  interface Props {
    /** Whether the modal is open */
    isOpen: boolean;
    /** Current banner path (null if no banner set) */
    currentBanner: string | null;
    /** Workspace root path for constructing asset URLs */
    workspaceRoot: string;
    /** Callback when user submits a new path */
    onSubmit: (value: string) => void;
    /** Callback when user clicks Remove (only shown when currentBanner is set) */
    onRemove?: () => void;
    /** Callback when user cancels */
    onCancel: () => void;
  }

  let {
    isOpen,
    currentBanner,
    workspaceRoot,
    onSubmit,
    onRemove,
    onCancel,
  }: Props = $props();

  /** Unique IDs for ARIA attributes */
  const titleId = 'banner-picker-title';
  const descriptionId = 'banner-picker-description';
  const inputId = 'banner-picker-input';

  /** Current input value */
  let inputValue = $state('');

  /** Whether the preview image loaded successfully — used for accessibility feedback */
  let previewOk = $state(false);

  /** Whether the preview image failed to load */
  let previewFailed = $state(false);

  // Sync inputValue with currentBanner when modal opens
  $effect(() => {
    if (isOpen) {
      inputValue = currentBanner ?? '';
      previewOk = false;
      previewFailed = false;
      requestAnimationFrame(() => {
        const el = document.getElementById(inputId);
        if (el instanceof HTMLInputElement) {
          el.focus();
          el.select();
        }
      });
    }
  });

  /** Computed asset URL for preview.
   *  The path is appended directly (not encodeURIComponent) because it
   *  contains slashes that must remain as URL path separators. */
  const previewUrl = $derived.by(() => {
    const path = inputValue.trim();
    if (!path) return '';
    if (workspaceRoot) {
      return `/api/v1/assets/${path}?root=${encodeURIComponent(workspaceRoot)}`;
    }
    return `/api/v1/assets/${path}`;
  });

  /** Whether the input has a non-empty trimmed value */
  const hasValue = $derived(inputValue.trim().length > 0);

  /** Whether submit should be enabled */
  const canSubmit = $derived(inputValue.trim().length > 0);

  function handleSubmit(): void {
    const trimmed = inputValue.trim();
    if (trimmed) {
      onSubmit(trimmed);
    }
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      handleSubmit();
    }
  }

  function handlePreviewLoad(): void {
    previewOk = true;
    previewFailed = false;
  }

  function handlePreviewError(): void {
    previewOk = false;
    previewFailed = true;
  }
</script>

<Modal {isOpen} onClose={onCancel} {titleId} {descriptionId}>
  <h3 id={titleId} class="modal-title">
    {currentBanner ? 'Change banner image' : 'Set banner image'}
  </h3>
  <p id={descriptionId} class="modal-message">
    Enter the path to the image file, relative to your workspace root.
    Supported formats: JPEG, PNG, GIF, WebP, SVG.
  </p>
  <div class="banner-picker__input-row">
    <input
      id={inputId}
      class="modal-input banner-picker__input"
      type="text"
      bind:value={inputValue}
      onkeydown={handleKeydown}
      placeholder="images/banner.jpg"
      aria-labelledby={titleId}
    />
  </div>

  {#if hasValue}
    <div class="banner-picker__preview-container">
      {#if previewUrl}
        <img
          src={previewUrl}
          alt="Banner preview"
          class="banner-picker__preview-img"
          onload={handlePreviewLoad}
          onerror={handlePreviewError}
        />
        {#if previewOk}
          <div class="banner-picker__preview-ok" role="status">✓ Image found</div>
        {/if}
        {#if previewFailed}
          <div class="banner-picker__preview-error">
            <span class="banner-picker__error-icon">⚠</span>
            Image not found at this path
          </div>
        {/if}
     {/if}
    </div>
  {:else}
    <div class="banner-picker__preview-container banner-picker__preview-empty">
      <span class="banner-picker__empty-text">Preview will appear here</span>
    </div>
  {/if}

  <div class="modal-actions">
    {#if onRemove && currentBanner}
      <button class="btn-danger" onclick={onRemove}>
        Remove banner
      </button>
      <div class="modal-actions__spacer"></div>
    {/if}
    <button class="btn-cancel" onclick={onCancel}>
      Cancel
    </button>
    <button class="btn-confirm" onclick={handleSubmit} disabled={!canSubmit}>
      {currentBanner ? 'Change' : 'Set'}
    </button>
  </div>
</Modal>

<style>
  .modal-title {
    margin: 0 0 12px;
    font-size: 18px;
    color: var(--color-text-primary, #374151);
  }

  .modal-message {
    margin: 0 0 16px;
    font-size: 14px;
    color: var(--color-text-secondary, #6b7280);
    line-height: 1.5;
  }

  .banner-picker__input-row {
    margin-bottom: 12px;
  }

  .modal-input {
    width: 100%;
    padding: 8px 12px;
    font-size: 14px;
    border: 1px solid var(--color-border-secondary, #d1d5db);
    border-radius: 6px;
    background: var(--color-surface-primary, #ffffff);
    color: var(--color-text-primary, #374151);
    outline: none;
    transition: border-color 0.15s ease, box-shadow 0.15s ease;
    box-sizing: border-box;
  }

  .modal-input:focus {
    border-color: var(--color-border-focus, #3b82f6);
    box-shadow: var(--shadow-focus-ring, 0 0 0 2px rgba(59, 130, 246, 0.1));
  }

  .banner-picker__preview-container {
    width: 100%;
    height: 120px;
    border-radius: 8px;
    overflow: hidden;
    background: var(--color-surface-secondary, #f9fafb);
    border: 1px solid var(--color-border-secondary, #d1d5db);
    display: flex;
    align-items: center;
    justify-content: center;
    margin-bottom: 16px;
    position: relative;
  }

  .banner-picker__preview-empty {
    color: var(--color-text-tertiary, #9ca3af);
    font-size: 13px;
  }

  .banner-picker__preview-img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  .banner-picker__preview-ok {
    position: absolute;
    bottom: 6px;
    right: 8px;
    font-size: 12px;
    color: var(--color-success, #16a34a);
    background: var(--color-surface-primary, #ffffff);
    padding: 2px 8px;
    border-radius: 4px;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.1);
    pointer-events: none;
  }

  .banner-picker__preview-error {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 4px;
    background: var(--color-surface-secondary, #f9fafb);
    color: var(--color-text-secondary, #6b7280);
    font-size: 13px;
  }

  .banner-picker__error-icon {
    font-size: 24px;
  }

  .modal-actions {
    display: flex;
    gap: 10px;
    justify-content: flex-end;
    align-items: center;
  }

  .modal-actions__spacer {
    flex: 1;
  }

  .btn-cancel {
    background: var(--color-interactive-muted, #e5e7eb);
    color: var(--color-interactive-muted-fg, #374151);
    border: none;
    padding: 8px 16px;
    font-size: 14px;
    border-radius: 6px;
    cursor: pointer;
    font-weight: 500;
    transition: background 0.15s ease;
  }

  .btn-cancel:hover {
    background: var(--color-interactive-muted-hover, #d1d5db);
  }

  .btn-confirm {
    background: var(--color-interactive, #3b82f6);
    color: var(--color-text-inverse, #ffffff);
    border: none;
    padding: 8px 16px;
    font-size: 14px;
    border-radius: 6px;
    cursor: pointer;
    font-weight: 500;
    transition: background 0.15s ease;
  }

  .btn-confirm:hover {
    background: var(--color-interactive-hover, #2563eb);
  }

  .btn-confirm:disabled {
    background: var(--color-interactive-muted, #e5e7eb);
    color: var(--color-text-tertiary, #9ca3af);
    cursor: not-allowed;
  }

  .btn-danger {
    background: var(--color-danger-bright, #ef4444);
    color: var(--color-text-inverse, #ffffff);
    border: none;
    padding: 8px 16px;
    font-size: 14px;
    border-radius: 6px;
    cursor: pointer;
    font-weight: 500;
    transition: background 0.15s ease;
  }

  .btn-danger:hover {
    background: var(--color-danger, #dc2626);
  }
</style>
<script lang="ts">
  /**
   * ImagePicker — modal for inserting an in-note image. Two tabs:
   *   • Upload — pick a file from disk → uploadAsset() → .assets/images/
   *   • Browse — grid of existing .assets/images/ assets (listAssets())
   * A shared caption field maps to the image's markdown alt text.
   *
   * Mirrors the BannerImagePicker pattern (Modal shell, openFilePicker,
   * uploadAsset, getAssetUrl) and reuses the same theme tokens so the
   * theme.css fallback test stays green.
   */
  import type { Editor } from '@tiptap/core';
  import Modal from './Modal.svelte';
  import { openFilePicker } from '@utils/filePicker';
  import { uploadAsset, listAssets } from '@api/client';
  import { getAssetUrl } from '@utils/assetUrls';
  import type { AssetEntry } from '@app-types/index';
  import { closeImagePicker, insertImage } from '@stores/imagePicker.svelte';

  interface Props {
    isOpen: boolean;
    /** Live TipTap editor (null until the editor has mounted). */
    editor: Editor | null;
    /** Workspace root for scoping asset uploads/listing and URLs. */
    workspaceRoot: string;
  }
  let { isOpen, editor, workspaceRoot }: Props = $props();

  const ACCEPT = 'image/jpeg,image/png,image/gif,image/webp,image/svg+xml';
  const titleId = 'image-picker-title';
  const descriptionId = 'image-picker-description';

  let tab = $state<'upload' | 'browse'>('upload');
  let selectedPath = $state('');
  let caption = $state('');
  let uploading = $state(false);
  let uploadError = $state<string | null>(null);

  let assets = $state<AssetEntry[]>([]);
  let assetsLoading = $state(false);
  let assetsError = $state<string | null>(null);

  // Reset transient state each time the modal opens.
  $effect(() => {
    if (isOpen) {
      tab = 'upload';
      selectedPath = '';
      caption = '';
      uploading = false;
      uploadError = null;
      assets = [];
      assetsError = null;
    }
  });

  const previewUrl = $derived(
    selectedPath ? getAssetUrl(selectedPath, workspaceRoot || undefined) : '',
  );
  const canInsert = $derived(
    selectedPath.trim().length > 0 && !uploading && editor !== null,
  );

  async function loadAssets(): Promise<void> {
    assetsLoading = true;
    assetsError = null;
    try {
      const res = await listAssets(workspaceRoot || undefined);
      assets = res.assets;
    } catch (err) {
      assetsError = err instanceof Error ? err.message : 'Failed to load images';
    } finally {
      assetsLoading = false;
    }
  }

  function selectTab(next: 'upload' | 'browse'): void {
    tab = next;
    if (next === 'browse' && assets.length === 0 && !assetsLoading) {
      void loadAssets();
    }
  }

  async function handleUpload(): Promise<void> {
    uploadError = null;
    const files = await openFilePicker({ accept: ACCEPT });
    if (files.length === 0) return; // cancelled
    uploading = true;
    try {
      const result = await uploadAsset(files[0], workspaceRoot || undefined);
      selectedPath = result.path;
    } catch (err) {
      uploadError = err instanceof Error ? err.message : 'Upload failed';
    } finally {
      uploading = false;
    }
  }

  function handleInsert(): void {
    const path = selectedPath.trim();
    if (!path || !editor) return;
    insertImage(editor, path, caption.trim());
  }
</script>

<Modal {isOpen} onClose={closeImagePicker} {titleId} {descriptionId}>
  <h3 id={titleId} class="modal-title">Insert image</h3>
  <p id={descriptionId} class="modal-message">
    Upload a new image or pick one already in this workspace.
    Supported: JPEG, PNG, GIF, WebP, SVG.
  </p>

  <div class="ip-tabs" role="tablist">
    <button
      role="tab"
      aria-selected={tab === 'upload'}
      class:active={tab === 'upload'}
      onclick={() => selectTab('upload')}
    >Upload</button>
    <button
      role="tab"
      aria-selected={tab === 'browse'}
      class:active={tab === 'browse'}
      onclick={() => selectTab('browse')}
    >Browse</button>
  </div>

  {#if tab === 'upload'}
    <div class="ip-upload-row">
      <button
        class="btn-upload"
        onclick={handleUpload}
        disabled={uploading}
        aria-label="Upload image from your computer"
      >
        {#if uploading}
          <span class="ip-spinner"></span> Uploading…
        {:else}
          📁 Choose image
        {/if}
      </button>
    </div>
    {#if uploadError}
      <div class="ip-error" role="alert">{uploadError}</div>
    {/if}
  {:else}
    <div class="ip-browse">
      {#if assetsLoading}
        <div class="ip-browse-msg">Loading images…</div>
      {:else if assetsError}
        <div class="ip-error" role="alert">{assetsError}</div>
      {:else if assets.length === 0}
        <div class="ip-browse-msg">No images yet. Upload one to get started.</div>
      {:else}
        <div class="ip-grid" role="listbox" aria-label="Workspace images">
          {#each assets as asset (asset.path)}
            <button
              type="button"
              role="option"
              aria-selected={selectedPath === asset.path}
              class="ip-grid-item"
              class:selected={selectedPath === asset.path}
              title={asset.name}
              onclick={() => (selectedPath = asset.path)}
            >
              <img
                src={getAssetUrl(asset.path, workspaceRoot || undefined)}
                alt={asset.name}
                loading="lazy"
              />
            </button>
          {/each}
        </div>
      {/if}
    </div>
  {/if}

  {#if selectedPath}
    <div class="ip-preview">
      <img src={previewUrl} alt="Selected preview" />
    </div>
  {/if}

  <div class="ip-caption-row">
    <input
      class="modal-input"
      type="text"
      bind:value={caption}
      placeholder="Caption (optional)"
      aria-label="Image caption"
    />
  </div>

  <div class="modal-actions">
    <button class="btn-cancel" onclick={closeImagePicker}>Cancel</button>
    <button class="btn-confirm" onclick={handleInsert} disabled={!canInsert}>
      Insert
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
  .ip-tabs {
    display: flex;
    gap: 4px;
    margin-bottom: 14px;
    border-bottom: 1px solid var(--color-border-secondary, #d1d5db);
  }
  .ip-tabs button {
    background: transparent;
    border: none;
    border-bottom: 2px solid transparent;
    padding: 6px 12px;
    font-size: 14px;
    cursor: pointer;
    color: var(--color-text-secondary, #6b7280);
  }
  .ip-tabs button.active {
    color: var(--color-text-primary, #374151);
    border-bottom-color: var(--color-border-focus, #3b82f6);
    font-weight: 500;
  }
  .ip-upload-row {
    margin-bottom: 12px;
  }
  .btn-upload {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    background: var(--color-interactive, #3b82f6);
    color: var(--color-text-inverse, #ffffff);
    border: none;
    padding: 8px 16px;
    font-size: 14px;
    border-radius: 6px;
    cursor: pointer;
    font-weight: 500;
  }
  .btn-upload:disabled {
    background: var(--color-interactive-muted, #e5e7eb);
    color: var(--color-text-tertiary, #9ca3af);
    cursor: not-allowed;
  }
  .ip-spinner {
    display: inline-block;
    width: 14px;
    height: 14px;
    border: 2px solid var(--color-text-inverse, #ffffff);
    border-top-color: transparent;
    border-radius: 50%;
    animation: spin 0.6s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .ip-error {
    margin-bottom: 12px;
    padding: 8px 12px;
    font-size: 13px;
    color: var(--color-danger, #dc2626);
    background: var(--color-danger-light, #fef2f2);
    border-radius: 6px;
    border: 1px solid var(--color-border-danger, #fca5a5);
  }
  .ip-browse {
    min-height: 140px;
    margin-bottom: 12px;
  }
  .ip-browse-msg {
    padding: 40px 12px;
    text-align: center;
    font-size: 13px;
    color: var(--color-text-tertiary, #9ca3af);
  }
  .ip-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
    gap: 8px;
    max-height: 240px;
    overflow-y: auto;
  }
  .ip-grid-item {
    padding: 0;
    border: 2px solid var(--color-border-secondary, #d1d5db);
    border-radius: 6px;
    background: var(--color-surface-secondary, #f9fafb);
    cursor: pointer;
    overflow: hidden;
    aspect-ratio: 1;
  }
  .ip-grid-item.selected {
    border-color: var(--color-border-focus, #3b82f6);
  }
  .ip-grid-item img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .ip-preview {
    width: 100%;
    height: 120px;
    border-radius: 8px;
    overflow: hidden;
    background: var(--color-surface-secondary, #f9fafb);
    border: 1px solid var(--color-border-secondary, #d1d5db);
    margin-bottom: 12px;
  }
  .ip-preview img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
  }
  .ip-caption-row {
    margin-bottom: 16px;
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
    box-sizing: border-box;
  }
  .modal-input:focus {
    border-color: var(--color-border-focus, #3b82f6);
  }
  .modal-actions {
    display: flex;
    gap: 10px;
    justify-content: flex-end;
    align-items: center;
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
  }
  .btn-confirm:disabled {
    background: var(--color-interactive-muted, #e5e7eb);
    color: var(--color-text-tertiary, #9ca3af);
    cursor: not-allowed;
  }
</style>

<script lang="ts">
  /**
   * AssetPickerModal — shared modal shell for picking workspace images.
   * Used by both ImagePicker (in-note images) and BannerImagePicker.
   *
   * Features:
   *   • Upload tab — OS file picker → uploadAsset() → set selectedPath
   *   • Browse tab — <AssetBrowser> grid of existing images
   *   • Path input — optional manual text input with live preview
   *   • Caption input — optional, for in-note image alt text
   *   • Paste/drop — auto-upload image files dropped/pasted on the modal
   *   • Preview — live image preview with configurable object-fit
   *   • Actions — Cancel + Submit (and optional Remove)
   *
   * Behavioral differences are controlled via props:
   *   - autoUploadSubmit: upload auto-calls onSubmit (banner) vs just sets path (in-note)
   *   - showPathInput: show manual path text entry (banner) vs hide (in-note)
   *   - showCaption: show caption input (in-note) vs hide (banner)
   *   - showPreviewStatus: show "Image found/not found" overlay (banner) vs hide (in-note)
   *   - previewObjectFit: 'cover' for banner, 'contain' for in-note
   *   - showRemove: show danger button (banner only)
   */
  import Modal from './Modal.svelte';
  import AssetBrowser from './AssetBrowser.svelte';
  import { openFilePicker } from '@utils/filePicker';
  import { uploadAsset } from '@api/client';
  import { getAssetUrl } from '@utils/assetUrls';
  import { extractImageFiles } from '@utils/imageFiles';

  interface Props {
    isOpen: boolean;
    onClose: () => void;
    title: string;
    description: string;
    workspaceRoot: string;
    defaultTab?: 'upload' | 'browse';
    showPathInput?: boolean;
    pathPlaceholder?: string;
    initialPath?: string;
    showCaption?: boolean;
    showPreviewStatus?: boolean;
    previewObjectFit?: 'contain' | 'cover';
    submitLabel?: string;
    showRemove?: boolean;
    removeLabel?: string;
    onSubmit: (path: string, caption?: string) => void;
    onRemove?: () => void;
    autoUploadSubmit?: boolean;
  }

  let {
    isOpen,
    onClose,
    title,
    description,
    workspaceRoot,
    defaultTab = 'upload',
    showPathInput = false,
    pathPlaceholder = '.assets/images/',
    initialPath = '',
    showCaption = false,
    showPreviewStatus = false,
    previewObjectFit = 'contain',
    submitLabel = 'Insert',
    showRemove = false,
    removeLabel = 'Remove',
    onSubmit,
    onRemove,
    autoUploadSubmit = false,
  }: Props = $props();

  const ACCEPT = 'image/jpeg,image/png,image/gif,image/webp,image/svg+xml';

  const titleId = 'asset-picker-title';
  const descriptionId = 'asset-picker-description';

  let tab = $state<'upload' | 'browse'>('upload');
  let selectedPath = $state('');
  let pathInput = $state('');
  let caption = $state('');
  let uploading = $state(false);
  let uploadError = $state<string | null>(null);

  let previewOk = $state(false);
  let previewFailed = $state(false);

  let browseTriggered = $state(false);

  $effect(() => {
    if (isOpen) {
      tab = defaultTab;
      selectedPath = initialPath;
      pathInput = initialPath;
      caption = '';
      uploading = false;
      uploadError = null;
      previewOk = false;
      previewFailed = false;
      browseTriggered = false;
    }
  });

  const effectivePath = $derived(showPathInput ? pathInput.trim() : selectedPath.trim());

  const previewUrl = $derived(
    effectivePath ? getAssetUrl(effectivePath, workspaceRoot || undefined) : '',
  );

  const hasValue = $derived(effectivePath.length > 0);

  const canSubmit = $derived(effectivePath.length > 0 && !uploading);

  function selectTab(next: 'upload' | 'browse'): void {
    tab = next;
    if (next === 'browse' && !browseTriggered) {
      browseTriggered = true;
    }
  }

  function handleBrowseSelect(path: string): void {
    selectedPath = path;
    if (showPathInput) {
      pathInput = path;
    }
  }

  async function handleUpload(): Promise<void> {
    uploadError = null;
    const files = await openFilePicker({ accept: ACCEPT });
    if (files.length === 0) return;
    await uploadFile(files[0]);
  }

  async function uploadFile(file: File): Promise<void> {
    uploading = true;
    uploadError = null;
    try {
      const result = await uploadAsset(file, workspaceRoot || undefined);
      selectedPath = result.path;
      if (showPathInput) {
        pathInput = result.path;
      }
      if (autoUploadSubmit) {
        onSubmit(result.path);
      }
    } catch (err) {
      uploadError = err instanceof Error ? err.message : 'Upload failed';
    } finally {
      uploading = false;
    }
  }

  function handlePathInputKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      handleSubmit();
    }
  }

  function handlePathInputChange(): void {
    selectedPath = pathInput.trim();
  }

  function handlePreviewLoad(): void {
    previewOk = true;
    previewFailed = false;
  }

  function handlePreviewError(): void {
    previewOk = false;
    previewFailed = true;
  }

  function handleSubmit(): void {
    const path = effectivePath;
    if (!path) return;
    if (showCaption) {
      onSubmit(path, caption.trim());
    } else {
      onSubmit(path);
    }
  }

  function handlePaste(event: ClipboardEvent): void {
    const files = extractImageFiles(event.clipboardData);
    if (files.length === 0) return;
    event.preventDefault();
    void uploadFile(files[0]);
  }

  function handleDrop(event: DragEvent): void {
    const files = extractImageFiles(event.dataTransfer);
    if (files.length === 0) return;
    event.preventDefault();
    void uploadFile(files[0]);
  }

  const previewFitClass = $derived(
    previewObjectFit === 'cover' ? 'asset-picker-preview--cover' : 'asset-picker-preview--contain',
  );
</script>

<div onpaste={handlePaste} ondrop={handleDrop}>
  <Modal {isOpen} {onClose} {titleId} {descriptionId}>
    <h3 id={titleId} class="modal-title">{title}</h3>
    <p id={descriptionId} class="modal-message">{description}</p>

    <div class="asset-picker-tabs" role="tablist">
      <button
        role="tab"
        aria-selected={tab === 'upload'}
        class="asset-picker-tab"
        class:active={tab === 'upload'}
        onclick={() => selectTab('upload')}
      >Upload</button>
      <button
        role="tab"
        aria-selected={tab === 'browse'}
        class="asset-picker-tab"
        class:active={tab === 'browse'}
        onclick={() => selectTab('browse')}
      >Browse</button>
    </div>

    {#if tab === 'upload'}
      <div class="asset-picker-upload-row">
        <button
          class="btn-upload"
          onclick={handleUpload}
          disabled={uploading}
          aria-label="Upload image from your computer"
        >
          {#if uploading}
            <span class="asset-picker-spinner"></span> Uploading…
          {:else}
            📁 Choose image
          {/if}
        </button>
        {#if showPathInput}
          <span class="asset-picker-or">or enter path:</span>
        {/if}
      </div>
      {#if uploadError}
        <div class="asset-picker-error" role="alert">{uploadError}</div>
      {/if}
    {:else}
      <AssetBrowser
        {workspaceRoot}
        selectedPath={selectedPath}
        onSelect={handleBrowseSelect}
      />
    {/if}

    {#if showPathInput}
      <div class="asset-picker-input-row">
        <input
          class="modal-input"
          type="text"
          bind:value={pathInput}
          oninput={handlePathInputChange}
          onkeydown={handlePathInputKeydown}
          placeholder={pathPlaceholder}
          aria-label="Image path"
        />
      </div>
    {/if}

    {#if hasValue}
      <div class="asset-picker-preview {previewFitClass}">
        {#if previewUrl}
          <img
            src={previewUrl}
            alt="Preview"
            onload={handlePreviewLoad}
            onerror={handlePreviewError}
          />
          {#if showPreviewStatus && previewOk}
            <div class="asset-picker-preview-ok" role="status">✓ Image found</div>
          {/if}
          {#if showPreviewStatus && previewFailed}
            <div class="asset-picker-preview-error">
              <span class="asset-picker-preview-error-icon">⚠</span>
              Image not found at this path
            </div>
          {/if}
        {/if}
      </div>
    {:else}
      <div class="asset-picker-preview asset-picker-preview--empty">
        <span>Preview will appear here</span>
      </div>
    {/if}

    {#if showCaption}
      <div class="asset-picker-caption">
        <input
          class="modal-input"
          type="text"
          bind:value={caption}
          placeholder="Caption (optional)"
          aria-label="Image caption"
        />
      </div>
    {/if}

    <div class="modal-actions">
      {#if showRemove && onRemove}
        <button class="btn-danger" onclick={onRemove}>
          {removeLabel}
        </button>
        <div class="modal-actions__spacer"></div>
      {/if}
      <button class="btn-cancel" onclick={onClose}>Cancel</button>
      <button class="btn-confirm" onclick={handleSubmit} disabled={!canSubmit}>
        {submitLabel}
      </button>
    </div>
  </Modal>
</div>
<script lang="ts">
  /**
   * PdfPickerModal (§55) — a filterable list of the workspace's PDFs. Opened by
   * the `/pdf` slash command; picking one inserts a `[[path]]` wikilink.
   */
  import Modal from '@components/Modal.svelte';
  import { getIsOpen, closePdfPicker, pickPdf } from '@stores/pdfPickerModal.svelte';
  import { getTree } from '@stores/fileTree.svelte';
  import type { FileNode } from '@app-types/index';
  import FileIcon from 'lucide-svelte/icons/file';

  const titleId = 'pdf-picker-title';

  let query = $state('');
  let inputEl: HTMLInputElement | null = $state(null);

  /** All `.pdf` nodes in the tree, as { path, name }. */
  function collectPdfs(nodes: FileNode[], out: { path: string; name: string }[] = []): { path: string; name: string }[] {
    for (const n of nodes) {
      if (!n.is_dir && n.is_pdf) out.push({ path: n.path, name: n.name.replace(/\.pdf$/i, '') });
      if (n.is_dir && n.children) collectPdfs(n.children, out);
    }
    return out;
  }

  const allPdfs = $derived(collectPdfs(getTree()).sort((a, b) => a.path.localeCompare(b.path)));
  const filtered = $derived(
    query.trim()
      ? allPdfs.filter((p) => p.path.toLowerCase().includes(query.trim().toLowerCase()))
      : allPdfs,
  );

  $effect(() => {
    if (getIsOpen()) {
      query = '';
      requestAnimationFrame(() => inputEl?.focus());
    }
  });

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (filtered.length > 0) pickPdf(filtered[0].path);
    }
  }
</script>

<Modal isOpen={getIsOpen()} onClose={closePdfPicker} {titleId}>
  <h3 id={titleId} class="modal-title">Insert PDF link</h3>
  <div class="modal-input-wrapper">
    <input
      class="modal-input"
      type="text"
      bind:value={query}
      bind:this={inputEl}
      onkeydown={handleKeydown}
      placeholder="Filter PDFs…"
      aria-labelledby={titleId}
    />
  </div>

  {#if allPdfs.length === 0}
    <p class="pdf-picker-empty">No PDFs in this workspace. Import one first.</p>
  {:else if filtered.length === 0}
    <p class="pdf-picker-empty">No PDFs match “{query}”.</p>
  {:else}
    <ul class="pdf-picker-list">
      {#each filtered as pdf (pdf.path)}
        <li>
          <button class="pdf-picker-item" onclick={() => pickPdf(pdf.path)}>
            <FileIcon size={14} strokeWidth={1.75} />
            <span class="pdf-picker-name">{pdf.name}</span>
            <span class="pdf-picker-path">{pdf.path}</span>
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</Modal>

<style>
  .pdf-picker-empty {
    margin: 8px 0 0;
    font-size: 13px;
    color: var(--color-text-tertiary);
  }

  .pdf-picker-list {
    list-style: none;
    margin: 8px 0 0;
    padding: 0;
    max-height: 320px;
    overflow-y: auto;
  }

  .pdf-picker-item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 7px 8px;
    border: none;
    border-radius: var(--border-radius-sm);
    background: none;
    text-align: left;
    cursor: pointer;
    color: var(--color-text-primary);
  }

  .pdf-picker-item:hover {
    background: var(--color-surface-secondary);
  }

  .pdf-picker-name {
    font-size: 13px;
    font-weight: 500;
    flex-shrink: 0;
  }

  .pdf-picker-path {
    font-size: 11px;
    color: var(--color-text-tertiary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>

<script lang="ts">
  /** DropToUpload — files dropped on what is inside go into `folder`. */
  import type { Snippet } from 'svelte';
  import { isExternalFileDrag, readFilesFromDataTransfer } from '@utils/filePicker';
  import { importInto } from '@utils/transferFiles';
  import Upload from 'lucide-svelte/icons/upload';

  interface Props {
    /** Folder path; '' for the workspace. */
    folder: string;
    name: string;
    children: Snippet;
  }
  let { folder, name, children }: Props = $props();

  let over = $state(false);
  let el: HTMLElement | null = $state(null);

  function onDragOver(e: DragEvent): void {
    if (!e.dataTransfer || !isExternalFileDrag(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    over = true;
  }

  function onDragLeave(e: DragEvent): void {
    if (!el?.contains(e.relatedTarget as Node | null)) over = false;
  }

  async function onDrop(e: DragEvent): Promise<void> {
    over = false;
    if (!e.dataTransfer || !isExternalFileDrag(e.dataTransfer)) return;
    e.preventDefault();
    // The page can be turned while the files are read.
    const target = folder;
    await importInto(await readFilesFromDataTransfer(e.dataTransfer), target);
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div bind:this={el} class="drop" ondragenter={onDragOver} ondragover={onDragOver} ondragleave={onDragLeave} ondrop={onDrop}>
  {@render children()}
  {#if over}
    <div class="drop__here"><Upload size={28} strokeWidth={1.8} aria-hidden="true" /> Add to {name}</div>
  {/if}
</div>

<style>
  .drop {
    position: relative;
    height: 100%;
  }

  .drop__here {
    position: absolute;
    inset: 10px;
    z-index: 2;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    border: 2px dashed var(--color-text-primary);
    border-radius: 8px;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    font-size: 20px;
    font-weight: 700;
    pointer-events: none;
  }
</style>

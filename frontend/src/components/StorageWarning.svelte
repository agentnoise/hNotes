<script lang="ts">
  /**
   * StorageWarning — says that notes in `path` are lost when the server's
   * container is replaced, as an update does. Shows nothing when they are kept.
   */
  import type { Snippet } from 'svelte';
  import { checkStorage } from '@api/client';
  import { isAbsolutePath } from '@utils/pathUtils';
  import type { StorageCheck } from '@app-types/index';
  import TriangleAlert from 'lucide-svelte/icons/triangle-alert';

  interface Props {
    path: string;
    /** Offers to go to the data folder, where a folder can be picked. */
    onGo?: (path: string) => void;
    /** More buttons. */
    actions?: Snippet;
  }

  let { path, onGo, actions }: Props = $props();

  const GUIDE =
    'https://github.com/agentnoise/hNotes/blob/master/documentation/install_server.md#keep-your-notes-on-a-mapped-volume';

  let check = $state.raw<StorageCheck | null>(null);

  $effect(() => {
    const folder = path.trim();
    check = null;
    if (!isAbsolutePath(folder)) return;
    let current = true;
    // The path may be being typed.
    const timer = setTimeout(async () => {
      // An older server can't tell: then there is nothing to say.
      const result = await checkStorage(folder).catch(() => null);
      if (current) check = result;
    }, 200);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  });
</script>

{#if check && !check.kept}
  <div class="storage-warning" role="alert">
    <TriangleAlert size={18} strokeWidth={2} aria-hidden="true" />
    <div class="storage-warning__text">
      <strong>Notes in this folder will be lost when you update hnotes.</strong>
      {#if check.data_dir_kept}
        It is inside the container, not on a mapped volume. Keep your notes in a folder inside
        <code>{check.data_dir}</code>.
      {:else}
        No volume is mapped to <code>{check.data_dir}</code>, so everything goes when the container
        is replaced. Map one before you start writing.
      {/if}
      <span class="storage-warning__actions">
        {#if onGo && check.data_dir_kept}
          {@const dir = check.data_dir}
          <button type="button" onclick={() => onGo(dir)}>Go to {dir}</button>
        {/if}
        <a href={GUIDE} target="_blank" rel="noopener noreferrer">How to fix this</a>
        {@render actions?.()}
      </span>
    </div>
  </div>
{/if}

<style>
  .storage-warning {
    display: flex;
    gap: 10px;
    padding: 10px 12px;
    border: 1px solid var(--color-border-warning);
    border-radius: 6px;
    /* Some themes have a see-through warning color. */
    background: linear-gradient(var(--color-warning-light) 0 0) var(--color-surface-primary);
    color: var(--color-text-primary);
    font-size: 13px;
    line-height: 1.45;
    text-align: left;
  }

  .storage-warning > :global(svg) {
    flex: none;
    margin-top: 1px;
  }

  .storage-warning__text {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .storage-warning code {
    font-family: var(--font-mono);
    font-size: 12px;
  }

  .storage-warning__actions {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 16px;
    margin-top: 6px;
  }

  .storage-warning__actions :global(:is(a, button)) {
    padding: 2px 0;
    border: none;
    background: none;
    color: inherit;
    font: inherit;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 3px;
    cursor: pointer;
  }
</style>

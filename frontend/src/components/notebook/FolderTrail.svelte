<script lang="ts">
  /** FolderTrail — a folder and the folders around it, each one a link. */
  import type { FileNode } from '@app-types/index';
  import { getTree } from '@stores/fileTree.svelte';
  import { folderTrail } from '@utils/notebookPages';

  interface Props {
    folder: string;
    onOpen: (folder: FileNode) => void;
  }
  let { folder, onOpen }: Props = $props();
</script>

<nav class="trail" aria-label="Folders">
  {#each folderTrail(getTree(), folder) as node, i (node.path)}
    {#if i > 0}<span class="trail__sep" aria-hidden="true">/</span>{/if}
    <button type="button" class="trail__link" onclick={() => onOpen(node)}>{node.name}</button>
  {/each}
</nav>

<style>
  .trail {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 7px;
    min-width: 0;
    margin-bottom: 4px;
    color: var(--color-text-secondary);
    font-size: 15px;
  }

  .trail__sep {
    color: var(--color-text-tertiary);
  }

  .trail__link {
    min-width: 0;
    padding: 0;
    border: none;
    background: none;
    color: inherit;
    font-size: inherit;
    text-align: left;
    text-decoration: underline;
    text-underline-offset: 3px;
    overflow-wrap: anywhere;
    cursor: pointer;
  }

  .trail__link:hover {
    color: var(--color-text-primary);
  }
</style>

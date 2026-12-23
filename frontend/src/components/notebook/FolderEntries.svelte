<script lang="ts">
  /**
   * FolderEntries — what a folder holds, as a list on the left page. An arrow
   * unfolds a subfolder in place; its name turns to it. The open note has its
   * headings under it.
   */
  import type { FileNode } from '@app-types/index';
  import FolderEntries from './FolderEntries.svelte';
  import NoteOutline from '@components/notebook/NoteOutline.svelte';
  import { getUnfolded, toggleUnfolded } from '@stores/notebook.svelte';
  import { getHeadings } from '@stores/noteOutline.svelte';
  import { kindLabel, pageName } from '@utils/notebookPages';
  import { formatRelativeTime } from '@utils/format';
  import ChevronDown from 'lucide-svelte/icons/chevron-down';
  import ChevronRight from 'lucide-svelte/icons/chevron-right';

  interface Props {
    nodes: FileNode[];
    /** The open tab, marked in the list. */
    active: string | null;
    onOpenFolder: (folder: FileNode) => void;
    onOpenPage: (path: string) => void;
    /** Called when a heading of the open note was chosen. */
    onGo: () => void;
  }
  let { nodes, active, onOpenFolder, onOpenPage, onGo }: Props = $props();

  /** The line under an entry's name. */
  function about(node: FileNode): string {
    if (node.is_dir) {
      const count = (node.children ?? []).length;
      return count === 0 ? 'Empty' : count === 1 ? '1 inside' : `${count} inside`;
    }
    const changed = node.modified == null ? '' : `changed ${formatRelativeTime(node.modified)}`;
    const kind = kindLabel(node.path);
    if (!kind) return changed ? changed[0].toUpperCase() + changed.slice(1) : '';
    return changed ? `${kind}, ${changed}` : kind;
  }
</script>

<ul class="entries">
  {#each nodes as node (node.path)}
    {@const unfolded = node.is_dir && getUnfolded().includes(node.path)}
    <li>
      <div class="entry-row">
        <button
          type="button"
          class="entry"
          class:entry--on={node.path === active}
          aria-current={node.path === active ? 'page' : undefined}
          onclick={() => (node.is_dir ? onOpenFolder(node) : onOpenPage(node.path))}
        >
          <span class="entry__name">{node.is_dir ? node.name : pageName(node.path)}</span>
          <span class="entry__about">{about(node)}</span>
        </button>
        {#if node.is_dir && node.children?.length}
          <button
            type="button"
            class="entry-fold"
            onclick={() => toggleUnfolded(node.path)}
            aria-expanded={unfolded}
            aria-label="What's in {node.name}"
            title={unfolded ? 'Fold up' : 'Look inside'}
          >
            {#if unfolded}<ChevronDown size={18} strokeWidth={2} />{:else}<ChevronRight size={18} strokeWidth={2} />{/if}
          </button>
        {/if}
      </div>
      {#if unfolded}
        <div class="inside">
          <FolderEntries nodes={node.children ?? []} {active} {onOpenFolder} {onOpenPage} {onGo} />
        </div>
      {:else if node.path === active && getHeadings(active).length > 1}
        <div class="inside inside--headings">
          <NoteOutline note={node.path} {onGo} />
        </div>
      {/if}
    </li>
  {/each}
</ul>

<style>
  .entries {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .entry-row {
    display: flex;
    align-items: center;
    gap: 2px;
  }

  .entry {
    flex: 1;
    min-width: 0;
    padding: 8px 10px;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    text-align: left;
    cursor: pointer;
  }

  .entry:hover,
  .entry-fold:hover {
    background: var(--color-surface-hover);
  }

  .entry--on {
    background: var(--color-surface-active);
    box-shadow: inset 3px 0 0 var(--folder-color);
  }

  .entry__name {
    display: block;
    font-size: 17px;
    font-weight: 700;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }

  .entry__about {
    display: block;
    font-size: 14.5px;
    color: var(--color-text-secondary);
  }

  .entry-fold {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 40px;
    height: 40px;
    padding: 0;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-secondary);
    cursor: pointer;
  }

  /* What is inside hangs from a line in the folder's color. */
  .inside {
    margin: 2px 0 8px 12px;
    padding-left: 6px;
    border-left: 2px solid var(--folder-color);
  }

  .inside--headings {
    margin-top: 4px;
  }
</style>

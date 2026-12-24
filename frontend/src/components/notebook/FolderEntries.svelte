<script lang="ts">
  /**
   * FolderEntries — what a folder holds, as a list on the left page. A
   * subfolder unfolds in place, and a button beside it then turns to its own
   * page. The open note has its headings under it.
   */
  import type { FileNode } from '@app-types/index';
  import FolderEntries from './FolderEntries.svelte';
  import NoteOutline from '@components/notebook/NoteOutline.svelte';
  import { getUnfolded, toggleUnfolded } from '@stores/notebook.svelte';
  import { getHeadings } from '@stores/noteOutline.svelte';
  import { folderColor, kindLabel, pageName } from '@utils/notebookPages';
  import { formatShortDate } from '@utils/format';
  import { getTree } from '@stores/fileTree.svelte';
  import { tabKind } from '@stores/tabs.svelte';
  import ChevronDown from 'lucide-svelte/icons/chevron-down';
  import ChevronRight from 'lucide-svelte/icons/chevron-right';
  import BookOpen from 'lucide-svelte/icons/book-open';
  import File from 'lucide-svelte/icons/file';
  import FileText from 'lucide-svelte/icons/file-text';
  import Folder from 'lucide-svelte/icons/folder';
  import PenLine from 'lucide-svelte/icons/pen-line';
  import Presentation from 'lucide-svelte/icons/presentation';
  import ArrowRight from 'lucide-svelte/icons/arrow-right';
  import Table2 from 'lucide-svelte/icons/table-2';

  const KIND_ICONS: Partial<Record<ReturnType<typeof tabKind>, typeof File>> = {
    note: FileText,
    database: Table2,
    pdf: BookOpen,
    writtenNote: PenLine,
    whiteboard: Presentation,
  };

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

  /** A folder with something in it unfolds; an empty one is turned to. */
  function choose(node: FileNode): void {
    if (!node.is_dir) onOpenPage(node.path);
    else if (node.children?.length) toggleUnfolded(node.path);
    else onOpenFolder(node);
  }

  function inside(count: number): string {
    return count === 0 ? 'Nothing inside' : `${count} inside`;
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
          class:entry--folder={node.is_dir}
          class:entry--on={node.path === active}
          aria-current={node.path === active ? 'page' : undefined}
          aria-expanded={node.is_dir && node.children?.length ? unfolded : undefined}
          title={node.is_dir ? node.name : pageName(node.path)}
          onclick={() => choose(node)}
        >
          {#if node.is_dir}
            {@const count = (node.children ?? []).length}
            <span class="entry__icon" style:color="var(--nb-tab-{folderColor(getTree(), node.path)})">
              <Folder size={18} strokeWidth={1.8} fill="currentColor" aria-hidden="true" />
            </span>
            <span class="entry__name">{node.name}</span>
            <span class="entry__about" title={inside(count)}>{count || 'empty'}</span>
            {#if count}
              {#if unfolded}<ChevronDown size={16} strokeWidth={2} aria-hidden="true" />{:else}<ChevronRight size={16} strokeWidth={2} aria-hidden="true" />{/if}
            {/if}
          {:else}
            {@const Icon = KIND_ICONS[tabKind(node.path)] ?? File}
            {@const kind = kindLabel(node.path)}
            <span class="entry__icon"><Icon size={18} strokeWidth={1.8} aria-hidden="true" /></span>
            <span class="entry__name">{pageName(node.path)}</span>
            {#if kind}<span class="entry__kind">{kind}</span>{/if}
            <span class="entry__about">{formatShortDate(node.modified)}</span>
          {/if}
        </button>
        {#if unfolded}
          <button
            type="button"
            class="entry-open"
            onclick={() => onOpenFolder(node)}
            aria-label="Turn to {node.name}"
            title="Turn to {node.name}"
          >
            <ArrowRight size={18} strokeWidth={2} aria-hidden="true" />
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
    position: relative;
    display: flex;
    align-items: center;
    gap: 2px;
  }

  .entry {
    flex: 1;
    min-width: 0;
    min-height: 36px;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 4px 10px;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    text-align: left;
    cursor: pointer;
  }

  .entry:hover,
  .entry-open:hover {
    background: var(--color-surface-hover);
  }

  .entry--on {
    background: var(--color-surface-active);
    box-shadow: inset 3px 0 0 var(--folder-color);
  }

  .entry__name {
    flex: 1;
    min-width: 0;
    font-size: 17px;
    font-weight: 500;
    line-height: 1.3;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .entry--on .entry__name {
    font-weight: 700;
  }

  .entry--folder .entry__name {
    font-weight: 800;
  }

  .entry__icon {
    flex: none;
    display: flex;
    color: var(--color-text-secondary);
  }

  /* The icon says it; this is for screen readers. */
  .entry__kind {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  .entry__about {
    flex: none;
    font-size: 14.5px;
    color: var(--color-text-secondary);
  }

  .entry-open {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 36px;
    height: 36px;
    padding: 0;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-secondary);
    cursor: pointer;
  }

  /* What is inside hangs from a line in the folder's color. */
  .inside {
    margin: 0 0 4px 18px;
    padding-left: 6px;
    border-left: 2px solid var(--folder-color);
  }

  /* Big enough for a finger. */
  @media (pointer: coarse) {
    .entry {
      min-height: 44px;
    }

    .entry-open {
      width: 44px;
      height: 44px;
    }
  }

  .inside--headings {
    margin-top: 4px;
  }
</style>

<script lang="ts">
  /**
   * FolderEntries — what a folder holds, as a list on the left page. A
   * subfolder unfolds in place, and a button beside it then turns to its own
   * page. Notes with headings unfold too; the open one has them under it by
   * itself, except in Contents.
   */
  import type { FileNode } from '@app-types/index';
  import FolderEntries from './FolderEntries.svelte';
  import PageIcon from '@components/notebook/PageIcon.svelte';
  import FileMenu from '@components/notebook/FileMenu.svelte';
  import NoteOutline from '@components/notebook/NoteOutline.svelte';
  import { getUnfolded, toggleUnfolded } from '@stores/notebook.svelte';
  import { hasOutline, isOutlineShown, toggleOutline } from '@stores/noteOutline.svelte';
  import { openFileMenu } from '@utils/fileMenu';
  import { folderDrag } from '@utils/folderDrag';
  import { kindLabel, pageName } from '@utils/notebookPages';
  import { formatShortDate } from '@utils/format';
  import ChevronDown from 'lucide-svelte/icons/chevron-down';
  import ChevronRight from 'lucide-svelte/icons/chevron-right';
  import ArrowRight from 'lucide-svelte/icons/arrow-right';

  interface Props {
    nodes: FileNode[];
    /** The open tab, marked in the list. */
    active: string | null;
    onOpenFolder: (folder: FileNode) => void;
    onOpenPage: (path: string) => void;
    /** Called when a heading of the open note was chosen. */
    onGo?: () => void;
    /** As in a table of contents: dots up to the number or date, no icons. */
    dotted?: boolean;
  }
  let { nodes, active, onOpenFolder, onOpenPage, onGo = () => {}, dotted = false }: Props = $props();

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

<ul class="entries" class:entries--dotted={dotted}>
  {#each nodes as node (node.path)}
    {@const own = !dotted && node.path === active}
    {@const headed = !node.is_dir && hasOutline(node)}
    {@const unfolded = node.is_dir ? getUnfolded().includes(node.path) : headed && isOutlineShown(node.path, own)}
    <li>
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="entry-row" data-file={node.path} data-kind={node.is_dir ? 'folder' : 'page'} use:folderDrag={node.is_dir ? node.path : null} oncontextmenu={openFileMenu}>
        <button
          type="button"
          class="entry"
          class:entry--folder={node.is_dir}
          class:entry--on={node.path === active}
          aria-current={node.path === active ? 'page' : undefined}
          aria-expanded={headed || (node.is_dir && node.children?.length) ? unfolded : undefined}
          title={node.is_dir ? node.name : pageName(node.path)}
          onclick={() => choose(node)}
        >
          {#if node.is_dir}
            {@const count = (node.children ?? []).length}
            {#if !dotted}<PageIcon path={node.path} folder />{/if}
            <span class="entry__name">{node.name}</span>
            {#if dotted}<i class="entry__dots" aria-hidden="true"></i>{/if}
            <span class="entry__about" title={inside(count)}>{count || 'empty'}</span>
            {#if count}
              {#if unfolded}<ChevronDown size={16} strokeWidth={2} aria-hidden="true" />{:else}<ChevronRight size={16} strokeWidth={2} aria-hidden="true" />{/if}
            {/if}
          {:else}
            {@const kind = kindLabel(node.path)}
            {#if !dotted}<PageIcon path={node.path} />{/if}
            <span class="entry__name">{pageName(node.path)}</span>
            {#if dotted}<i class="entry__dots" aria-hidden="true"></i>{/if}
            {#if kind}<span class="entry__kind">{kind}</span>{/if}
            <span class="entry__about">{formatShortDate(node.modified)}</span>
            <span class="entry__room"></span>
          {/if}
        </button>
        {#if headed}
          <button
            type="button"
            class="entry-fold"
            data-own={own ? '' : undefined}
            tabindex="-1"
            onclick={() => void toggleOutline(node.path, own)}
            aria-label="{unfolded ? 'Hide' : 'Show'} the headings of {pageName(node.path)}"
            title={unfolded ? 'Hide headings' : 'Show headings'}
          >
            {#if unfolded}<ChevronDown size={16} strokeWidth={2} aria-hidden="true" />{:else}<ChevronRight size={16} strokeWidth={2} aria-hidden="true" />{/if}
          </button>
        {/if}
        {#if node.is_dir && unfolded}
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
        <FileMenu path={node.path} folder={node.is_dir} name={node.is_dir ? node.name : pageName(node.path)} />
      </div>
      {#if node.is_dir && unfolded}
        <div class="inside">
          <FolderEntries nodes={node.children ?? []} {dotted} {active} {onOpenFolder} {onOpenPage} {onGo} />
        </div>
      {:else if unfolded}
        <div class="inside inside--headings">
          <NoteOutline note={node.path} onOpen={() => onOpenPage(node.path)} onGo={dotted ? () => onOpenPage(node.path) : onGo} />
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

  /* Dates line up with the numbers of the folders, before their arrows. */
  .entry__room {
    flex: none;
    width: 16px;
  }
  .entry-fold {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 34px;
    height: 34px;
    margin-left: -36px;
    padding: 0;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    cursor: pointer;
  }
  .entry-fold:hover {
    background: var(--color-surface-hover);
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

  .entries--dotted .entry {
    min-height: 34px;
    gap: 8px;
    margin-left: -8px;
    padding: 4px 8px;
  }
  .entries--dotted .entry__name {
    flex: 0 1 auto;
  }
  .entries--dotted .entry--folder .entry__name {
    font-weight: 700;
  }
  .entry__dots {
    flex: 1;
    align-self: flex-end;
    min-width: 16px;
    margin-bottom: 7px;
    border-bottom: 2px dotted var(--color-border-secondary);
  }

  /* Big enough for a finger. */
  @media (pointer: coarse) {
    .entry,
    .entries--dotted .entry {
      min-height: 44px;
    }
    .entry__dots {
      margin-bottom: 12px;
    }

    .entry-open {
      width: 44px;
      height: 44px;
    }
    .entry-fold {
      width: 44px;
      height: 44px;
      margin-left: -46px;
    }
  }

  .inside--headings {
    margin-top: 4px;
  }
</style>

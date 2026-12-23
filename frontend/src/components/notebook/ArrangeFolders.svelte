<script lang="ts">
  /**
   * ArrangeFolders — the "Arrange" side of Contents: the order of folders,
   * which ones get a tab, and each one's color and picture. Works with
   * buttons, so it can be used by touch and keyboard; the file tree also
   * takes dragging.
   */
  import type { FileNode } from '@app-types/index';
  import { getTree } from '@stores/fileTree.svelte';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { setIconForPath } from '@stores/icons.svelte';
  import { showToast } from '@stores/toast.svelte';
  import {
    getFolderOrder,
    getFolderPictures,
    getFolderTabs,
    placeFolder,
    resetFolderOrder,
    setFolderPicture,
    setFolderTab,
  } from '@stores/folderSettings.svelte';
  import AssetPickerModal from '@components/AssetPickerModal.svelte';
  import { folderColor, folderContents, folderPicture, ownPicture, pictureUrl } from '@utils/notebookPages';
  import { FOLDER_PICTURES } from '@constants/folderPictures';
  import { ICON_COLORS, type IconColor } from '@constants/iconGlyphs';
  import ArrowUp from 'lucide-svelte/icons/arrow-up';
  import ArrowDown from 'lucide-svelte/icons/arrow-down';
  import ChevronDown from 'lucide-svelte/icons/chevron-down';
  import ChevronRight from 'lucide-svelte/icons/chevron-right';

  /** What the colors look like in this layout; the stored names are older. */
  const COLOR_NAMES: Record<IconColor, string> = {
    violet: 'Purple',
    blue: 'Blue',
    green: 'Green',
    amber: 'Brown',
    pink: 'Red',
    teal: 'Teal',
    indigo: 'Indigo',
    plum: 'Plum',
    olive: 'Olive',
    neutral: 'Gray',
  };

  let expanded = $state<string[]>([]);
  /** The folder whose color and picture are being chosen. */
  let editing = $state<string | null>(null);
  let choosingFile = $state<string | null>(null);

  const foldersIn = (path: string): FileNode[] => folderContents(getTree(), path).filter((n) => n.is_dir);
  const ordered = $derived(Object.keys(getFolderOrder()).length > 0);
  const root = $derived(getActiveWorkspace()?.root_path);

  function move(parent: string, name: string, step: -1 | 1): void {
    const names = foldersIn(parent).map((n) => n.name);
    const beside = names[names.indexOf(name) + step];
    if (beside) placeFolder(parent, names, name, beside, step === -1 ? 'before' : 'after');
  }

  function toggleExpanded(path: string): void {
    expanded = expanded.includes(path) ? expanded.filter((p) => p !== path) : [...expanded, path];
  }

  async function setColor(node: FileNode, color: IconColor | null): Promise<void> {
    const glyph = node.icon?.glyph ?? null;
    try {
      await setIconForPath(node.path, color === null && glyph === null ? null : { color, glyph });
    } catch {
      showToast("The color couldn't be saved");
    }
  }
</script>

{#snippet level(parent: string)}
  {@const folders = foldersIn(parent)}
  <ul class="arrange__list" class:arrange__list--inner={parent !== ''}>
    {#each folders as node, i (node.path)}
      {@const color = folderColor(getTree(), node.path)}
      {@const inner = foldersIn(node.path).length > 0}
      {@const tab = getFolderTabs()[node.path] ?? parent === ''}
      <li>
        <div class="row">
          {#if inner}
            <button
              type="button"
              class="icon-btn"
              onclick={() => toggleExpanded(node.path)}
              aria-expanded={expanded.includes(node.path)}
              aria-label="Folders in {node.name}"
            >
              {#if expanded.includes(node.path)}<ChevronDown size={16} />{:else}<ChevronRight size={16} />{/if}
            </button>
          {:else}
            <span class="icon-btn" aria-hidden="true"></span>
          {/if}
          <button
            type="button"
            class="row__look"
            onclick={() => (editing = editing === node.path ? null : node.path)}
            aria-expanded={editing === node.path}
            title="Color and picture"
          >
            <span class="chip" style:background="var(--nb-tab-{color})"></span>
            <span class="row__name">{node.name}</span>
          </button>
          <label class="row__tab"><input type="checkbox" checked={tab} onchange={(e) => setFolderTab(node.path, e.currentTarget.checked)} aria-label="Tab for {node.name}" /> Tab</label>
          <button type="button" class="icon-btn" disabled={i === 0} onclick={() => move(parent, node.name, -1)} aria-label="Move {node.name} up"><ArrowUp size={16} /></button>
          <button type="button" class="icon-btn" disabled={i === folders.length - 1} onclick={() => move(parent, node.name, 1)} aria-label="Move {node.name} down"><ArrowDown size={16} /></button>
        </div>
        {#if editing === node.path}
          {@const picture = folderPicture(getTree(), getFolderPictures(), node.path)}
          {@const own = getFolderPictures()[node.path]}
          <div class="look">
            <div class="swatches" role="group" aria-label="Color of {node.name}">
              {#each ICON_COLORS as c (c)}
                <button
                  type="button"
                  class="swatch"
                  class:swatch--on={node.icon?.color === c}
                  style:background="var(--nb-tab-{c})"
                  onclick={() => setColor(node, c)}
                  title={COLOR_NAMES[c]}
                  aria-label={COLOR_NAMES[c]}
                  aria-pressed={node.icon?.color === c}
                ></button>
              {/each}
              <button type="button" class="text-btn" disabled={!node.icon?.color} onclick={() => setColor(node, null)}>Usual color</button>
            </div>
            <div class="pictures" role="group" aria-label="Picture of {node.name}">
              {#each FOLDER_PICTURES as p (p.id)}
                <button
                  type="button"
                  class="picture"
                  class:picture--on={picture === p.id}
                  onclick={() => setFolderPicture(node.path, p.id)}
                  title="{p.title}. {p.by}"
                  aria-label="{p.title}. {p.by}"
                  aria-pressed={picture === p.id}
                ><img src={pictureUrl(p.id)} alt="" loading="lazy" /></button>
              {/each}
            </div>
            <div class="look__more">
              <button type="button" class="text-btn" onclick={() => (choosingFile = node.path)}>Your own picture…</button>
              <button type="button" class="text-btn" disabled={picture === 'none'} onclick={() => setFolderPicture(node.path, 'none')}>No picture</button>
              <button type="button" class="text-btn" disabled={own === undefined} onclick={() => setFolderPicture(node.path, null)}>Usual picture</button>
            </div>
          </div>
        {/if}
        {#if inner && expanded.includes(node.path)}
          {@render level(node.path)}
        {/if}
      </li>
    {/each}
  </ul>
{/snippet}

<div class="arrange">
  <p class="arrange__help">Move folders up or down, choose which ones get a tab, and click a name for its color and picture.</p>
  {@render level('')}
  {#if ordered}
    <button type="button" class="text-btn" onclick={resetFolderOrder}>Sort all folders A to Z</button>
  {/if}
</div>

{#if choosingFile !== null && root}
  <AssetPickerModal
    isOpen={true}
    onClose={() => (choosingFile = null)}
    title="Picture for {choosingFile.split('/').pop()}"
    description="Upload an image or browse the images in this workspace. Wide pictures fit best."
    workspaceRoot={root}
    defaultTab="upload"
    previewObjectFit="cover"
    submitLabel="Use picture"
    autoUploadSubmit={true}
    onSubmit={(path) => {
      if (choosingFile !== null) setFolderPicture(choosingFile, ownPicture(path));
      choosingFile = null;
    }}
  />
{/if}

<style>
  .arrange {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 0 24px 20px 20px;
  }

  .arrange__help {
    margin: 0 0 10px 8px;
    color: var(--color-text-secondary);
    font-size: 15px;
  }

  .arrange__list {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .arrange__list--inner {
    margin-left: 26px;
  }

  .row {
    display: flex;
    align-items: center;
    gap: 4px;
    min-height: 40px;
  }

  .row__look {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 8px;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    font-size: 17px;
    font-weight: 700;
    text-align: left;
    cursor: pointer;
  }

  .row__look:hover,
  .row__look[aria-expanded='true'],
  .icon-btn:hover:enabled {
    background: var(--color-surface-hover);
  }

  .row__name {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .chip {
    flex: none;
    width: 16px;
    height: 16px;
    border-radius: 4px;
  }

  .row__tab {
    flex: none;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
    font-size: 15px;
    color: var(--color-text-secondary);
    cursor: pointer;
  }

  .row__tab input {
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: var(--color-text-primary);
  }

  .icon-btn {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-secondary);
  }

  button.icon-btn {
    cursor: pointer;
  }

  .icon-btn:disabled {
    opacity: 0.3;
    cursor: default;
  }

  .look {
    margin: 4px 0 14px 40px;
  }

  .swatches {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-bottom: 12px;
  }

  .swatch {
    width: 28px;
    height: 28px;
    padding: 0;
    border: none;
    border-radius: 6px;
    cursor: pointer;
  }

  .swatch--on,
  .picture--on {
    box-shadow:
      0 0 0 2px var(--color-surface-primary),
      0 0 0 4px var(--color-text-primary);
  }

  .pictures {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(92px, 1fr));
    gap: 8px;
    padding: 4px;
    max-height: 240px;
    overflow: auto;
  }

  .picture {
    padding: 0;
    border: none;
    border-radius: 4px;
    background: var(--color-surface-secondary);
    cursor: pointer;
    line-height: 0;
    overflow: hidden;
  }

  .picture img {
    width: 100%;
    aspect-ratio: 5 / 2;
    object-fit: cover;
    filter: var(--nb-picture);
  }

  .look__more {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 16px;
    margin-top: 10px;
  }

  .text-btn {
    padding: 4px 0;
    border: none;
    background: none;
    color: var(--color-text-primary);
    font-size: 15px;
    text-decoration: underline;
    text-underline-offset: 3px;
    cursor: pointer;
  }

  .text-btn:disabled {
    color: var(--color-text-tertiary);
    text-decoration: none;
    cursor: default;
  }
</style>

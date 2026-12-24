<script lang="ts">
  /**
   * FolderLook — a folder's color, icon and picture. The color and icon are
   * the ones Classic's file tree shows too; the picture is Notebook's.
   */
  import AssetPickerModal from '@components/AssetPickerModal.svelte';
  import { FOLDER_PICTURES } from '@constants/folderPictures';
  import { iconGlyphComponents } from '@constants/iconGlyphComponents';
  import { FOLDER_GLYPHS, ICON_COLORS, isIconColor, isIconGlyph, type IconColor, type IconGlyph } from '@constants/iconGlyphs';
  import { getTree } from '@stores/fileTree.svelte';
  import { getFolderPictures, setFolderPicture } from '@stores/folderSettings.svelte';
  import { setIconForPath } from '@stores/icons.svelte';
  import { showToast } from '@stores/toast.svelte';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { findFolder, folderColor, folderGlyph, folderPicture, ownPicture, pictureUrl } from '@utils/notebookPages';

  interface Props {
    folder: string;
  }
  let { folder }: Props = $props();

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

  const name = $derived(folder.split('/').pop() ?? folder);
  const icon = $derived(findFolder(getTree(), folder)?.icon);
  const ownColor = $derived(isIconColor(icon?.color) ? icon.color : null);
  const ownGlyph = $derived(isIconGlyph(icon?.glyph) ? icon.glyph : null);
  const color = $derived(folderColor(getTree(), folder));
  const glyph = $derived(folderGlyph(getTree(), folder));
  /** With the one chosen in Classic, when that isn't among them. */
  const glyphs = $derived<IconGlyph[]>(
    (FOLDER_GLYPHS as readonly IconGlyph[]).includes(glyph) ? [...FOLDER_GLYPHS] : [glyph, ...FOLDER_GLYPHS],
  );
  const picture = $derived(folderPicture(getTree(), getFolderPictures(), folder));
  const root = $derived(getActiveWorkspace()?.root_path);
  let choosingFile = $state(false);

  async function save(nextColor: IconColor | null, nextGlyph: IconGlyph | null): Promise<void> {
    try {
      await setIconForPath(folder, nextColor === null && nextGlyph === null ? null : { color: nextColor, glyph: nextGlyph });
    } catch {
      showToast("The change couldn't be saved");
    }
  }
</script>

<div class="look">
  <div class="look__row" role="group" aria-label="Color of {name}">
    {#each ICON_COLORS as c (c)}
      <button
        type="button"
        class="swatch"
        class:swatch--on={ownColor === c}
        style:background="var(--nb-tab-{c})"
        onclick={() => save(c, ownGlyph)}
        title={COLOR_NAMES[c]}
        aria-label={COLOR_NAMES[c]}
        aria-pressed={ownColor === c}
      ></button>
    {/each}
    <button type="button" class="text-btn" disabled={!ownColor} onclick={() => save(null, ownGlyph)}>Usual color</button>
  </div>

  <div class="glyphs" role="group" aria-label="Icon of {name}" style:--glyph-color="var(--nb-tab-{color})">
    {#each glyphs as g (g)}
      {@const Glyph = iconGlyphComponents[g]}
      <button
        type="button"
        class="glyph"
        class:glyph--on={glyph === g}
        onclick={() => save(ownColor, g)}
        title={g.replaceAll('-', ' ')}
        aria-label={g.replaceAll('-', ' ')}
        aria-pressed={glyph === g}
      >
        <Glyph size={19} strokeWidth={2} aria-hidden="true" />
      </button>
    {/each}
  </div>
  <button type="button" class="text-btn" disabled={!ownGlyph} onclick={() => save(ownColor, null)}>Usual icon</button>

  <div class="pictures" role="group" aria-label="Picture of {name}">
    {#each FOLDER_PICTURES as p (p.id)}
      <button
        type="button"
        class="picture"
        class:picture--on={picture === p.id}
        onclick={() => setFolderPicture(folder, p.id)}
        title="{p.title}. {p.by}"
        aria-label="{p.title}. {p.by}"
        aria-pressed={picture === p.id}
      ><img src={pictureUrl(p.id)} alt="" loading="lazy" /></button>
    {/each}
  </div>
  <div class="look__row look__row--links">
    <button type="button" class="text-btn" onclick={() => (choosingFile = true)}>Your own picture…</button>
    <button type="button" class="text-btn" disabled={picture === 'none'} onclick={() => setFolderPicture(folder, 'none')}>No picture</button>
    <button type="button" class="text-btn" disabled={getFolderPictures()[folder] === undefined} onclick={() => setFolderPicture(folder, null)}>Usual picture</button>
  </div>
</div>

{#if choosingFile && root}
  <AssetPickerModal
    isOpen={true}
    onClose={() => (choosingFile = false)}
    title="Picture for {name}"
    description="Upload an image or browse the images in this workspace. Wide pictures fit best."
    workspaceRoot={root}
    defaultTab="upload"
    previewObjectFit="cover"
    submitLabel="Use picture"
    autoUploadSubmit={true}
    onSubmit={(path) => {
      setFolderPicture(folder, ownPicture(path));
      choosingFile = false;
    }}
  />
{/if}

<style>
  .look__row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-bottom: 14px;
  }

  .look__row--links {
    gap: 6px 16px;
    margin: 10px 0 0;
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

  .glyphs {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(38px, 1fr));
    gap: 2px;
    max-height: 164px;
    overflow: auto;
  }

  .glyph {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 38px;
    padding: 0;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    cursor: pointer;
  }

  .glyph:hover {
    background: var(--color-surface-hover);
  }

  .glyph--on,
  .glyph--on:hover {
    background: var(--glyph-color);
    color: var(--nb-on-tab);
  }

  .pictures {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(92px, 1fr));
    gap: 8px;
    margin-top: 10px;
    padding: 4px;
    max-height: 200px;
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

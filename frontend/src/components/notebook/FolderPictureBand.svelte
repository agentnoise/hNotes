<script lang="ts">
  /**
   * FolderPictureBand — the picture at the top of the left page, with a small
   * button that swaps it for another. Shows the folder's color while there is
   * no picture, or when it can't be loaded.
   */
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { getTree } from '@stores/fileTree.svelte';
  import { getFolderPictures, setFolderPicture } from '@stores/folderSettings.svelte';
  import { getPictureSize } from '@stores/layout.svelte';
  import { folderPicture, otherPicture, pictureUrl } from '@utils/notebookPages';
  import { FOLDER_PICTURES } from '@constants/folderPictures';
  import Shuffle from 'lucide-svelte/icons/shuffle';

  interface Props {
    folder: string;
    color: string;
  }
  let { folder, color }: Props = $props();

  const picture = $derived(folderPicture(getTree(), getFolderPictures(), folder));
  const url = $derived(pictureUrl(picture, getActiveWorkspace()?.root_path));
  const work = $derived(FOLDER_PICTURES.find((p) => p.id === picture));
  let failed = $state<string | null>(null);
</script>

<div class="band band--{getPictureSize()}" class:band--plain={!url || failed === url} style:background="var(--nb-tab-{color})">
  {#if url && failed !== url}
    <img class="band__img" src={url} alt="" title={work ? `${work.title}. ${work.by}` : undefined} onerror={() => (failed = url)} />
  {/if}
  <button
    type="button"
    class="band__shuffle"
    onclick={() => setFolderPicture(folder, otherPicture(picture))}
    disabled={!getActiveWorkspace()}
    title="Another picture"
    aria-label="Another picture"
  >
    <Shuffle size={15} strokeWidth={2} />
  </button>
</div>

<style>
  .band {
    position: relative;
    flex: none;
    height: clamp(96px, 21vh, 200px);
  }

  .band--medium {
    height: clamp(76px, 13vh, 124px);
  }

  .band--plain {
    height: 72px;
  }

  .band--small {
    height: 56px;
  }

  .band__img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    filter: var(--nb-picture);
  }

  .band__shuffle {
    position: absolute;
    right: 12px;
    bottom: 9px;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    padding: 0;
    border: none;
    border-radius: 6px;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    cursor: pointer;
    opacity: 0;
    transition: opacity 0.15s ease;
  }

  .band:hover .band__shuffle,
  .band__shuffle:focus-visible {
    opacity: 1;
  }

  /* No pointer to hover with: always there, and big enough to touch. */
  @media (hover: none) {
    .band__shuffle {
      width: 38px;
      height: 38px;
      opacity: 0.85;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .band__shuffle {
      transition: none;
    }
  }
</style>

<script lang="ts">
  /** ArtworkBrowser — the artwork shipped with the app, to choose one from. */
  import { FOLDER_PICTURES } from '@constants/folderPictures';
  import { artworkUrl } from '@utils/artwork';

  interface Props {
    selected: string | null;
    onSelect: (id: string) => void;
  }
  let { selected, onSelect }: Props = $props();
</script>

<div class="artworks" role="group" aria-label="Artwork">
  {#each FOLDER_PICTURES as p (p.id)}
    <button
      type="button"
      class="artwork"
      class:artwork--on={selected === p.id}
      aria-pressed={selected === p.id}
      aria-label="{p.title}. {p.by}"
      title="{p.title}. {p.by}"
      onclick={() => onSelect(p.id)}
    ><img src={artworkUrl(p.id)} alt="" loading="lazy" /></button>
  {/each}
</div>

<style>
  .artworks {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
    gap: 8px;
    max-height: 220px;
    margin-bottom: 12px;
    padding: 4px;
    overflow: auto;
  }

  .artwork {
    padding: 0;
    border: none;
    border-radius: 4px;
    background: var(--color-surface-secondary);
    line-height: 0;
    overflow: hidden;
    cursor: pointer;
  }

  .artwork--on {
    box-shadow:
      0 0 0 2px var(--color-surface-primary),
      0 0 0 4px var(--color-interactive);
  }

  .artwork img {
    width: 100%;
    aspect-ratio: 5 / 2;
    object-fit: cover;
  }
</style>

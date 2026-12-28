<script lang="ts">
  /**
   * NoteOutline — the headings of a note, as links to them. The one being read
   * is marked. Under the note's name on the left page, or beside the text when
   * the note uses both pages.
   */
  import { chooseHeading, getCurrentHeading, getOutline } from '@stores/noteOutline.svelte';

  interface Props {
    note: string;
    /** Opens the note, when a heading of another one is chosen. */
    onOpen?: () => void;
    /** Called when a heading of the open note was chosen, so a one-page window can turn to it. */
    onGo?: () => void;
  }
  let { note, onOpen = () => {}, onGo }: Props = $props();

  const headings = $derived(getOutline(note));
</script>

<ul class="outline" aria-label="Headings" data-note={note}>
  {#each headings as heading, i (i)}
    <li>
      <button
        type="button"
        class="outline__item"
        class:outline__item--on={i === getCurrentHeading(note)}
        style:padding-left="{12 + heading.depth * 14}px"
        aria-current={i === getCurrentHeading(note) ? 'location' : undefined}
        onclick={() => {
          let another = false;
          chooseHeading(note, i, () => (another = true));
          (another ? onOpen : onGo)?.();
        }}>{heading.text}</button
      >
    </li>
  {/each}
</ul>

<style>
  .outline {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .outline__item {
    display: block;
    width: 100%;
    padding: 4px 10px;
    border: none;
    border-radius: 4px;
    background: none;
    color: var(--color-text-primary);
    font-size: 15px;
    line-height: 1.35;
    text-align: left;
    overflow-wrap: anywhere;
    cursor: pointer;
  }

  .outline__item:hover {
    background: var(--color-surface-hover);
  }

  .outline__item--on {
    background: var(--color-surface-active);
    font-weight: 700;
  }

  @media (hover: none) {
    .outline__item {
      padding-top: 8px;
      padding-bottom: 8px;
    }
  }
</style>

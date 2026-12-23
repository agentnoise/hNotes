<script lang="ts">
  /**
   * NoteOutline — the headings of the open note, as links to them. The one
   * being read is marked. Under the note's name on the left page, or beside
   * the text when the note uses both pages.
   */
  import { getCurrentHeading, getHeadings, goToHeading } from '@stores/noteOutline.svelte';

  interface Props {
    note: string;
    /** Called when a heading was chosen, so a one-page window can turn to it. */
    onGo?: () => void;
  }
  let { note, onGo }: Props = $props();

  const headings = $derived(getHeadings(note));
</script>

<ul class="outline" aria-label="Headings">
  {#each headings as heading, i (heading.pos)}
    <li>
      <button
        type="button"
        class="outline__item"
        class:outline__item--on={i === getCurrentHeading()}
        style:padding-left="{12 + heading.depth * 14}px"
        aria-current={i === getCurrentHeading() ? 'location' : undefined}
        onclick={() => {
          goToHeading(i);
          onGo?.();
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

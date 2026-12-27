<script lang="ts">
  /**
   * PageFoot — the row at the foot of a note or table in the Notebook layout:
   * the writing tools on the left, the notes before and after on the right.
   * Always there and always as high, so nothing moves when you start writing.
   * WritingTools, which has the editor, opens the menus.
   */
  import { getIsConfigured as isAiConfigured } from '@stores/aiConfig.svelte';
  import { getTree } from '@stores/fileTree.svelte';
  import { getAskAction, getWritingTools } from '@stores/notebook.svelte';
  import { openTab } from '@stores/tabs.svelte';
  import { pagePlace } from '@utils/notebookPages';
  import { isOverviewNotePath } from '@utils/overviewNote';

  interface Props {
    /** The open note or table. */
    path: string;
    /** Whether it is a note, which has writing tools. */
    note: boolean;
  }
  let { path, note }: Props = $props();

  const tools = $derived(getWritingTools());
  const place = $derived(pagePlace(getTree(), path));
  const canAsk = $derived(note && isAiConfigured() && !isOverviewNotePath(path));

  function go(to: string | null): void {
    if (to) openTab(to, { preview: true });
  }
</script>

{#snippet menu(name: 'format' | 'insert', label: string)}
  <!-- The press is stopped so the text keeps its cursor, and a phone its
       keyboard. A click without a press came from the keyboard. -->
  <button
    type="button"
    class="foot__tool"
    class:foot__tool--open={tools?.open === name}
    disabled={!tools}
    aria-haspopup={name === 'insert' ? 'listbox' : 'menu'}
    aria-expanded={tools?.open === name}
    onmousedown={(e) => e.preventDefault()}
    onclick={(e) => tools?.toggle(name, e.currentTarget, e.detail === 0)}>{label}</button
  >
{/snippet}

{#snippet turn(label: string, short: string, to: string | null)}
  <button type="button" class="nb-link" aria-label={label} disabled={!to} onclick={() => go(to)}>
    <span class="foot__long">{label}</span><span class="foot__short">{short}</span>
  </button>
{/snippet}

<footer class="nb-foot">
  <div class="foot__row">
    {#if note}
      <div class="foot__tools" role="group" aria-label="Writing tools">
        {@render menu('format', 'Format')}
        {@render menu('insert', 'Insert')}
        {#if canAsk}
          <button
            type="button"
            class="foot__tool"
            aria-label="Ask in the margin"
            disabled={!getAskAction()}
            onmousedown={(e) => e.preventDefault()}
            onclick={() => getAskAction()?.()}
          >
            <span class="foot__long">Ask in the margin</span><span class="foot__short">Ask</span>
          </button>
        {/if}
      </div>
    {/if}
    {#if place && place.total > 0}
      <nav class="foot__turn" class:foot__turn--wide={!note} aria-label="Notes in this folder">
        {@render turn('Previous note', 'Previous', place.previous)}
        <span class="foot__count">{place.number ? `${place.number} of ${place.total}` : place.total === 1 ? '1 page' : `${place.total} pages`}</span>
        {@render turn('Next note', 'Next', place.next)}
      </nav>
    {/if}
  </div>
</footer>

<style>
  .nb-foot {
    flex: none;
    container-type: inline-size;
    margin: 0 28px;
    border-top: 1px solid var(--color-border-primary);
    color: var(--color-text-secondary);
    font-size: 15px;
  }

  .foot__row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    height: 47px;
  }

  .foot__tools,
  .foot__turn {
    flex: none;
    display: flex;
    align-items: center;
  }
  .foot__tools {
    gap: 4px;
    margin-left: -10px;
  }
  .foot__turn {
    gap: 14px;
    margin-left: auto;
  }
  .foot__turn--wide {
    flex: 1;
    justify-content: space-between;
  }

  .foot__tool {
    min-height: 34px;
    padding: 0 10px;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-secondary);
    font-size: inherit;
    font-weight: 700;
    white-space: nowrap;
    cursor: pointer;
  }
  .foot__tool:hover:enabled {
    background: var(--color-surface-hover);
    color: var(--color-text-primary);
  }
  .foot__tool--open,
  .foot__tool--open:hover:enabled {
    background: var(--color-text-primary);
    color: var(--color-surface-primary);
  }

  .foot__short {
    display: none;
  }
  @container (max-width: 510px) {
    .foot__long {
      display: none;
    }
    .foot__short {
      display: inline;
    }
  }
  @container (max-width: 400px) {
    .foot__turn:not(.foot__turn--wide) .foot__count {
      display: none;
    }
  }

  @media (max-width: 480px) {
    .nb-foot {
      margin: 0 18px;
    }
  }
  @media (pointer: coarse) {
    .foot__tool,
    .foot__turn :global(.nb-link.nb-link) {
      min-height: 44px;
    }
  }
</style>

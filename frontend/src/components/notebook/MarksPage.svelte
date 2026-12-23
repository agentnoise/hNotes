<script lang="ts">
  /**
   * MarksPage — the highlights and sticky notes of the open PDF on the left
   * page, in reading order. Choosing one shows it in the PDF.
   */
  import { getAnnotationsInOrder, getSelectedId, isLoadingAnnotations, requestPdfDeepLink } from '@stores/pdfViewer.svelte';
  import { closeBeside, isOnePage } from '@stores/notebook.svelte';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { resolveWikilinkClick } from '@stores/wikilinkCreate.svelte';
  import { renderMarkdown } from '@utils/markdown';

  interface Props {
    pdf: string;
  }
  let { pdf }: Props = $props();

  const marks = $derived(getAnnotationsInOrder());
  const root = $derived(getActiveWorkspace()?.root_path);

  function show(anno: string): void {
    if (isOnePage()) closeBeside();
    requestPdfDeepLink(pdf, { anno });
  }

  function onComment(e: MouseEvent): void {
    const link = (e.target as HTMLElement).closest<HTMLElement>('a.wikilink');
    if (!link) return;
    e.preventDefault();
    if (link.dataset.wikilink) resolveWikilinkClick(link.dataset.wikilink);
  }
</script>

<section class="marks" aria-label="Your marks">
  <header class="marks__head">
    <h2>Your marks</h2>
    <button type="button" class="marks__close" onclick={closeBeside}>Fold away</button>
  </header>
  {#if marks.length === 0}
    <p class="marks__none">
      {isLoadingAnnotations() ? 'Loading…' : 'Nothing marked yet. Highlight some text, or put a sticky note on a page.'}
    </p>
  {:else}
    <ul class="marks__list">
      {#each marks as mark (mark.id)}
        <li class:marks__on={mark.id === getSelectedId()}>
          <button type="button" class="marks__go" onclick={() => show(mark.id)}>
            <span class="marks__page">Page {mark.page}</span>
            {#if mark.type === 'highlight'}
              <span class="marks__quote"><mark style:--mark={mark.color}>{mark.selected_text?.trim() || 'Highlight'}</mark></span>
            {:else}
              <span class="marks__quote"><span class="marks__chip" style:background={mark.color}></span>Sticky note</span>
            {/if}
          </button>
          {#if mark.comment.trim()}
            <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
            <!-- eslint-disable-next-line svelte/no-at-html-tags -- renderMarkdown sanitizes -->
            <div class="marks__comment" onclick={onComment}>{@html renderMarkdown(mark.comment, root)}</div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .marks {
    box-sizing: border-box;
    height: 100%;
    overflow: auto;
    padding: 24px 28px 28px;
  }

  .marks__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    margin-bottom: 12px;
  }

  .marks__head h2 {
    margin: 0;
    font-family: var(--font-disp);
    font-size: 30px;
    font-weight: 800;
    line-height: 1.1;
    color: var(--color-text-heading);
  }

  .marks__close {
    flex: none;
    padding: 7px 13px;
    border: 1px solid var(--color-border-secondary);
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    font-size: 15px;
    font-weight: 700;
    cursor: pointer;
  }

  .marks__close:hover {
    background: var(--color-surface-hover);
  }

  .marks__none {
    color: var(--color-text-secondary);
  }

  .marks__list {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .marks__list li {
    margin: 0 -10px;
    padding: 10px;
    border-top: 1px solid var(--color-border-primary);
  }

  .marks__on {
    background: var(--color-surface-active);
  }

  .marks__go {
    display: block;
    width: 100%;
    padding: 0;
    border: none;
    background: none;
    color: inherit;
    text-align: left;
    cursor: pointer;
  }

  .marks__page {
    display: block;
    color: var(--color-text-secondary);
    font-size: 14px;
  }

  .marks__quote {
    display: block;
    font-family: var(--font-read);
    font-size: 17px;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }

  .marks__go:hover .marks__quote {
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  /* The marker's own color, as pale as it is on the page. */
  .marks__quote mark {
    background: color-mix(in srgb, var(--mark) var(--nb-mark, 50%), transparent);
    color: inherit;
    box-decoration-break: clone;
    -webkit-box-decoration-break: clone;
  }

  .marks__chip {
    display: inline-block;
    width: 12px;
    height: 12px;
    margin-right: 8px;
    border-radius: 3px;
  }

  .marks__comment {
    margin-top: 4px;
    overflow-wrap: anywhere;
  }

  .marks__comment :global(p) {
    margin: 0 0 4px;
  }

  .marks__comment :global(a.wikilink) {
    color: var(--color-interactive);
    cursor: pointer;
  }
</style>

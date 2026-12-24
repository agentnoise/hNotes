<script lang="ts">
  /**
   * MarginAsk — ask about a paragraph in the margin beside it (Notebook
   * layout). A dashed button follows the paragraph that is pointed at or
   * written in; the answer is kept in the note as a chat callout. Not part of
   * the note itself: `@utils/marginLayout` puts it in its place.
   */
  import { onMount, tick, untrack } from 'svelte';
  import type { Editor } from '@tiptap/core';
  import type { Transaction } from '@tiptap/pm/state';
  import { cancelStreaming, getError, getIsStreaming, getStreamingContent } from '@stores/aiChat.svelte';
  import { openLeaf, setAskAction } from '@stores/notebook.svelte';
  import { askAside } from '@stores/talk.svelte';
  import { showToast } from '@stores/toast.svelte';
  import { answerHtml } from '@utils/answerHtml';
  import { isMarginItem, isWide, type Margin } from '@utils/marginLayout';
  import { insertAnswer } from '@utils/marginNotes';

  interface Props {
    editor: Editor;
    /** The note's path. */
    note: string;
    margin: Margin;
  }
  let { editor, note, margin }: Props = $props();

  let el: HTMLElement | null = $state(null);
  let field: HTMLTextAreaElement | null = $state(null);
  /** The block the button is beside. */
  let beside = $state(0);
  /** Where the block asked about starts; follows it when the note changes. */
  let at = $state<number | null>(null);
  let passage = '';
  let question = $state('');
  let waiting = $state(false);
  let failed = $state('');

  const open = $derived(at !== null);

  $effect(() => {
    if (el) margin.ask({ el, beside, open });
  });

  function canAsk(block: Element | undefined): boolean {
    return !!block?.textContent?.trim() && !/^H[1-6]$/.test(block.tagName) && !isMarginItem(block) && !isWide(block);
  }

  function follow(index: number): void {
    if (at === null && index !== beside && canAsk(editor.view.dom.children[index])) beside = index;
  }

  onMount(() => {
    const mine = editor;
    const text = mine.view.dom;
    const first = [...text.children].findIndex(canAsk);
    if (first > 0) beside = first;

    const onMove = (e: PointerEvent): void => {
      if (e.pointerType !== 'mouse' || at !== null) return;
      const block = (e.target as Element).closest('.ProseMirror > *');
      if (block?.parentElement === text) follow([...text.children].indexOf(block));
    };
    const onSelection = (): void => {
      if (mine.isFocused) follow(mine.state.selection.$from.index(0));
    };
    const onTransaction = ({ transaction }: { transaction: Transaction }): void => {
      if (!transaction.docChanged) return;
      if (at !== null) {
        at = transaction.mapping.map(at);
        beside = mine.state.doc.resolve(at).index(0);
      } else if (beside >= mine.state.doc.childCount) beside = mine.state.doc.childCount - 1;
    };
    text.addEventListener('pointermove', onMove);
    mine.on('selectionUpdate', onSelection);
    mine.on('transaction', onTransaction);
    const action = (chosen?: string): void => void start(mine.state.selection.$to.index(0), chosen);
    setAskAction(action);
    const layout = margin;
    return () => {
      text.removeEventListener('pointermove', onMove);
      mine.off('selectionUpdate', onSelection);
      mine.off('transaction', onTransaction);
      setAskAction(null);
      layout.ask(null);
    };
  });

  async function start(index: number, chosen?: string): Promise<void> {
    if (waiting) return;
    const { doc } = editor.state;
    index = Math.min(index, doc.childCount - 1);
    let pos = 0;
    for (let i = 0; i < index; i++) pos += doc.child(i).nodeSize;
    passage = chosen ?? doc.child(index).textBetween(0, doc.child(index).content.size, '\n', ' ');
    beside = index;
    at = pos;
    failed = '';
    await tick();
    field?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: 'nearest' });
  }

  function leave(): void {
    if (waiting) cancelStreaming();
    at = null;
    question = '';
    failed = '';
  }

  async function submit(): Promise<void> {
    const asked = question.trim();
    if (!asked || waiting) return;
    if (getIsStreaming()) {
      failed = 'Another answer is still being written.';
      return;
    }
    const mine = editor;
    failed = '';
    waiting = true;
    const answer = await askAside(note, passage, asked);
    waiting = false;
    if (answer === null) {
      if (at !== null) failed = getError() ?? 'No answer came. Try again.';
      return;
    }
    // Stopped, or the note was closed, just as the answer came.
    if (mine.isDestroyed) {
      showToast('The note was closed before the answer came.', async () => openLeaf('chat'), 8000, 'Read it');
      return;
    }
    if (untrack(() => at) === null) return;
    insertAnswer(mine, beside, asked, answer);
    leave();
  }

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      leave();
      editor.view.focus();
    }
  }
</script>

<div class="margin-ask" class:margin-ask--open={open} bind:this={el} data-place="away">
  {#if !open}
    <button type="button" class="margin-ask__start" onclick={() => start(beside)}>Ask in the margin</button>
  {:else if waiting}
    <p class="margin-ask__label">You asked</p>
    <p class="margin-ask__question">{question}</p>
    <div class="margin-ask__answer" aria-live="polite">
      {#if getStreamingContent()}
        <!-- eslint-disable-next-line svelte/no-at-html-tags -- cleaned in answerHtml -->
        {@html answerHtml(getStreamingContent())}
      {:else}
        <p>Thinking…</p>
      {/if}
    </div>
    <div class="margin-ask__do"><button type="button" onclick={leave}>Stop</button></div>
  {:else}
    <form
      onsubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <label class="margin-ask__label" for="margin-ask">Ask about this paragraph</label>
      <textarea id="margin-ask" bind:this={field} bind:value={question} rows="1" onkeydown={onKeydown}></textarea>
      {#if failed}<p class="margin-ask__failed" role="alert">{failed}</p>{/if}
      <div class="margin-ask__do">
        <button type="submit" class="margin-ask__ask" disabled={!question.trim()}>Ask</button>
        <button type="button" onclick={leave}>Never mind</button>
      </div>
    </form>
  {/if}
</div>

<style>
  .margin-ask {
    position: absolute;
    z-index: 1;
    font-family: var(--font-ui);
    font-size: 16px;
    line-height: 1.35;
  }

  .margin-ask:global([data-place='away']) {
    visibility: hidden;
    top: 0;
  }

  .margin-ask__start {
    width: 100%;
    min-height: 36px;
    padding: 4px 8px;
    border: 1.5px dashed var(--nb-dash);
    border-radius: 6px;
    background: var(--color-surface-primary);
    color: var(--color-text-secondary);
    font: inherit;
    font-size: 15px;
    cursor: pointer;
  }
  .margin-ask__start:hover,
  .margin-ask__start:focus-visible {
    background: var(--color-surface-secondary);
    color: var(--color-text-primary);
  }

  .margin-ask p {
    margin: 0;
  }

  .margin-ask .margin-ask__label {
    display: block;
    font-size: 14.5px;
    color: var(--color-text-secondary);
  }

  .margin-ask textarea {
    box-sizing: border-box;
    display: block;
    width: 100%;
    min-height: 44px;
    max-height: 200px;
    margin: 4px 0 6px;
    padding: 9px;
    border: 1.5px solid var(--nb-chat);
    border-radius: 6px;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    font: inherit;
    font-size: 17px;
    resize: none;
    field-sizing: content;
  }

  .margin-ask__do {
    display: flex;
    gap: 16px;
  }
  .margin-ask__do button {
    min-height: 32px;
    padding: 0;
    border: none;
    background: none;
    color: var(--color-text-primary);
    font: inherit;
    font-size: 15px;
    text-decoration: underline;
    text-underline-offset: 3px;
    cursor: pointer;
  }
  .margin-ask__do .margin-ask__ask {
    font-weight: 700;
    color: var(--nb-chat);
  }
  .margin-ask__do button:disabled {
    color: var(--color-text-tertiary);
    text-decoration: none;
    cursor: default;
  }

  .margin-ask .margin-ask__question {
    margin-bottom: 6px;
    font-weight: 700;
    color: var(--color-text-heading);
    overflow-wrap: anywhere;
  }

  .margin-ask .margin-ask__failed {
    font-size: 15px;
    color: var(--color-text-danger-soft);
  }

  .margin-ask__answer {
    font-family: var(--font-read);
    font-size: 17px;
    font-style: italic;
    line-height: 1.4;
    color: var(--nb-chat);
  }
  .margin-ask__answer :global(p) {
    margin: 0 0 6px;
  }

  @media (pointer: coarse) {
    .margin-ask__start,
    .margin-ask__do button {
      min-height: 44px;
    }
  }
</style>

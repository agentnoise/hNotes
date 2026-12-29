<script lang="ts">
  /**
   * CaptureSlip — a slip of paper over the book for writing something down
   * (`capture.svelte.ts`). On one-page windows it takes the whole screen above
   * the keyboard. It appears at once: nothing slides.
   */
  import Modal from '@components/Modal.svelte';
  import FolderGlyph from '@components/notebook/FolderGlyph.svelte';
  import {
    closeSlip,
    getDestination,
    getSlipProblem,
    getSlipText,
    inboxFolder,
    isKeeping,
    isSlipOpen,
    keepSlip,
    setDestination,
    setSlipText,
    throwSlipAway,
  } from '@stores/capture.svelte';
  import { getTree } from '@stores/fileTree.svelte';
  import { isOnePage } from '@stores/notebook.svelte';
  import type { FileNode } from '@app-types/index';
  import Sun from 'lucide-svelte/icons/sun';

  interface Props {
    /** The folder on the left page, offered as a place. */
    here: string;
    /** Height a phone's keyboard covers. */
    keyboard: number;
  }
  let { here, keyboard }: Props = $props();

  const text = $derived(getSlipText());
  const to = $derived(getDestination());
  const chosen = $derived('today' in to ? null : to.folder);
  const inbox = $derived(inboxFolder());
  const nearby = $derived([...new Set([inbox, here])].filter(Boolean));
  const nameOf = (path: string): string => path.split('/').pop() ?? path;

  function foldersIn(nodes: FileNode[]): string[] {
    return nodes.filter((n) => n.is_dir).flatMap((n) => [n.path, ...foldersIn(n.children ?? [])]);
  }
  const others = $derived(isSlipOpen() ? foldersIn(getTree()).filter((f) => !nearby.includes(f)) : []);
  const other = $derived(chosen !== null && !nearby.includes(chosen) ? chosen : '');

  /** In the same moment as the tap, or a phone shows no keyboard. */
  function takeFocus(node: HTMLTextAreaElement): void {
    node.focus();
    node.setSelectionRange(node.value.length, node.value.length);
  }

  function onkeydown(e: KeyboardEvent): void {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) {
      e.preventDefault();
      void keepSlip();
    }
  }
</script>

{#snippet throwAway()}
  <button type="button" class="slip__link" onclick={throwSlipAway}>Throw away</button>
{/snippet}
{#snippet keep()}
  <button type="button" class="slip__keep" disabled={!text.trim() || isKeeping()} onclick={() => void keepSlip()}>Keep</button>
{/snippet}

<div class="holder" class:holder--one={isOnePage()} style:--covered="{keyboard}px">
  <Modal isOpen={isSlipOpen()} onClose={closeSlip} titleId="slip-title" descriptionId="slip-about" dialogClass="paper-slip" ownFocus>
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="slip__in" {onkeydown}>
      <div class="slip__head">
        {#if isOnePage()}
          <button type="button" class="slip__link" onclick={closeSlip}>Close</button>
          {@render throwAway()}
          <h2 id="slip-title" class="slip__hidden">Write it down</h2>
          <span class="slip__gap"></span>
          {@render keep()}
        {:else}
          <h2 id="slip-title">Write it down</h2>
        {/if}
        <span id="slip-about" class="slip__about" class:slip__hidden={isOnePage()}>
          {chosen === null ? "Goes at the end of today's note" : 'The first line becomes the name'}
        </span>
      </div>
      <textarea
        aria-label="Your note"
        value={text}
        oninput={(e) => setSlipText(e.currentTarget.value)}
        use:takeFocus
      ></textarea>
      {#if getSlipProblem()}<p class="slip__problem" role="alert">{getSlipProblem()}</p>{/if}
      <div class="slip__to" role="group" aria-label="Goes to">
        {#if !isOnePage()}<span class="slip__label">Goes to</span>{/if}
        {#each nearby as folder (folder)}
          <button type="button" class="slip__place" aria-pressed={chosen === folder} onclick={() => setDestination({ folder })}>
            <FolderGlyph {folder} size={17} />{nameOf(folder)}
          </button>
        {/each}
        <button type="button" class="slip__place" aria-pressed={chosen === null} onclick={() => setDestination({ today: true })}>
          <Sun size={17} strokeWidth={2} aria-hidden="true" />Today's note
        </button>
        {#if others.length}
          <select
            class="slip__place"
            class:slip__place--on={other !== ''}
            aria-label="Other folder"
            value={other}
            onchange={(e) => setDestination({ folder: e.currentTarget.value || inbox })}
          >
            <option value="">Other folder…</option>
            {#each others as folder (folder)}<option value={folder}>{folder.replaceAll('/', ' / ')}</option>{/each}
          </select>
        {/if}
      </div>
      {#if !isOnePage()}
        <div class="slip__foot">
          {@render keep()}
          <span class="slip__about">Ctrl + Enter</span>
          <span class="slip__gap"></span>
          <button type="button" class="slip__link" disabled={!text.trim() || isKeeping()} onclick={() => void keepSlip(true)}>Open as a note</button>
          {@render throwAway()}
        </div>
      {/if}
    </div>
  </Modal>
</div>

<style>
  .holder {
    display: contents;
  }
  .holder :global(.modal-overlay),
  .holder :global(.paper-slip) {
    animation: none;
  }
  .holder :global(.paper-slip) {
    --modal-padding: 20px 26px 18px;
    --modal-max-width: 672px;
    --modal-radius: 3px;
    box-sizing: border-box;
    border: none;
    font-family: var(--font-ui);
  }

  .slip__in {
    display: flex;
    flex-direction: column;
    min-height: 0;
  }

  .slip__head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 16px;
    margin-bottom: 8px;
  }
  h2 {
    margin: 0;
    font-size: 21px;
    font-weight: 800;
  }
  .slip__about,
  .slip__label {
    color: var(--color-text-secondary);
    font-size: 15.5px;
  }
  .slip__hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .slip__gap {
    flex: 1;
  }

  /* Ruled, and the lines move with the text. */
  textarea {
    box-sizing: border-box;
    width: 100%;
    height: min(238px, 38vh);
    padding: 0 2px;
    border: none;
    outline: none;
    resize: none;
    background: repeating-linear-gradient(transparent 0 33px, var(--color-border-primary) 33px 34px) local;
    color: var(--color-text-primary);
    font-family: var(--font-read);
    font-size: 20px;
    line-height: 34px;
  }

  .slip__problem {
    margin: 10px 0 0;
    color: var(--color-danger);
    font-size: 16px;
  }

  .slip__to {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin: 16px 0;
  }
  .slip__place {
    display: flex;
    align-items: center;
    gap: 7px;
    max-width: 200px;
    height: 38px;
    padding: 0 12px;
    border: 1px solid var(--color-border-secondary);
    border-radius: 6px;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    font: 500 16px var(--font-ui);
    white-space: nowrap;
    cursor: pointer;
  }
  .slip__place:hover {
    background: var(--color-surface-hover);
  }
  .slip__place[aria-pressed='true'],
  .slip__place--on {
    border-color: var(--color-text-primary);
    box-shadow: inset 0 0 0 1px var(--color-text-primary);
    background: var(--color-surface-active);
    font-weight: 700;
  }

  .slip__foot {
    display: flex;
    align-items: center;
    gap: 20px;
    padding-top: 15px;
    border-top: 1px solid var(--color-border-primary);
  }
  .slip__keep {
    height: 42px;
    padding: 0 20px;
    border: none;
    border-radius: 6px;
    background: var(--color-text-primary);
    color: var(--color-surface-primary);
    font: 700 17px var(--font-ui);
    cursor: pointer;
  }
  .slip__keep:disabled,
  .slip__link:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .slip__link {
    min-height: 32px;
    padding: 0;
    border: none;
    background: none;
    color: var(--color-text-primary);
    font: 500 16px var(--font-ui);
    text-decoration: underline;
    text-underline-offset: 3px;
    cursor: pointer;
  }

  /* One page: the whole screen, above the keyboard. */
  .holder--one :global(.modal-overlay) {
    bottom: var(--covered);
  }
  .holder--one :global(.paper-slip) {
    --modal-padding: max(8px, env(safe-area-inset-top)) 0 0;
    --modal-max-width: none;
    --modal-radius: 0;
    width: 100%;
    height: 100%;
  }
  .holder--one .slip__in {
    height: 100%;
  }
  .holder--one .slip__head {
    align-items: center;
    margin: 0;
    padding: 0 18px 8px;
  }
  .holder--one .slip__link {
    min-height: 44px;
  }
  .holder--one textarea {
    flex: 1;
    min-height: 0;
    padding: 0 20px;
  }
  .holder--one .slip__problem {
    margin: 0;
    padding: 8px 18px;
  }
  .holder--one .slip__to {
    flex-wrap: nowrap;
    margin: 0;
    padding: 9px 12px max(9px, env(safe-area-inset-bottom));
    border-top: 1px solid var(--color-border-primary);
    overflow-x: auto;
    scrollbar-width: none;
  }
  .holder--one .slip__place {
    flex: none;
    height: 44px;
  }
</style>

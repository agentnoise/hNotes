<script lang="ts">
  /**
   * OverflowMenu — the editor toolbar's ⋯ menu (editorial redesign §4).
   *
   * Holds actions demoted off the visible bar — strikethrough, underline,
   * code block, numbered list, divider, image. Everything here is also
   * reachable via the slash menu; this just gives mouse-driven users a
   * single entry point without crowding the bar.
   *
   * Tags moved to NoteMasthead (the masthead owns tag editing now).
   * Chat and Banner moved back onto the visible toolbar at the user's
   * request — they were too high-frequency to live behind a menu.
   */
  import type { Editor } from '@tiptap/core';

  import Strikethrough from 'lucide-svelte/icons/strikethrough';
  import Underline from 'lucide-svelte/icons/underline';
  import Code from 'lucide-svelte/icons/code';
  import Minus from 'lucide-svelte/icons/minus';
  import ListOrdered from 'lucide-svelte/icons/list-ordered';
  import ImageIcon from 'lucide-svelte/icons/image';
  import MoreHorizontal from 'lucide-svelte/icons/more-horizontal';
  import NotebookPen from 'lucide-svelte/icons/notebook-pen';

  import { openImagePicker } from '@stores/imagePicker.svelte';
  import { openLogToProject, setLogEditor } from '@stores/logToProject.svelte';
  import { getEditingPath } from '@stores/noteEditor.svelte';

  interface Props {
    editor: Editor;
  }

  let { editor }: Props = $props();

  let open = $state(false);
  let triggerEl: HTMLButtonElement | null = $state(null);
  let menuX = $state(0);
  let menuY = $state(0);

  const ICON = 14;
  const SW = 1.75;

  // The toolbar uses `overflow-x: auto`, which clips absolutely-positioned
  // children to the toolbar box and pushes them behind sibling chrome
  // regardless of z-index — so pin the dropdown with `position: fixed` and
  // recompute from the trigger's rect on open (mirrors ParagraphMenu).
  function recomputePosition(): void {
    if (!triggerEl) return;
    const rect = triggerEl.getBoundingClientRect();
    menuX = rect.left;
    menuY = rect.bottom + 4;
  }

  $effect(() => {
    if (!open) return;
    recomputePosition();
    const onReflow = (): void => recomputePosition();
    window.addEventListener('resize', onReflow);
    window.addEventListener('scroll', onReflow, true);
    return () => {
      window.removeEventListener('resize', onReflow);
      window.removeEventListener('scroll', onReflow, true);
    };
  });

  function handle(action: () => void): void {
    action();
    open = false;
  }

  function handleKeydown(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      open = false;
    }
  }
</script>

<div class="overflow-menu">
  <button
    bind:this={triggerEl}
    type="button"
    class="trigger"
    class:open
    aria-haspopup="menu"
    aria-expanded={open}
    title="More"
    aria-label="More actions"
    onclick={() => (open = !open)}
  >
    <MoreHorizontal size={16} strokeWidth={1.75} />
  </button>

  {#if open}
    <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
    <div class="click-overlay" onclick={() => (open = false)}></div>
    <div
      class="menu"
      role="menu"
      tabindex="-1"
      onkeydown={handleKeydown}
      style="left: {menuX}px; top: {menuY}px;"
    >
      <button
        type="button"
        class="item"
        class:active={editor.isActive('underline')}
        role="menuitem"
        onclick={() =>
          handle(() => editor.chain().focus().toggleUnderline().run())}
      >
        <Underline size={ICON} strokeWidth={SW} />
        <span>Underline</span>
      </button>
      <button
        type="button"
        class="item"
        class:active={editor.isActive('strike')}
        role="menuitem"
        onclick={() => handle(() => editor.chain().focus().toggleStrike().run())}
      >
        <Strikethrough size={ICON} strokeWidth={SW} />
        <span>Strikethrough</span>
      </button>
      <button
        type="button"
        class="item"
        class:active={editor.isActive('codeBlock')}
        role="menuitem"
        onclick={() =>
          handle(() => editor.chain().focus().toggleCodeBlock().run())}
      >
        <Code size={ICON} strokeWidth={SW} />
        <span>Code block</span>
      </button>
      <button
        type="button"
        class="item"
        class:active={editor.isActive('orderedList')}
        role="menuitem"
        onclick={() =>
          handle(() => editor.chain().focus().toggleOrderedList().run())}
      >
        <ListOrdered size={ICON} strokeWidth={SW} />
        <span>Numbered list</span>
      </button>
      <button
        type="button"
        class="item"
        role="menuitem"
        onclick={() =>
          handle(() => editor.chain().focus().setHorizontalRule().run())}
      >
        <Minus size={ICON} strokeWidth={SW} />
        <span>Divider</span>
      </button>

      <div class="separator"></div>

      <button
        type="button"
        class="item"
        role="menuitem"
        onclick={() => handle(openImagePicker)}
      >
        <ImageIcon size={ICON} strokeWidth={SW} />
        <span>Image</span>
      </button>

      <div class="separator"></div>

      <button
        type="button"
        class="item"
        role="menuitem"
        title="Copy the selection, or this paragraph, into a project's log"
        onclick={() =>
          handle(() => {
            const path = getEditingPath();
            if (path) setLogEditor(editor, path);
            openLogToProject();
          })}
      >
        <NotebookPen size={ICON} strokeWidth={SW} />
        <span>Log to project…</span>
      </button>
    </div>
  {/if}
</div>

<style>
  .overflow-menu {
    position: relative;
    display: inline-flex;
  }

  .trigger {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 34px;
    height: 32px;
    border: none;
    background: transparent;
    color: var(--color-text-primary);
    border-radius: 0;
    cursor: pointer;
    transition: background 0.12s ease, color 0.12s ease;
  }

  .trigger:hover,
  .trigger.open {
    background: var(--color-surface-hover);
    color: var(--color-interactive);
  }

  .trigger :global(svg) {
    width: 18px;
    height: 18px;
    stroke-width: 1.9;
  }

  .trigger:focus-visible {
    outline: 2px solid var(--color-border-focus);
    outline-offset: 1px;
  }

  .click-overlay {
    position: fixed;
    inset: 0;
    z-index: var(--z-index-dropdown);
  }

  .menu {
    position: fixed;
    min-width: 180px;
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-strong);
    border-radius: 0;
    box-shadow: var(--shadow-dropdown);
    padding: 4px;
    z-index: calc(var(--z-index-dropdown) + 1);
  }

  .item {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 6px 10px;
    border: none;
    background: transparent;
    color: var(--color-text-primary);
    border-radius: 0;
    cursor: pointer;
    text-align: left;
    font-family: var(--font-read);
    font-size: 14px;
    line-height: 1.2;
  }

  .item:hover {
    background: var(--color-surface-hover);
  }

  .item.active {
    color: var(--color-interactive);
  }

  .item :global(svg) {
    width: 14px;
    height: 14px;
    flex-shrink: 0;
    color: var(--color-text-tertiary);
  }

  .item.active :global(svg) {
    color: var(--color-interactive);
  }

  .separator {
    height: 1px;
    background: var(--color-border-primary);
    margin: 4px 2px;
  }
</style>

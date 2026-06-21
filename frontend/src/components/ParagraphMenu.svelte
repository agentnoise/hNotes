<script lang="ts">
  /**
   * ParagraphMenu — the block-style selector (editorial redesign §4).
   *
   * Replaces the always-visible H1/H2/H3 button cluster on the editor
   * toolbar with a single "Paragraph ▾" button that opens a small
   * dropdown listing the available block styles. Picking one applies
   * that block to the current selection.
   *
   * The button label reflects the current block ("Heading 1", "Quote",
   * "Paragraph", etc.) so the user always sees what they're inside.
   */
  import type { Editor } from '@tiptap/core';
  import ChevronDown from 'lucide-svelte/icons/chevron-down';
  import Check from 'lucide-svelte/icons/check';

  interface Props {
    editor: Editor;
  }

  let { editor }: Props = $props();

  let open = $state(false);
  let triggerEl: HTMLButtonElement | null = $state(null);
  let menuX = $state(0);
  let menuY = $state(0);

  // Position the menu in the viewport. The toolbar uses `overflow-x: auto`,
  // which clips absolutely-positioned children to the toolbar box and pushes
  // them behind sibling chrome regardless of z-index — so we pin the dropdown
  // with `position: fixed` and recompute from the trigger's rect on open.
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

  type BlockStyle =
    | { id: 'paragraph'; label: string; apply: () => void; matches: () => boolean }
    | { id: `heading${1 | 2 | 3}`; label: string; apply: () => void; matches: () => boolean }
    | { id: 'blockquote' | 'codeBlock' | 'bulletList' | 'orderedList'; label: string; apply: () => void; matches: () => boolean };

  const styles: BlockStyle[] = [
    {
      id: 'paragraph',
      label: 'Paragraph',
      apply: () => editor.chain().focus().setParagraph().run(),
      matches: () =>
        editor.isActive('paragraph') &&
        !editor.isActive('heading') &&
        !editor.isActive('blockquote') &&
        !editor.isActive('codeBlock') &&
        !editor.isActive('bulletList') &&
        !editor.isActive('orderedList'),
    },
    {
      id: 'heading1',
      label: 'Heading 1',
      apply: () => editor.chain().focus().toggleHeading({ level: 1 }).run(),
      matches: () => editor.isActive('heading', { level: 1 }),
    },
    {
      id: 'heading2',
      label: 'Heading 2',
      apply: () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
      matches: () => editor.isActive('heading', { level: 2 }),
    },
    {
      id: 'heading3',
      label: 'Heading 3',
      apply: () => editor.chain().focus().toggleHeading({ level: 3 }).run(),
      matches: () => editor.isActive('heading', { level: 3 }),
    },
    {
      id: 'blockquote',
      label: 'Quote',
      apply: () => editor.chain().focus().toggleBlockquote().run(),
      matches: () => editor.isActive('blockquote'),
    },
    {
      id: 'codeBlock',
      label: 'Code',
      apply: () => editor.chain().focus().toggleCodeBlock().run(),
      matches: () => editor.isActive('codeBlock'),
    },
    {
      id: 'bulletList',
      label: 'Bullet list',
      apply: () => editor.chain().focus().toggleBulletList().run(),
      matches: () => editor.isActive('bulletList'),
    },
    {
      id: 'orderedList',
      label: 'Numbered list',
      apply: () => editor.chain().focus().toggleOrderedList().run(),
      matches: () => editor.isActive('orderedList'),
    },
  ];

  const currentLabel = $derived(
    styles.find((s) => s.matches())?.label ?? 'Paragraph',
  );

  function handleSelect(style: BlockStyle): void {
    style.apply();
    open = false;
  }

  function handleKeydown(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      open = false;
    }
  }
</script>

<div class="paragraph-menu">
  <button
    bind:this={triggerEl}
    type="button"
    class="trigger"
    aria-haspopup="listbox"
    aria-expanded={open}
    title="Block style"
    onclick={() => (open = !open)}
  >
    <span class="trigger-label">{currentLabel}</span>
    <ChevronDown size={13} strokeWidth={2} />
  </button>

  {#if open}
    <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
    <div class="click-overlay" onclick={() => (open = false)}></div>
    <div
      class="menu"
      role="listbox"
      onkeydown={handleKeydown}
      style="left: {menuX}px; top: {menuY}px;"
    >
      {#each styles as style (style.id)}
        {@const isActive = style.matches()}
        <button
          type="button"
          class="item"
          class:active={isActive}
          role="option"
          aria-selected={isActive}
          onclick={() => handleSelect(style)}
        >
          <span class="item-check">
            {#if isActive}
              <Check size={13} strokeWidth={2.5} />
            {/if}
          </span>
          <span class="item-label">{style.label}</span>
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .paragraph-menu {
    position: relative;
    display: inline-flex;
  }

  .trigger {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 10px;
    border: none;
    background: transparent;
    color: var(--color-text-primary);
    border-radius: 0;
    cursor: pointer;
    font-family: var(--font-read);
    font-size: 14px;
    font-weight: 500;
    line-height: 1;
    white-space: nowrap;
    position: relative;
    transition: background 0.12s ease, color 0.12s ease;
  }

  .trigger:hover {
    background: var(--color-surface-hover);
    color: var(--color-interactive);
  }

  .trigger:focus-visible {
    outline: 2px solid var(--color-border-focus);
    outline-offset: 1px;
  }

  .trigger :global(svg) {
    width: 18px;
    height: 18px;
    stroke-width: 1.9;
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
    gap: 6px;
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
    font-weight: 600;
  }

  .item-check {
    width: 14px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--color-interactive);
  }

  .item-label {
    flex: 1;
  }
</style>

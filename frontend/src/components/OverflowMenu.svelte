<script lang="ts">
  /**
   * OverflowMenu — the editor toolbar's ⋯ menu (editorial redesign §4).
   *
   * Holds actions demoted off the visible bar — strikethrough, underline,
   * code block, horizontal rule, ordered list, image, tags, chat, banner.
   * Everything here is also reachable via the slash menu; this just gives
   * mouse-driven users a single entry point without crowding the bar.
   *
   * The menu is rendered alongside the toolbar; the trigger button stays
   * a ToolButton in the parent so spacing/grouping stays consistent.
   */
  import type { Editor } from '@tiptap/core';

  import Strikethrough from 'lucide-svelte/icons/strikethrough';
  import Underline from 'lucide-svelte/icons/underline';
  import Code from 'lucide-svelte/icons/code';
  import Minus from 'lucide-svelte/icons/minus';
  import ListOrdered from 'lucide-svelte/icons/list-ordered';
  import ImageIcon from 'lucide-svelte/icons/image';
  import Tag from 'lucide-svelte/icons/tag';
  import Sparkles from 'lucide-svelte/icons/sparkles';
  import PanelTop from 'lucide-svelte/icons/panel-top';
  import MoreHorizontal from 'lucide-svelte/icons/more-horizontal';

  import { openTagsEditor, getIsOpen as getTagsEditorOpen } from '@stores/tagsEditor.svelte';
  import { openImagePicker } from '@stores/imagePicker.svelte';
  import { getIsOpen as isChatOpen, toggleChatPanel } from '@stores/aiChatPanel.svelte';

  interface Props {
    editor: Editor;
    /** Whether the parent note has a banner set — controls whether
     *  "Add banner" appears in the menu. */
    banner?: string | null;
    /** Callback to open the banner picker. If undefined, the banner
     *  item is omitted entirely (e.g. for editors that don't support
     *  banners). */
    onSetBanner?: () => void;
  }

  let { editor, banner = null, onSetBanner }: Props = $props();

  let open = $state(false);
  const tagsEditorOpen = $derived(getTagsEditorOpen());
  const chatOpen = $derived(isChatOpen());

  const ICON = 14;
  const SW = 1.75;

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
    <div class="menu" role="menu" tabindex="-1" onkeydown={handleKeydown}>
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
      <button
        type="button"
        class="item"
        class:active={tagsEditorOpen}
        role="menuitem"
        onclick={() => handle(openTagsEditor)}
      >
        <Tag size={ICON} strokeWidth={SW} />
        <span>Tags</span>
      </button>
      {#if onSetBanner && !banner}
        <button
          type="button"
          class="item"
          role="menuitem"
          onclick={() => handle(onSetBanner)}
        >
          <PanelTop size={ICON} strokeWidth={SW} />
          <span>Banner</span>
        </button>
      {/if}

      <div class="separator"></div>

      <button
        type="button"
        class="item"
        class:active={chatOpen}
        role="menuitem"
        onclick={() => handle(toggleChatPanel)}
      >
        <Sparkles size={ICON} strokeWidth={SW} />
        <span>Chat</span>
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
    width: 30px;
    height: 32px;
    border: none;
    background: transparent;
    color: var(--color-text-secondary);
    border-radius: var(--border-radius-md);
    cursor: pointer;
    transition: background 0.12s ease, color 0.12s ease;
  }

  .trigger:hover,
  .trigger.open {
    background: var(--color-surface-hover);
    color: var(--color-text-primary);
  }

  .trigger:focus-visible {
    outline: 2px solid var(--color-border-focus);
    outline-offset: 1px;
  }

  .click-overlay {
    position: fixed;
    inset: 0;
    z-index: 1;
  }

  .menu {
    position: absolute;
    top: 100%;
    right: 0;
    margin-top: 4px;
    min-width: 180px;
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-menu);
    border-radius: var(--border-radius-md);
    box-shadow: var(--shadow-dropdown);
    padding: 4px;
    z-index: 2;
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
    border-radius: var(--border-radius-sm);
    cursor: pointer;
    text-align: left;
    font-family: var(--font-ui);
    font-size: 13px;
    line-height: 1.2;
  }

  .item:hover {
    background: var(--color-surface-hover);
  }

  .item.active {
    color: var(--color-primary);
  }

  .item :global(svg) {
    flex-shrink: 0;
    color: var(--color-text-tertiary);
  }

  .item.active :global(svg) {
    color: var(--color-primary);
  }

  .separator {
    height: 1px;
    background: var(--color-border-primary);
    margin: 4px 2px;
  }
</style>

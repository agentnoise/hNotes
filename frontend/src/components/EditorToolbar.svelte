<script lang="ts">
  /**
   * EditorToolbar — restrained editorial-redesign toolbar (§4).
   *
   * Layout: [ Paragraph ▾ ] │ B  I  Link  Highlight │ Bullet  Checklist │
   *         <spacer> │ Focus(accent) ⋯
   *
   * Anything not on this short strip lives in either the slash menu
   * (typed `/` in the editor) or the ⋯ OverflowMenu — keep the bar quiet.
   */
  import type { Editor } from '@tiptap/core';
  import { isFocusMode, toggleFocusMode } from '@stores/focusMode.svelte';
  import { getIsOpen as isChatOpen, toggleChatPanel } from '@stores/aiChatPanel.svelte';
  import EditorLinkDialog from './EditorLinkDialog.svelte';
  import ToolButton from './ToolButton.svelte';
  import ToolbarDivider from './ToolbarDivider.svelte';
  import ParagraphMenu from './ParagraphMenu.svelte';
  import OverflowMenu from './OverflowMenu.svelte';

  import Bold from 'lucide-svelte/icons/bold';
  import Italic from 'lucide-svelte/icons/italic';
  import Link from 'lucide-svelte/icons/link';
  import Highlighter from 'lucide-svelte/icons/highlighter';
  import List from 'lucide-svelte/icons/list';
  import SquareCheckBig from 'lucide-svelte/icons/square-check-big';
  import Focus from 'lucide-svelte/icons/focus';
  import Sparkles from 'lucide-svelte/icons/sparkles';
  import PanelTop from 'lucide-svelte/icons/panel-top';

  interface Props {
    editor: Editor;
    /** Current banner path (null if no banner set). */
    banner?: string | null;
    /** Callback to open the banner picker modal. */
    onSetBanner?: () => void;
  }

  let { editor, banner = null, onSetBanner }: Props = $props();

  let showLinkDialog = $state(false);
  let linkInitialUrl = $state('https://');

  function openLinkDialog(): void {
    const previousUrl = editor.getAttributes('link').href as string | undefined;
    linkInitialUrl = previousUrl ?? 'https://';
    showLinkDialog = true;
  }

  function applyLink(url: string): void {
    editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run();
    showLinkDialog = false;
  }

  function unsetLink(): void {
    editor.chain().focus().extendMarkRange('link').unsetLink().run();
    showLinkDialog = false;
  }

  function cancelLinkDialog(): void {
    showLinkDialog = false;
    editor.chain().focus().run();
  }

  // Toolbar icon defaults — 16px / stroke 1.75 (editorial).
  const ICON = 16;
  const SW = 1.75;

  const focused = $derived(isFocusMode());
  const chatOpen = $derived(isChatOpen());
</script>

{#if !focused}
  <div class="editor-toolbar" role="toolbar" aria-label="Formatting">
    <!-- Block style -->
    <ParagraphMenu {editor} />

    <ToolbarDivider />

    <!-- Inline marks: B I Link Highlight -->
    <div class="group" role="group" aria-label="Text formatting">
      <ToolButton
        variant="icon-only"
        active={editor.isActive('bold')}
        ariaPressed={editor.isActive('bold')}
        title="Bold (Ctrl+B)"
        ariaLabel="Bold"
        onclick={() => editor.chain().focus().toggleBold().run()}
      >
        <Bold size={ICON} strokeWidth={SW} />
      </ToolButton>
      <ToolButton
        variant="icon-only"
        active={editor.isActive('italic')}
        ariaPressed={editor.isActive('italic')}
        title="Italic (Ctrl+I)"
        ariaLabel="Italic"
        onclick={() => editor.chain().focus().toggleItalic().run()}
      >
        <Italic size={ICON} strokeWidth={SW} />
      </ToolButton>
      <ToolButton
        variant="icon-only"
        active={editor.isActive('link')}
        ariaPressed={editor.isActive('link')}
        title="Link (Ctrl+K)"
        ariaLabel="Insert or edit link"
        onclick={openLinkDialog}
      >
        <Link size={ICON} strokeWidth={SW} />
      </ToolButton>
      <ToolButton
        variant="icon-only"
        active={editor.isActive('highlight')}
        ariaPressed={editor.isActive('highlight')}
        title="Highlight"
        ariaLabel="Highlight"
        onclick={() => editor.chain().focus().toggleHighlight().run()}
      >
        <Highlighter size={ICON} strokeWidth={SW} />
      </ToolButton>
    </div>

    <ToolbarDivider />

    <!-- Lists: bullet + checklist -->
    <div class="group" role="group" aria-label="Lists">
      <ToolButton
        variant="icon-only"
        active={editor.isActive('bulletList')}
        ariaPressed={editor.isActive('bulletList')}
        title="Bullet list"
        ariaLabel="Bullet list"
        onclick={() => editor.chain().focus().toggleBulletList().run()}
      >
        <List size={ICON} strokeWidth={SW} />
      </ToolButton>
      <ToolButton
        variant="icon-only"
        active={editor.isActive('taskList')}
        ariaPressed={editor.isActive('taskList')}
        title="Checklist"
        ariaLabel="Checklist"
        onclick={() => editor.chain().focus().toggleTaskList().run()}
      >
        <SquareCheckBig size={ICON} strokeWidth={SW} />
      </ToolButton>
    </div>

    <span class="spacer"></span>

    <!-- Right-aligned utility cluster: Focus + Chat (both accent),
         optional Banner, then the ⋯ overflow. -->
    <ToolButton
      accent
      title="Focus mode — hide chrome (Esc to exit)"
      ariaLabel="Enter focus mode"
      onclick={toggleFocusMode}
    >
      <Focus size={ICON} strokeWidth={SW} /> Focus
    </ToolButton>
    <ToolButton
      accent
      active={chatOpen}
      ariaPressed={chatOpen}
      title="Toggle AI chat panel"
      ariaLabel="Toggle AI chat panel"
      onclick={toggleChatPanel}
    >
      <Sparkles size={ICON} strokeWidth={SW} /> Chat
    </ToolButton>
    {#if onSetBanner && !banner}
      <ToolButton
        title="Add banner image"
        ariaLabel="Add banner image"
        onclick={onSetBanner}
      >
        <PanelTop size={ICON} strokeWidth={SW} /> Banner
      </ToolButton>
    {/if}

    <!-- Overflow: demoted actions -->
    <OverflowMenu {editor} />
  </div>
{/if}

<EditorLinkDialog
  open={showLinkDialog}
  initialUrl={linkInitialUrl}
  onApply={applyLink}
  onUnsetLink={unsetLink}
  onCancel={cancelLinkDialog}
/>

<style>
  .editor-toolbar {
    display: flex;
    align-items: center;
    gap: 4px;
    height: 48px;
    padding: 0 12px;
    background: var(--color-surface-primary);
    border-bottom: 1px solid var(--color-border-primary);
    flex-shrink: 0;
    overflow-x: auto;
  }

  .group {
    display: flex;
    align-items: center;
    gap: 1px;
  }

  .spacer {
    flex: 1;
  }
</style>

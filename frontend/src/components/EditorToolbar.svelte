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
  import AlertTriangle from 'lucide-svelte/icons/alert-triangle';
  import type { SaveStatus } from '@stores/noteEditor.svelte';

  interface Props {
    editor: Editor;
    /** Current banner path (null if no banner set). */
    banner?: string | null;
    /** Callback to open the banner picker modal. */
    onSetBanner?: () => void;
    /** Save lifecycle state, shown as a quiet status after the Focus button. */
    saveStatus?: SaveStatus;
    /** Hover-title text for the conflict pill. */
    saveError?: string | null;
    /** "Modified 5m ago" fallback string when there is no live save state. */
    modifiedText?: string;
    /** Conflict resolution — force-save local content over server's. */
    onOverwrite?: () => void;
    /** Conflict resolution — discard local edits, reload from server. */
    onReload?: () => void;
  }

  let {
    editor,
    banner = null,
    onSetBanner,
    saveStatus = 'idle',
    saveError = null,
    modifiedText = '',
    onOverwrite,
    onReload,
  }: Props = $props();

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

    <!-- Save status — plain text alongside Focus/Chat. Mirrors the
         WhiteboardToolbar/DiagramEditor pattern. The 'conflict' state
         keeps its pill + recovery buttons because it's actionable. -->
    {#if saveStatus === 'conflict'}
      <span class="status-pill status-pill--conflict" role="alert" aria-live="assertive" title={saveError ?? ''}>
        <AlertTriangle size={12} strokeWidth={1.75} /> Conflict
      </span>
      {#if onOverwrite}
        <button type="button" class="status-btn status-btn--overwrite" onclick={onOverwrite} title="Force overwrite (ignore server changes)">
          Overwrite
        </button>
      {/if}
      {#if onReload}
        <button type="button" class="status-btn status-btn--reload" onclick={onReload} title="Reload from server (discard local changes)">
          Reload
        </button>
      {/if}
    {:else if saveStatus === 'saving'}
      <span class="status" aria-live="polite">Saving…</span>
    {:else if saveStatus === 'unsaved'}
      <span class="status status--unsaved" aria-live="polite">● Unsaved</span>
    {:else if saveStatus === 'saved'}
      <span class="status status--saved" aria-live="polite">Saved</span>
    {:else if modifiedText}
      <span class="status status--muted">Modified {modifiedText}</span>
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

  /* Save status — plain text in the toolbar (matches Whiteboard/Diagram). */
  .status {
    font-size: 12px;
    color: var(--color-text-secondary);
    white-space: nowrap;
    padding: 0 4px;
  }
  .status--saved {
    color: var(--color-success-text);
  }
  .status--unsaved {
    color: var(--color-warning);
  }
  .status--muted {
    color: var(--color-text-tertiary);
  }

  /* Conflict carries actionable buttons, so keep a pill + button affordance. */
  .status-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    white-space: nowrap;
    padding: 2px 8px;
    border-radius: var(--border-radius-sm);
  }
  .status-pill--conflict {
    color: var(--color-danger);
    background: var(--color-danger-light);
  }
  .status-btn {
    padding: 3px 8px;
    border: 1px solid var(--color-border-secondary);
    border-radius: var(--border-radius-sm);
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    font-size: 11px;
    cursor: pointer;
    transition: background 0.12s ease, border-color 0.12s ease;
  }
  .status-btn:hover {
    background: var(--color-surface-tertiary);
    border-color: var(--color-border-disabled);
  }
  .status-btn--overwrite {
    color: var(--color-danger);
    border-color: var(--color-border-danger);
  }
  .status-btn--overwrite:hover {
    background: var(--color-danger-light);
  }
  .status-btn--reload {
    color: var(--color-interactive-hover);
    border-color: var(--color-border-interactive);
  }
  .status-btn--reload:hover {
    background: var(--color-interactive-subtle);
  }
</style>

<script lang="ts">
  import type { Editor } from '@tiptap/core';
  import { openTagsEditor, getIsOpen as getTagsEditorOpen } from '@stores/tagsEditor.svelte';
  import { openAttributesModal, getIsOpen as getAttributesModalOpen } from '@stores/attributesModal.svelte';
  import { openImagePicker } from '@stores/imagePicker.svelte';
  import { getIsOpen as isChatOpen, toggleChatPanel } from '@stores/aiChatPanel.svelte';
  import EditorLinkDialog from './EditorLinkDialog.svelte';

  interface Props {
    editor: Editor;
    /** Current banner path (null if no banner set) */
    banner?: string | null;
    /** Callback to open the banner picker modal */
    onSetBanner?: () => void;
  }

  let { editor, banner = null, onSetBanner }: Props = $props();

  /** Whether the link dialog is visible. The popover (input + Apply/
   *  Cancel + keyboard + safety check) lives in EditorLinkDialog —
   *  we just track open/closed and pre-fill the initial URL from the
   *  cursor's current link mark. */
  let showLinkDialog = $state(false);
  let linkInitialUrl = $state('https://');

  /** Whether the tags editor is open */
  let tagsEditorOpen = $derived(getTagsEditorOpen());

  /** Whether the attributes modal is open */
  let attributesModalOpen = $derived(getAttributesModalOpen());

  /** Open the link dialog, pre-filling with current link if any */
  function openLinkDialog(): void {
    const previousUrl = editor.getAttributes('link').href as string | undefined;
    linkInitialUrl = previousUrl ?? 'https://';
    showLinkDialog = true;
  }

  /** Apply a non-empty URL — sets or updates the link mark. The dialog
   *  has already run the scheme check. */
  function applyLink(url: string): void {
    editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run();
    showLinkDialog = false;
  }

  /** Empty URL — unset the link mark. */
  function unsetLink(): void {
    editor.chain().focus().extendMarkRange('link').unsetLink().run();
    showLinkDialog = false;
  }

  /** Cancel the link dialog — restore focus to editor. */
  function cancelLinkDialog(): void {
    showLinkDialog = false;
    editor.chain().focus().run();
  }
</script>

<div class="editor-toolbar" role="toolbar" aria-label="Formatting">
  <!-- Heading group -->
  <div role="group" aria-label="Headings">
    <button
      class="toolbar-btn"
      onclick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
      class:active={editor.isActive('heading', { level: 1 })}
      aria-pressed={editor.isActive('heading', { level: 1 })}
      title="Heading 1 (Ctrl+Alt+1)"
      aria-label="Heading 1"
    >
      H1
    </button>
    <button
      class="toolbar-btn"
      onclick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
      class:active={editor.isActive('heading', { level: 2 })}
      aria-pressed={editor.isActive('heading', { level: 2 })}
      title="Heading 2 (Ctrl+Alt+2)"
      aria-label="Heading 2"
    >
      H2
    </button>
    <button
      class="toolbar-btn"
      onclick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
      class:active={editor.isActive('heading', { level: 3 })}
      aria-pressed={editor.isActive('heading', { level: 3 })}
      title="Heading 3 (Ctrl+Alt+3)"
      aria-label="Heading 3"
    >
      H3
    </button>
  </div>

  <span class="toolbar-divider" role="separator" aria-hidden="true"></span>

  <!-- Text formatting group -->
  <div role="group" aria-label="Text formatting">
    <button
      class="toolbar-btn"
      onclick={() => editor.chain().focus().toggleBold().run()}
      class:active={editor.isActive('bold')}
      aria-pressed={editor.isActive('bold')}
      disabled={!editor.can().chain().focus().toggleBold().run()}
      title="Bold (Ctrl+B)"
      aria-label="Bold"
    >
      <strong>B</strong>
    </button>
    <button
      class="toolbar-btn"
      onclick={() => editor.chain().focus().toggleItalic().run()}
      class:active={editor.isActive('italic')}
      aria-pressed={editor.isActive('italic')}
      disabled={!editor.can().chain().focus().toggleItalic().run()}
      title="Italic (Ctrl+I)"
      aria-label="Italic"
    >
      <em>I</em>
    </button>
    <button
      class="toolbar-btn"
      onclick={() => editor.chain().focus().toggleStrike().run()}
      class:active={editor.isActive('strike')}
      aria-pressed={editor.isActive('strike')}
      disabled={!editor.can().chain().focus().toggleStrike().run()}
      title="Strikethrough"
      aria-label="Strikethrough"
    >
      <s>S</s>
    </button>
    <button
      class="toolbar-btn"
      onclick={() => editor.chain().focus().toggleUnderline().run()}
      class:active={editor.isActive('underline')}
      aria-pressed={editor.isActive('underline')}
      disabled={!editor.can().chain().focus().toggleUnderline().run()}
      title="Underline (Ctrl+U)"
      aria-label="Underline"
    >
      <u>U</u>
    </button>
  </div>

  <span class="toolbar-divider" role="separator" aria-hidden="true"></span>

  <!-- Lists group -->
  <div role="group" aria-label="Lists">
    <button
      class="toolbar-btn"
      onclick={() => editor.chain().focus().toggleBulletList().run()}
      class:active={editor.isActive('bulletList')}
      aria-pressed={editor.isActive('bulletList')}
      title="Bullet List"
      aria-label="Bullet List"
    >
      &bull; List
    </button>
    <button
      class="toolbar-btn"
      onclick={() => editor.chain().focus().toggleOrderedList().run()}
      class:active={editor.isActive('orderedList')}
      aria-pressed={editor.isActive('orderedList')}
      title="Ordered List"
      aria-label="Ordered List"
    >
      1. List
    </button>
  </div>

  <span class="toolbar-divider" role="separator" aria-hidden="true"></span>

  <!-- Blocks group -->
  <div role="group" aria-label="Blocks">
    <button
      class="toolbar-btn"
      onclick={() => editor.chain().focus().toggleCodeBlock().run()}
      class:active={editor.isActive('codeBlock')}
      aria-pressed={editor.isActive('codeBlock')}
      title="Code Block"
      aria-label="Code Block"
    >
      &lt;/&gt;
    </button>
    <button
      class="toolbar-btn"
      onclick={() => editor.chain().focus().toggleBlockquote().run()}
      class:active={editor.isActive('blockquote')}
      aria-pressed={editor.isActive('blockquote')}
      title="Blockquote"
      aria-label="Blockquote"
    >
      &ldquo;
    </button>
    <button
      class="toolbar-btn"
      onclick={() => editor.chain().focus().setHorizontalRule().run()}
      title="Horizontal Rule"
      aria-label="Horizontal Rule"
    >
      &mdash;
    </button>
  </div>

  <span class="toolbar-divider" role="separator" aria-hidden="true"></span>

  <!-- Link group -->
  <div role="group" aria-label="Link">
    <button
      class="toolbar-btn toolbar-btn--link"
      onclick={openLinkDialog}
      class:active={editor.isActive('link')}
      aria-pressed={editor.isActive('link')}
      title="Link (Ctrl+K)"
      aria-label="Insert or edit link"
    >
      Link
    </button>
  </div>

  <span class="toolbar-divider" role="separator" aria-hidden="true"></span>

  <!-- Tags group -->
  <div role="group" aria-label="Tags">
    <button
      class="toolbar-btn toolbar-btn--tags"
      onclick={openTagsEditor}
      class:active={tagsEditorOpen}
      aria-pressed={tagsEditorOpen}
      title="Edit tags"
      aria-label="Edit note tags"
    >
      🏷️ Tags
    </button>
  </div>

  <span class="toolbar-divider" role="separator" aria-hidden="true"></span>

  <!-- Attributes group -->
  <div role="group" aria-label="Attributes">
    <button
      class="toolbar-btn"
      onclick={openAttributesModal}
      class:active={attributesModalOpen}
      aria-pressed={attributesModalOpen}
      title="Edit frontmatter attributes"
      aria-label="Edit note attributes"
    >
      📋 Attributes
    </button>
  </div>

  <!-- Image group -->
  <div role="group" aria-label="Image">
    <button
      class="toolbar-btn"
      onclick={openImagePicker}
      title="Insert image"
      aria-label="Insert image"
    >
      🖼️ Image
    </button>
  </div>

  <span class="toolbar-divider" role="separator" aria-hidden="true"></span>

  <!-- AI Chat group -->
  <div role="group" aria-label="AI Chat">
    <button
      class="toolbar-btn"
      class:active={isChatOpen()}
      onclick={toggleChatPanel}
      aria-pressed={isChatOpen()}
      title="Toggle AI chat panel"
      aria-label="Toggle AI chat panel"
    >
      🤖 Chat
    </button>
  </div>

  {#if onSetBanner && !banner}
    <span class="toolbar-divider" role="separator" aria-hidden="true"></span>

    <!-- Banner group -->
    <div role="group" aria-label="Banner">
      <button
        class="toolbar-btn"
        onclick={onSetBanner}
        title="Add banner image"
        aria-label="Add banner image"
      >
        🖼️ Add banner
      </button>
    </div>
  {/if}
</div>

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
    gap: 0.25rem;
    padding: 0.4rem 0.75rem;
    border-bottom: 1px solid var(--color-border-primary, #e5e7eb);
    background: var(--color-surface-secondary, #f9fafb);
    flex-shrink: 0;
    flex-wrap: nowrap;
    overflow-x: auto;
  }

  .editor-toolbar [role='group'] {
    display: flex;
    align-items: center;
    gap: 0.15rem;
  }

  .toolbar-btn {
    padding: 0.25rem 0.5rem;
    border: 1px solid transparent;
    border-radius: var(--border-radius-sm);
    background: transparent;
    color: var(--color-text-primary, #374151);
    font-size: 0.8rem;
    cursor: pointer;
    transition: all 0.1s ease;
    line-height: 1;
    white-space: nowrap;
  }

  .toolbar-btn:hover {
    background: var(--color-interactive-muted, #e5e7eb);
  }

  .toolbar-btn.active {
    background: var(--color-interactive-light, #dbeafe);
    color: var(--color-interactive-active, #1d4ed8);
    border-color: var(--color-border-interactive, #93c5fd);
  }

  .toolbar-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .toolbar-btn:focus-visible {
    outline: 2px solid var(--color-border-focus, #3b82f6);
    outline-offset: 1px;
  }

  .toolbar-divider {
    width: 1px;
    height: 1.25rem;
    background: var(--color-border-secondary, #d1d5db);
    margin: 0 0.25rem;
    flex-shrink: 0;
  }

  /* Link-dialog styles moved into EditorLinkDialog.svelte. */
</style>

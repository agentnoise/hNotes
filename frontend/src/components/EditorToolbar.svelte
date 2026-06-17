<script lang="ts">
  import type { Editor } from '@tiptap/core';
  import { openTagsEditor, getIsOpen as getTagsEditorOpen } from '@stores/tagsEditor.svelte';
  import { openImagePicker } from '@stores/imagePicker.svelte';
  import { getIsOpen as isChatOpen, toggleChatPanel } from '@stores/aiChatPanel.svelte';
  import EditorLinkDialog from './EditorLinkDialog.svelte';
  import ToolButton from './ToolButton.svelte';
  import ToolbarDivider from './ToolbarDivider.svelte';

  import Bold from 'lucide-svelte/icons/bold';
  import Italic from 'lucide-svelte/icons/italic';
  import Strikethrough from 'lucide-svelte/icons/strikethrough';
  import Underline from 'lucide-svelte/icons/underline';
  import List from 'lucide-svelte/icons/list';
  import ListOrdered from 'lucide-svelte/icons/list-ordered';
  import Code from 'lucide-svelte/icons/code';
  import Quote from 'lucide-svelte/icons/quote';
  import Minus from 'lucide-svelte/icons/minus';
  import Link from 'lucide-svelte/icons/link';
  import Image from 'lucide-svelte/icons/image';
  import Tag from 'lucide-svelte/icons/tag';
  import Sparkles from 'lucide-svelte/icons/sparkles';
  import PanelTop from 'lucide-svelte/icons/panel-top';

  interface Props {
    editor: Editor;
    /** Current banner path (null if no banner set) */
    banner?: string | null;
    /** Callback to open the banner picker modal */
    onSetBanner?: () => void;
  }

  let { editor, banner = null, onSetBanner }: Props = $props();

  let showLinkDialog = $state(false);
  let linkInitialUrl = $state('https://');
  let tagsEditorOpen = $derived(getTagsEditorOpen());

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

  // Iconsize standard for toolbar: 16px / stroke 1.75 per §11 spec.
  const ICON = 16;
  const SW = 1.75;
</script>

<div class="editor-toolbar" role="toolbar" aria-label="Formatting">
  <!-- Headings (text, weight 600) -->
  <div class="group" role="group" aria-label="Headings">
    <ToolButton
      variant="text"
      heading
      active={editor.isActive('heading', { level: 1 })}
      ariaPressed={editor.isActive('heading', { level: 1 })}
      title="Heading 1 (Ctrl+Alt+1)"
      ariaLabel="Heading 1"
      onclick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
    >
      H1
    </ToolButton>
    <ToolButton
      variant="text"
      heading
      active={editor.isActive('heading', { level: 2 })}
      ariaPressed={editor.isActive('heading', { level: 2 })}
      title="Heading 2 (Ctrl+Alt+2)"
      ariaLabel="Heading 2"
      onclick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
    >
      H2
    </ToolButton>
    <ToolButton
      variant="text"
      heading
      active={editor.isActive('heading', { level: 3 })}
      ariaPressed={editor.isActive('heading', { level: 3 })}
      title="Heading 3 (Ctrl+Alt+3)"
      ariaLabel="Heading 3"
      onclick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
    >
      H3
    </ToolButton>
  </div>

  <ToolbarDivider />

  <!-- B / I / S / U -->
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
      active={editor.isActive('strike')}
      ariaPressed={editor.isActive('strike')}
      title="Strikethrough"
      ariaLabel="Strikethrough"
      onclick={() => editor.chain().focus().toggleStrike().run()}
    >
      <Strikethrough size={ICON} strokeWidth={SW} />
    </ToolButton>
    <ToolButton
      variant="icon-only"
      active={editor.isActive('underline')}
      ariaPressed={editor.isActive('underline')}
      title="Underline (Ctrl+U)"
      ariaLabel="Underline"
      onclick={() => editor.chain().focus().toggleUnderline().run()}
    >
      <Underline size={ICON} strokeWidth={SW} />
    </ToolButton>
  </div>

  <ToolbarDivider />

  <!-- Lists / blocks / hr -->
  <div class="group" role="group" aria-label="Lists and blocks">
    <ToolButton
      variant="icon-only"
      active={editor.isActive('bulletList')}
      ariaPressed={editor.isActive('bulletList')}
      title="Bullet List"
      ariaLabel="Bullet List"
      onclick={() => editor.chain().focus().toggleBulletList().run()}
    >
      <List size={ICON} strokeWidth={SW} />
    </ToolButton>
    <ToolButton
      variant="icon-only"
      active={editor.isActive('orderedList')}
      ariaPressed={editor.isActive('orderedList')}
      title="Ordered List"
      ariaLabel="Ordered List"
      onclick={() => editor.chain().focus().toggleOrderedList().run()}
    >
      <ListOrdered size={ICON} strokeWidth={SW} />
    </ToolButton>
    <ToolButton
      variant="icon-only"
      active={editor.isActive('codeBlock')}
      ariaPressed={editor.isActive('codeBlock')}
      title="Code Block"
      ariaLabel="Code Block"
      onclick={() => editor.chain().focus().toggleCodeBlock().run()}
    >
      <Code size={ICON} strokeWidth={SW} />
    </ToolButton>
    <ToolButton
      variant="icon-only"
      active={editor.isActive('blockquote')}
      ariaPressed={editor.isActive('blockquote')}
      title="Blockquote"
      ariaLabel="Blockquote"
      onclick={() => editor.chain().focus().toggleBlockquote().run()}
    >
      <Quote size={ICON} strokeWidth={SW} />
    </ToolButton>
    <ToolButton
      variant="icon-only"
      title="Horizontal Rule"
      ariaLabel="Horizontal Rule"
      onclick={() => editor.chain().focus().setHorizontalRule().run()}
    >
      <Minus size={ICON} strokeWidth={SW} />
    </ToolButton>
  </div>

  <ToolbarDivider />

  <!-- Link / Image / Tags -->
  <div class="group" role="group" aria-label="Insertions">
    <ToolButton
      active={editor.isActive('link')}
      ariaPressed={editor.isActive('link')}
      title="Link (Ctrl+K)"
      ariaLabel="Insert or edit link"
      onclick={openLinkDialog}
    >
      <Link size={ICON} strokeWidth={SW} /> Link
    </ToolButton>
    <ToolButton
      title="Insert image"
      ariaLabel="Insert image"
      onclick={openImagePicker}
    >
      <Image size={ICON} strokeWidth={SW} /> Image
    </ToolButton>
    <ToolButton
      active={tagsEditorOpen}
      ariaPressed={tagsEditorOpen}
      title="Edit tags"
      ariaLabel="Edit note tags"
      onclick={openTagsEditor}
    >
      <Tag size={ICON} strokeWidth={SW} /> Tags
    </ToolButton>
  </div>

  <span class="spacer"></span>

  <!-- Right-aligned: Chat (accent) + Banner -->
  <ToolButton
    accent
    active={isChatOpen()}
    ariaPressed={isChatOpen()}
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

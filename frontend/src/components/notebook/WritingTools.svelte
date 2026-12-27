<script lang="ts">
  /**
   * WritingTools — the formatting tools of the Notebook layout: the menus of
   * the buttons at the foot of the page (PageFoot), and a small bar over
   * selected text. The counterpart of EditorToolbar (Classic).
   */
  import { onMount } from 'svelte';
  import { TextSelection } from '@tiptap/pm/state';
  import type { Editor } from '@tiptap/core';
  import EditorLinkDialog from '@components/EditorLinkDialog.svelte';
  import FormatMenu, { type FormatItem } from '@components/notebook/FormatMenu.svelte';
  import InsertMenu from '@components/notebook/InsertMenu.svelte';
  import { getAskAction, getWritingTools, setWritingTools, type WritingTools } from '@stores/notebook.svelte';
  import { quoteInChat } from '@stores/aiChatPanel.svelte';
  import { INSERT_KEYS, insertButtonItems, insertColumns, stepInGrid, type InsertItem } from '@utils/insertMenu';
  import Bold from 'lucide-svelte/icons/bold';
  import Italic from 'lucide-svelte/icons/italic';
  import Highlighter from 'lucide-svelte/icons/highlighter';
  import Link from 'lucide-svelte/icons/link';
  import Heading1 from 'lucide-svelte/icons/heading-1';
  import Heading2 from 'lucide-svelte/icons/heading-2';
  import Heading3 from 'lucide-svelte/icons/heading-3';
  import Underline from 'lucide-svelte/icons/underline';
  import Strikethrough from 'lucide-svelte/icons/strikethrough';
  import Code from 'lucide-svelte/icons/code';
  import SquareCode from 'lucide-svelte/icons/square-code';
  import Type from 'lucide-svelte/icons/type';
  import ListOrdered from 'lucide-svelte/icons/list-ordered';
  import List from 'lucide-svelte/icons/list';
  import ListChecks from 'lucide-svelte/icons/list-checks';
  import Quote from 'lucide-svelte/icons/quote';

  interface Props {
    editor: Editor;
  }
  let { editor }: Props = $props();

  /** Goes up with every change in the editor, which is not reactive itself. */
  let version = $state(0);
  let pressing = $state(false);
  let linkUrl = $state<string | null>(null);

  const is = (name: string, attributes?: Record<string, unknown>): boolean =>
    version >= 0 && editor.isActive(name, attributes);

  onMount(() => {
    // The prop can already be empty when this is taken down.
    const mine = editor;
    // A little later, and once for several: drawing a menu can take the focus
    // from the editor, and nothing may change in the middle of drawing.
    let waiting = false;
    const changed = (): void => {
      if (waiting) return;
      waiting = true;
      queueMicrotask(() => {
        waiting = false;
        version++;
      });
    };
    const onPointerDown = (e: PointerEvent): void => {
      pressing = mine.view.dom.contains(e.target as Element);
    };
    const onPointerUp = (): void => {
      if (pressing) changed();
      pressing = false;
    };
    // A phone's keyboard makes the page shorter: keep the cursor in view.
    const page = mine.view.dom.closest<HTMLElement>('.note-editor__content');
    let height = page?.clientHeight ?? 0;
    const onResize = (): void => {
      if (!page || mine.isDestroyed) return;
      const shorter = page.clientHeight < height - 100;
      height = page.clientHeight;
      if (!shorter || !mine.isFocused) return;
      const under = mine.view.coordsAtPos(mine.state.selection.head).bottom + 12 - page.getBoundingClientRect().bottom;
      if (under > 0) page.scrollTop += under;
    };
    const resized = page && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
    if (page) resized?.observe(page);

    const tools: WritingTools = {
      get open() {
        return menu;
      },
      toggle,
    };
    setWritingTools(tools);
    mine.on('transaction', changed);
    mine.on('focus', changed);
    mine.on('blur', changed);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerUp, true);
    window.addEventListener('scroll', changed, true);
    window.addEventListener('resize', changed);
    return () => {
      resized?.disconnect();
      if (getWritingTools() === tools) setWritingTools(null);
      mine.off('transaction', changed);
      mine.off('focus', changed);
      mine.off('blur', changed);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerUp, true);
      window.removeEventListener('scroll', changed, true);
      window.removeEventListener('resize', changed);
    };
  });

  // --- Over selected text ---

  const BAR = { width: 204, height: 44 };
  /** Fingers select with the system's own menu, which would cover this one. */
  const canHover = typeof window.matchMedia !== 'function' || !window.matchMedia('(hover: none)').matches;

  const bar = $derived.by((): { left: number; top: number } | null => {
    if (version < 0 || pressing || !canHover || editor.isDestroyed || !editor.isFocused || linkUrl !== null) return null;
    const { selection } = editor.state;
    if (selection.empty || !(selection instanceof TextSelection) || editor.isActive('codeBlock')) return null;
    if (!editor.state.doc.textBetween(selection.from, selection.to, ' ').trim()) return null;
    const page = editor.view.dom.closest('.note-editor__content')?.getBoundingClientRect();
    if (!page) return null;
    const start = editor.view.coordsAtPos(selection.from);
    const end = editor.view.coordsAtPos(selection.to, -1);
    if (end.bottom < page.top || start.top > page.bottom) return null;
    const oneLine = Math.abs(start.top - end.top) < 4;
    const middle = oneLine ? (start.left + end.right) / 2 : (page.left + page.right) / 2;
    const above = start.top - BAR.height - 8;
    const top = above >= page.top ? above : Math.min(end.bottom + 8, page.bottom - BAR.height - 8);
    const left = Math.max(page.left + 8, Math.min(middle - BAR.width / 2, page.right - BAR.width - 8));
    return { left, top };
  });

  function askChat(): void {
    const { from, to } = editor.state.selection;
    const passage = editor.state.doc.textBetween(from, to, '\n');
    const askHere = getAskAction();
    if (askHere) askHere(passage);
    else quoteInChat(passage);
  }

  function openLink(): void {
    linkUrl = (editor.getAttributes('link').href as string | undefined) ?? 'https://';
  }

  /** At once: the editor's own focus command waits a moment, and what is typed
   *  meanwhile would be lost. */
  function withFocus(run: () => void): void {
    editor.view.focus();
    run();
  }

  // --- The menus at the foot of the page ---

  let menu = $state<'format' | 'insert' | null>(null);
  let button: HTMLElement | null = $state(null);
  let byKey = $state(false);
  let picked = $state(0);
  const insert = $derived(menu === 'insert' ? insertButtonItems() : null);

  function toggle(next: 'format' | 'insert', from: HTMLElement, key: boolean): void {
    button = from;
    byKey = key;
    picked = 0;
    menu = menu === next ? null : next;
  }

  const formats = $derived<FormatItem[]>([
    ...([1, 2, 3] as const).map((level) => ({
      label: `Heading ${level}`,
      icon: [Heading1, Heading2, Heading3][level - 1],
      on: is('heading', { level }),
      run: () => editor.chain().focus().toggleHeading({ level }).run(),
    })),
    { label: 'Plain text', icon: Type, on: false, run: () => editor.chain().focus().clearNodes().unsetAllMarks().run() },
    { label: 'Bold', icon: Bold, on: is('bold'), run: () => editor.chain().focus().toggleBold().run() },
    { label: 'Italic', icon: Italic, on: is('italic'), run: () => editor.chain().focus().toggleItalic().run() },
    { label: 'Underline', icon: Underline, on: is('underline'), run: () => editor.chain().focus().toggleUnderline().run() },
    { label: 'Strikethrough', icon: Strikethrough, on: is('strike'), run: () => editor.chain().focus().toggleStrike().run() },
    { label: 'Highlight', icon: Highlighter, on: is('highlight'), run: () => editor.chain().focus().toggleHighlight().run() },
    { label: 'Link', icon: Link, on: is('link'), run: openLink },
    { label: 'Code in the text', icon: Code, on: is('code'), run: () => editor.chain().focus().toggleCode().run() },
    { label: 'Block of code', icon: SquareCode, on: is('codeBlock'), run: () => editor.chain().focus().toggleCodeBlock().run() },
    { label: 'List', icon: List, on: is('bulletList'), run: () => editor.chain().focus().toggleBulletList().run() },
    { label: 'Numbered list', icon: ListOrdered, on: is('orderedList'), run: () => editor.chain().focus().toggleOrderedList().run() },
    { label: 'Checklist', icon: ListChecks, on: is('taskList'), run: () => editor.chain().focus().toggleTaskList().run() },
    { label: 'Quote', icon: Quote, on: is('blockquote'), run: () => editor.chain().focus().toggleBlockquote().run() },
  ]);

  function runFormat(item: FormatItem): void {
    menu = null;
    withFocus(item.run);
  }

  function runInsert(index: number): void {
    const item = insert?.[index];
    menu = null;
    if (item) insertAtCaret(item);
  }

  function insertAtCaret(item: InsertItem): void {
    withFocus(() => {
      const { to } = editor.state.selection;
      item.action({ editor, range: { from: to, to } });
    });
  }

  function onInsertKeydown(e: KeyboardEvent): void {
    if (!insert) return;
    if (INSERT_KEYS.includes(e.key)) picked = stepInGrid(insert, insertColumns(), picked, e.key);
    else if (e.key === 'Enter') runInsert(picked);
    else if (e.key === 'Escape') menu = null;
    else {
      // Typing goes on in the note.
      if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) menu = null;
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  }
</script>

{#snippet tool(label: string, Icon: typeof Bold, on: boolean | null, run: () => void)}
  <button type="button" class="nb-icon" class:nb-icon--on={on} aria-pressed={on ?? undefined} aria-label={label} title={label} onclick={() => withFocus(run)}>
    <Icon size={18} strokeWidth={2} />
  </button>
{/snippet}

{#snippet marks()}
  {@render tool('Bold', Bold, is('bold'), () => editor.chain().focus().toggleBold().run())}
  {@render tool('Italic', Italic, is('italic'), () => editor.chain().focus().toggleItalic().run())}
  {@render tool('Highlight', Highlighter, is('highlight'), () => editor.chain().focus().toggleHighlight().run())}
  {@render tool('Link', Link, is('link'), openLink)}
{/snippet}

<!-- The editor keeps the focus while the Insert menu is open. -->
<svelte:window onkeydowncapture={onInsertKeydown} />

{#if menu === 'format' && button}
  <FormatMenu items={formats} anchor={button} {byKey} onPick={runFormat} onClose={() => (menu = null)} />
{/if}

{#if insert}
  <InsertMenu items={insert} selected={picked} anchor={button} onPick={runInsert} onHover={(i) => (picked = i)} onClose={() => (menu = null)} />
{/if}

{#if bar}
  <!-- The press is stopped so the text stays selected. -->
  <div
    class="selection-bar"
    role="toolbar"
    aria-label="Selected text"
    tabindex="-1"
    style:left="{bar.left}px"
    style:top="{bar.top}px"
    style:width="{BAR.width}px"
    style:height="{BAR.height}px"
    onmousedown={(e) => e.preventDefault()}
  >
    {@render marks()}
    <button type="button" class="selection-bar__ask" onclick={askChat}>Ask</button>
  </div>
{/if}

<EditorLinkDialog
  open={linkUrl !== null}
  initialUrl={linkUrl ?? ''}
  onApply={(url) => {
    linkUrl = null;
    editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run();
  }}
  onUnsetLink={() => {
    linkUrl = null;
    editor.chain().focus().extendMarkRange('link').unsetLink().run();
  }}
  onCancel={() => {
    linkUrl = null;
    editor.chain().focus().run();
  }}
/>

<style>
  .selection-bar {
    position: fixed;
    z-index: var(--z-index-dropdown);
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 0 6px;
    border: 1px solid var(--color-border-secondary);
    border-radius: 8px;
    background: var(--color-surface-primary);
    box-shadow: var(--shadow-dropdown);
  }

  .selection-bar__ask {
    flex: 1;
    height: 34px;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    font-size: 15px;
    font-weight: 700;
    white-space: nowrap;
    cursor: pointer;
  }

  .selection-bar__ask:hover {
    background: var(--color-surface-hover);
  }
</style>

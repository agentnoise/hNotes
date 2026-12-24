<script lang="ts">
  /**
   * WritingTools — the formatting tools of the Notebook layout: a bar at the
   * foot of the page while you write, and a small one over selected text. The
   * counterpart of EditorToolbar (Classic).
   */
  import { onMount } from 'svelte';
  import { TextSelection } from '@tiptap/pm/state';
  import type { Editor } from '@tiptap/core';
  import EditorLinkDialog from '@components/EditorLinkDialog.svelte';
  import InsertMenu from '@components/notebook/InsertMenu.svelte';
  import { getAskAction, isWriting, setWriting } from '@stores/notebook.svelte';
  import { quoteInChat } from '@stores/aiChatPanel.svelte';
  import { getIsOpen as isSlashMenuOpen } from '@stores/slashMenu.svelte';
  import { getIsOpen as isWikilinkMenuOpen } from '@stores/wikilinkMenu.svelte';
  import type { SaveStatus } from '@stores/noteEditor.svelte';
  import { INSERT_KEYS, insertButtonItems, insertColumns, insertItems, stepInGrid, type InsertItem } from '@utils/insertMenu';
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
  import Info from 'lucide-svelte/icons/info';
  import Minus from 'lucide-svelte/icons/minus';
  import MessageCircle from 'lucide-svelte/icons/message-circle';
  import ImageIcon from 'lucide-svelte/icons/image';
  import Table2 from 'lucide-svelte/icons/table-2';
  import ListOrdered from 'lucide-svelte/icons/list-ordered';
  import List from 'lucide-svelte/icons/list';
  import ListChecks from 'lucide-svelte/icons/list-checks';
  import Quote from 'lucide-svelte/icons/quote';

  interface Props {
    editor: Editor;
    saveStatus: SaveStatus;
  }
  let { editor, saveStatus }: Props = $props();

  /** Goes up with every change in the editor, which is not reactive itself. */
  let version = $state(0);
  let pressing = $state(false);
  let linkUrl = $state<string | null>(null);

  const is = (name: string, attributes?: Record<string, unknown>): boolean =>
    version >= 0 && editor.isActive(name, attributes);

  const STATUS: Partial<Record<SaveStatus, string>> = { unsaved: 'Not saved yet', saving: 'Saving', saved: 'Saved' };

  // --- While you write ---

  /** Parts that belong to writing, though they are not the text itself. */
  const TOOLS = '.writing, .selection-bar, .margin-ask, .insert-menu, .wikilink-menu, .nb-head, .modal-overlay, [role="dialog"]';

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
      const target = e.target as Element;
      pressing = mine.view.dom.contains(target);
      if (!pressing && !target.closest(TOOLS)) setWriting(false);
    };
    // The bar comes when the press is over: it makes the page shorter, and
    // would slide under the pointer before the click arrives.
    const onPointerUp = (): void => {
      if (pressing) setTimeout(() => !mine.isDestroyed && setWriting(true));
      pressing = false;
    };
    const onPointerCancel = (): void => {
      pressing = false;
    };
    const onInput = (): void => setWriting(true);
    // Before the editor sees the key: it takes every Escape, and closes its
    // menus with it.
    const onKeydown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !isSlashMenuOpen() && !isWikilinkMenuOpen()) setWriting(false);
    };
    const text = mine.view.dom;
    mine.on('transaction', changed);
    mine.on('focus', changed);
    mine.on('blur', changed);
    text.addEventListener('beforeinput', onInput);
    text.addEventListener('keydown', onKeydown, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerCancel, true);
    window.addEventListener('scroll', changed, true);
    window.addEventListener('resize', changed);
    return () => {
      setWriting(false);
      mine.off('transaction', changed);
      mine.off('focus', changed);
      mine.off('blur', changed);
      text.removeEventListener('beforeinput', onInput);
      text.removeEventListener('keydown', onKeydown, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerCancel, true);
      window.removeEventListener('scroll', changed, true);
      window.removeEventListener('resize', changed);
    };
  });

  // The bar can be taller than what was at the foot of the page, and must not
  // cover the line that was clicked.
  $effect(() => {
    if (!isWriting()) return;
    const frame = requestAnimationFrame(() => {
      const page = editor.isDestroyed ? null : editor.view.dom.closest('.note-editor__content');
      if (!page || !editor.isFocused) return;
      const under = editor.view.coordsAtPos(editor.state.selection.head).bottom + 8 - page.getBoundingClientRect().bottom;
      if (under > 0 && under < 80) page.scrollTop += under;
    });
    return () => cancelAnimationFrame(frame);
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

  // --- The Insert button ---

  let insertButton: HTMLButtonElement | null = $state(null);
  let insert = $state.raw<InsertItem[] | null>(null);
  let picked = $state(0);

  function openInsert(): void {
    picked = 0;
    insert = insert ? null : insertButtonItems();
  }

  function runInsert(index: number): void {
    const item = insert?.[index];
    insert = null;
    if (item) insertAtCaret(item);
  }

  function insertById(id: string): void {
    const item = insertItems('').find((i) => i.id === id);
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
    else if (e.key === 'Escape') insert = null;
    else return;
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

{#if isWriting()}
  <div class="writing" role="toolbar" aria-label="Formatting">
    <div class="writing__tools">
      <div class="writing__group">
        {@render tool('Heading 1', Heading1, is('heading', { level: 1 }), () => editor.chain().focus().toggleHeading({ level: 1 }).run())}
        {@render tool('Heading 2', Heading2, is('heading', { level: 2 }), () => editor.chain().focus().toggleHeading({ level: 2 }).run())}
        {@render tool('Heading 3', Heading3, is('heading', { level: 3 }), () => editor.chain().focus().toggleHeading({ level: 3 }).run())}
      </div>
      <div class="writing__group">
        {@render marks()}
        {@render tool('Underline', Underline, is('underline'), () => editor.chain().focus().toggleUnderline().run())}
        {@render tool('Strikethrough', Strikethrough, is('strike'), () => editor.chain().focus().toggleStrike().run())}
        {@render tool('Code in the text', Code, is('code'), () => editor.chain().focus().toggleCode().run())}
      </div>
      <div class="writing__group">
        {@render tool('List', List, is('bulletList'), () => editor.chain().focus().toggleBulletList().run())}
        {@render tool('Numbered list', ListOrdered, is('orderedList'), () => editor.chain().focus().toggleOrderedList().run())}
        {@render tool('Checklist', ListChecks, is('taskList'), () => editor.chain().focus().toggleTaskList().run())}
      </div>
      <div class="writing__group">
        {@render tool('Quote', Quote, is('blockquote'), () => editor.chain().focus().toggleBlockquote().run())}
        {@render tool('Callout', Info, null, () => insertById('callout'))}
        {@render tool('Block of code', SquareCode, is('codeBlock'), () => editor.chain().focus().toggleCodeBlock().run())}
        {@render tool('Line', Minus, null, () => insertById('horizontalRule'))}
      </div>
      <div class="writing__group">
        {@render tool('Picture', ImageIcon, null, () => insertById('image'))}
        {@render tool('Table', Table2, null, () => insertById('table'))}
      </div>
      {#if getAskAction()}
        <div class="writing__group">
          <button type="button" class="nb-icon" aria-label="Ask about this paragraph" title="Ask about this paragraph" onclick={() => getAskAction()?.()}>
            <MessageCircle size={18} strokeWidth={2} />
          </button>
        </div>
      {/if}
    </div>
    <span class="writing__status" aria-live="polite">{STATUS[saveStatus] ?? ''}</span>
    <button
      bind:this={insertButton}
      type="button"
      class="writing__insert"
      class:writing__insert--open={insert}
      aria-haspopup="listbox"
      aria-expanded={insert !== null}
      onclick={openInsert}
      onkeydown={onInsertKeydown}>Insert</button
    >
  </div>
{/if}

{#if insert}
  <InsertMenu items={insert} selected={picked} anchor={insertButton} onPick={runInsert} onHover={(i) => (picked = i)} onClose={() => (insert = null)} />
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
  .writing {
    flex: none;
    display: flex;
    align-items: center;
    gap: 8px;
    box-sizing: border-box;
    min-height: 48px;
    margin: 0 28px;
    padding: 6px 0;
    border-top: 1px solid var(--color-border-primary);
  }

  /* A second row when they don't fit in one, group by group. */
  .writing__tools {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 14px;
    min-width: 0;
    margin-left: -6px;
  }

  .writing__group {
    flex: none;
    display: flex;
    gap: 2px;
  }

  .writing__insert {
    flex: none;
    height: 34px;
    padding: 0 12px;
    border: 1px solid var(--color-border-secondary);
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    font-size: 15px;
    font-weight: 700;
    cursor: pointer;
  }

  .writing__insert:hover {
    background: var(--color-surface-hover);
  }

  .writing__insert--open,
  .writing__insert--open:hover {
    background: var(--color-text-primary);
    color: var(--color-surface-primary);
  }

  /* As wide as its longest text, so the tools stay where they are. */
  .writing__status {
    flex: none;
    min-width: 88px;
    margin-left: auto;
    text-align: right;
    font-size: 14.5px;
    color: var(--color-text-secondary);
    white-space: nowrap;
  }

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

  @media (max-width: 480px) {
    .writing {
      gap: 6px;
      margin: 0 12px;
    }

    /* One row to swipe through, as the keyboard leaves little room. The fade
       says there is more. */
    .writing__tools {
      flex-wrap: nowrap;
      gap: 10px;
      padding-right: 24px;
      overflow-x: auto;
      scrollbar-width: none;
      mask-image: linear-gradient(to left, transparent, #000 28px);
    }

    .writing__group {
      gap: 0;
    }

    .writing__status {
      display: none;
    }

    .writing__insert {
      margin-left: auto;
    }
  }
</style>

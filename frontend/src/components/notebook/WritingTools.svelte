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
  import PageMenu, { type PageMenuItem } from '@components/notebook/PageMenu.svelte';
  import { isWriting, setWriting } from '@stores/notebook.svelte';
  import { quoteInChat } from '@stores/aiChatPanel.svelte';
  import { getIsOpen as isSlashMenuOpen } from '@stores/slashMenu.svelte';
  import { getIsOpen as isWikilinkMenuOpen } from '@stores/wikilinkMenu.svelte';
  import type { SaveStatus } from '@stores/noteEditor.svelte';
  import { INSERT_KEYS, insertColumns, insertItems, stepInGrid, type InsertItem } from '@utils/insertMenu';
  import Bold from 'lucide-svelte/icons/bold';
  import Italic from 'lucide-svelte/icons/italic';
  import Highlighter from 'lucide-svelte/icons/highlighter';
  import Link from 'lucide-svelte/icons/link';
  import Heading from 'lucide-svelte/icons/heading';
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

  const styles = $derived.by((): PageMenuItem[] => {
    const heading = (level: 1 | 2 | 3): PageMenuItem => ({
      label: `Heading ${level}`,
      on: is('heading', { level }),
      run: () => editor.chain().focus().toggleHeading({ level }).run(),
    });
    return [
      { label: 'Plain text', on: is('paragraph'), run: () => editor.chain().focus().setParagraph().run() },
      heading(1),
      heading(2),
      heading(3),
      { label: 'Numbered list', on: is('orderedList'), run: () => editor.chain().focus().toggleOrderedList().run() },
      { label: 'Code', on: is('codeBlock'), run: () => editor.chain().focus().toggleCodeBlock().run() },
      { label: 'Underlined', on: is('underline'), run: () => editor.chain().focus().toggleUnderline().run() },
      { label: 'Struck through', on: is('strike'), run: () => editor.chain().focus().toggleStrike().run() },
    ];
  });

  // --- While you write ---

  /** Parts that belong to writing, though they are not the text itself. */
  const TOOLS = '.writing, .selection-bar, .insert-menu, .page-menu, .wikilink-menu, .nb-head, .modal-overlay, [role="dialog"]';

  onMount(() => {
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
      pressing = editor.view.dom.contains(target);
      if (pressing) setWriting(true);
      else if (!target.closest(TOOLS)) setWriting(false);
    };
    const onPointerUp = (): void => {
      pressing = false;
    };
    const onInput = (): void => setWriting(true);
    // Before the editor sees the key: it takes every Escape, and closes its
    // menus with it.
    const onKeydown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !isSlashMenuOpen() && !isWikilinkMenuOpen()) setWriting(false);
    };
    const text = editor.view.dom;
    editor.on('transaction', changed);
    editor.on('focus', changed);
    editor.on('blur', changed);
    text.addEventListener('beforeinput', onInput);
    text.addEventListener('keydown', onKeydown, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerUp, true);
    window.addEventListener('scroll', changed, true);
    window.addEventListener('resize', changed);
    return () => {
      setWriting(false);
      editor.off('transaction', changed);
      editor.off('focus', changed);
      editor.off('blur', changed);
      text.removeEventListener('beforeinput', onInput);
      text.removeEventListener('keydown', onKeydown, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerUp, true);
      window.removeEventListener('scroll', changed, true);
      window.removeEventListener('resize', changed);
    };
  });

  // --- Over selected text ---

  const BAR = { width: 236, height: 44 };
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
    quoteInChat(editor.state.doc.textBetween(from, to, '\n'));
  }

  function openLink(): void {
    linkUrl = (editor.getAttributes('link').href as string | undefined) ?? 'https://';
  }

  // --- The Insert button ---

  let insertButton: HTMLButtonElement | null = $state(null);
  let insert = $state.raw<InsertItem[] | null>(null);
  let picked = $state(0);

  function openInsert(): void {
    picked = 0;
    insert = insert ? null : insertItems('');
  }

  function runInsert(index: number): void {
    const item = insert?.[index];
    insert = null;
    if (!item) return;
    // At once: the editor's own focus command waits a moment, and what is
    // typed meanwhile would be lost.
    editor.view.focus();
    const { to } = editor.state.selection;
    item.action({ editor, range: { from: to, to } });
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

{#snippet tool(label: string, Icon: typeof Bold, on: boolean, run: () => void, extra = '')}
  <button type="button" class="nb-icon {extra}" class:nb-icon--on={on} aria-pressed={on} aria-label={label} title={label} onclick={run}>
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
      {@render marks()}
      <span class="writing__gap"></span>
      <PageMenu label="Text style" items={styles}><Heading size={18} strokeWidth={2} /></PageMenu>
      {@render tool('List', List, is('bulletList'), () => editor.chain().focus().toggleBulletList().run())}
      {@render tool('Checklist', ListChecks, is('taskList'), () => editor.chain().focus().toggleTaskList().run())}
      {@render tool('Quote', Quote, is('blockquote'), () => editor.chain().focus().toggleBlockquote().run(), 'writing__quote')}
    </div>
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
    <span class="writing__status" aria-live="polite">{STATUS[saveStatus] ?? ''}</span>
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
    <button type="button" class="selection-bar__ask" onclick={askChat}>Ask chat</button>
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
    height: 48px;
    margin: 0 28px;
    border-top: 1px solid var(--color-border-primary);
  }

  .writing__tools {
    display: flex;
    align-items: center;
    gap: 2px;
    min-width: 0;
    margin-left: -6px;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .writing__gap {
    flex: none;
    width: 1px;
    height: 20px;
    margin: 0 6px;
    background: var(--color-border-primary);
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

  .writing__status {
    margin-left: auto;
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

    .writing__tools {
      gap: 0;
    }

    .writing__tools :global(.nb-icon) {
      width: 36px;
    }

    /* Quote is in Insert too, and there is no room for the status. */
    .writing__tools :global(.writing__quote),
    .writing__status {
      display: none;
    }

    .writing__insert {
      margin-left: auto;
    }
  }
</style>

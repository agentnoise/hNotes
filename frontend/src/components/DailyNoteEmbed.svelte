<script lang="ts">
  /**
   * DailyNoteEmbed — today's daily note as a live editor on the Today page.
   * Showing it never writes the file; only real edits are saved (see
   * `@utils/embeddedNoteSaver`). A missing note is created on the first
   * keystroke, or — when a daily-note template is configured — by the
   * "Start today's note" button, so the template is applied.
   */
  import { onDestroy } from 'svelte';
  import { EditorContent } from 'svelte-tiptap';
  import type { Editor } from 'svelte-tiptap';
  import { getNote } from '@api/client';
  import { createHnotesEditor } from '@utils/editorConfig';
  import { stripFrontmatter } from '@utils/frontmatter';
  import {
    createEmbeddedNoteSaver,
    type EmbeddedNoteSaver,
    type EmbedSaveStatus,
  } from '@utils/embeddedNoteSaver';
  import { getDailyNotePath, ensureDailyNote, hasDailyNoteTemplate } from '@stores/dailyNote.svelte';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { openTab } from '@stores/tabs.svelte';
  import { resolveWikilinkClick } from '@stores/wikilinkCreate.svelte';
  import { refreshTags } from '@stores/tags.svelte';
  import { trackOpenNote } from '@utils/openNotes';
  import { setLogEditor, clearLogEditor } from '@stores/logToProject.svelte';

  interface Props {
    /** Called after each save, so the page can refresh its lists. */
    onSaved?: () => void;
  }
  let { onSaved }: Props = $props();

  /** Fixed for this view's life (the page re-mounts per workspace). */
  const path = getDailyNotePath();
  const root = getActiveWorkspace()?.root_path;

  let editor = $state<Editor | null>(null);
  let phase = $state<'loading' | 'ready' | 'start' | 'error'>('loading');
  let status = $state<EmbedSaveStatus>('idle');
  let saver: EmbeddedNoteSaver | null = null;
  let destroyed = false;

  function mount(body: string, exists: boolean, frontmatter: string | null, modified: number | null): void {
    saver = createEmbeddedNoteSaver({
      path,
      root,
      exists,
      frontmatter,
      modified,
      create: (b) => ensureDailyNote(b),
      onStatus: (s) => (status = s),
      onSaved: () => {
        refreshTags();
        onSaved?.();
      },
    });
    const s = saver;
    editor = createHnotesEditor(
      body,
      (md) => s.change(md),
      resolveWikilinkClick,
      undefined,
      { placeholder: "Write today's note…" },
    ) as Editor;
    const ed = editor;
    ed.on('focus', () => setLogEditor(ed, path));
    phase = 'ready';
  }

  async function load(): Promise<void> {
    phase = 'loading';
    try {
      const note = await getNote(path, root);
      if (destroyed) return;
      const { raw, body } = stripFrontmatter(note.content);
      mount(body, true, raw, note.modified);
    } catch (err) {
      if (destroyed) return;
      if ((err as { status?: number })?.status !== 404) {
        phase = 'error';
        return;
      }
      if (hasDailyNoteTemplate()) phase = 'start';
      else mount('', false, null, null);
    }
  }

  async function startFromTemplate(): Promise<void> {
    phase = 'loading';
    const created = await ensureDailyNote();
    if (destroyed) return;
    if (!created) {
      phase = 'start';
      return;
    }
    onSaved?.();
    await load();
  }

  async function openInTab(): Promise<void> {
    await saver?.flush();
    openTab(path);
  }

  void load();

  // Something else may add to today's note (a slip kept in it).
  const untrack = trackOpenNote(path, {
    flush: async () => saver?.flush(),
    reload: async () => {
      if (status === 'conflict' || status === 'error') return;
      if (editor) clearLogEditor(editor);
      editor?.destroy();
      editor = null;
      status = 'idle';
      await load();
    },
  });

  onDestroy(() => {
    destroyed = true;
    untrack();
    // Leaving Today (e.g. to open this note in a tab): save what's pending.
    void saver?.flush();
    if (editor) clearLogEditor(editor);
    editor?.destroy();
  });

  const statusText = $derived(
    status === 'pending' || status === 'saving'
      ? 'Saving…'
      : status === 'saved'
        ? 'Saved'
        : status === 'conflict'
          ? 'Changed elsewhere — open it to see the latest'
          : status === 'error'
            ? 'Not saved — will retry'
            : '',
  );
</script>

<section class="daily-embed" aria-label="Today's note">
  <header class="daily-embed__head">
    <h2 class="today-heading">Today's note</h2>
    <span class="daily-embed__status" class:warn={status === 'conflict' || status === 'error'}>{statusText}</span>
    <button class="daily-embed__open" type="button" onclick={openInTab} title={path}>Open</button>
  </header>

  {#if phase === 'ready' && editor}
    <div class="daily-embed__editor">
      <EditorContent {editor} />
    </div>
  {:else if phase === 'start'}
    <button class="daily-embed__start" type="button" onclick={startFromTemplate}>Start today's note</button>
  {:else if phase === 'error'}
    <p class="daily-embed__msg">Today's note couldn't be loaded. <button type="button" class="link-btn" onclick={load}>Retry</button></p>
  {:else}
    <p class="daily-embed__msg">Loading…</p>
  {/if}
</section>

<style>
  .daily-embed__head {
    display: flex;
    align-items: baseline;
    gap: 12px;
    margin-bottom: 6px;
  }

  .daily-embed__status {
    flex: 1;
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--color-text-tertiary);
  }
  .daily-embed__status.warn {
    color: var(--color-warning);
  }

  .daily-embed__open,
  .link-btn {
    border: none;
    background: none;
    padding: 2px 6px;
    border-radius: 4px;
    color: var(--color-interactive);
    font-family: var(--font-ui);
    font-size: 13px;
    cursor: pointer;
  }
  .daily-embed__open:hover,
  .link-btn:hover {
    background: var(--color-surface-hover);
  }

  .daily-embed__editor {
    min-height: 120px;
    padding: 4px 0 8px;
    border-bottom: 1px solid var(--color-border-faint);
  }
  .daily-embed__editor :global(.ProseMirror) {
    min-height: 110px;
    outline: none;
    font-family: var(--font-read);
    font-size: 17px;
    line-height: 1.6;
    color: var(--color-text-primary);
  }
  .daily-embed__editor :global(.ProseMirror p) {
    margin: 0 0 0.6em;
  }
  .daily-embed__editor :global(.ProseMirror p.is-editor-empty:first-child::before) {
    content: attr(data-placeholder);
    float: left;
    height: 0;
    pointer-events: none;
    color: var(--color-text-tertiary);
    font-style: italic;
  }

  .daily-embed__editor :global(.ProseMirror h1),
  .daily-embed__editor :global(.ProseMirror h2),
  .daily-embed__editor :global(.ProseMirror h3) {
    margin: 0.8em 0 0.3em;
    font-family: var(--font-disp);
    font-weight: 600;
    color: var(--color-text-heading);
    line-height: 1.2;
  }
  .daily-embed__editor :global(.ProseMirror h1) { font-size: 26px; }
  .daily-embed__editor :global(.ProseMirror h2) { font-size: 22px; }
  .daily-embed__editor :global(.ProseMirror h3) { font-size: 19px; }
  .daily-embed__editor :global(.ProseMirror ul:not([data-type='taskList'])),
  .daily-embed__editor :global(.ProseMirror ol) {
    margin: 0 0 0.6em;
    padding-left: 1.4em;
  }
  /* Task lists: same look as the main editor (NoteEditor). */
  .daily-embed__editor :global(.ProseMirror ul[data-type='taskList']) {
    list-style: none;
    padding: 0;
    margin: 0 0 0.6em;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .daily-embed__editor :global(.ProseMirror ul[data-type='taskList'] li) {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .daily-embed__editor :global(.ProseMirror ul[data-type='taskList'] li > label) {
    display: inline-flex;
    flex-shrink: 0;
  }
  .daily-embed__editor :global(.ProseMirror ul[data-type='taskList'] li > div),
  .daily-embed__editor :global(.ProseMirror ul[data-type='taskList'] li > div p) {
    margin: 0;
  }
  .daily-embed__editor :global(.ProseMirror ul[data-type='taskList'] input[type='checkbox']) {
    appearance: none;
    width: 17px;
    height: 17px;
    margin: 0;
    border: 1.5px solid var(--color-text-secondary);
    background: transparent;
    cursor: pointer;
  }
  .daily-embed__editor :global(.ProseMirror ul[data-type='taskList'] input[type='checkbox']:checked) {
    background: var(--color-interactive);
    border-color: var(--color-interactive);
  }
  .daily-embed__editor :global(.ProseMirror ul[data-type='taskList'] li[data-checked='true'] > div p) {
    color: var(--color-text-tertiary);
    text-decoration: line-through;
  }

  .daily-embed__start {
    padding: 8px 14px;
    border: 1px solid var(--color-border-strong);
    border-radius: 6px;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    font-family: var(--font-ui);
    font-size: 14px;
    cursor: pointer;
  }
  .daily-embed__start:hover {
    background: var(--color-surface-hover);
  }

  .daily-embed__msg {
    font-family: var(--font-ui);
    font-size: 13px;
    color: var(--color-text-tertiary);
  }
</style>

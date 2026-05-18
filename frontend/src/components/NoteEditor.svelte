<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { EditorContent } from 'svelte-tiptap';
  // Highlight.js theme — matches the viewer so syntax-highlighted code blocks
  // (including ```dbquery`) are legible against the dark code-block background.
  import 'highlight.js/styles/atom-one-dark.css';
  import EditorToolbar from '@components/EditorToolbar.svelte';
  import TagsEditor from '@components/TagsEditor.svelte';
  import SlashMenu from '@components/SlashMenu.svelte';
  import WikilinkMenu from '@components/WikilinkMenu.svelte';
  import ConfirmModal from '@components/ConfirmModal.svelte';
  import PromptModal from '@components/PromptModal.svelte';
  import BannerImagePicker from '@components/BannerImagePicker.svelte';
  import NoteBanner from '@components/NoteBanner.svelte';
  import AttributesModal from '@components/AttributesModal.svelte';
  import ImagePicker from '@components/ImagePicker.svelte';
  import { getIsOpen as getImagePickerOpen } from '@stores/imagePicker.svelte';
  import ImageUploadIndicator from '@components/ImageUploadIndicator.svelte';
  import { setBannerPath } from '@utils/frontmatter';
  import {
    getEditingPath,
    getEditorContent,
    getBodyContent,
    getSaveStatus,
    getSaveError,
    setEditorContent,
    startEditing,
    switchNote,
    forceOverwrite,
    reloadNote,
    flushAutoSave,
    getCurrentBanner,
    getWorkspaceRoot as getEditorWorkspaceRoot,
  } from '@stores/noteEditor.svelte';
  import { isLoading as isViewerLoading, getError as getViewerError, getContent, getModified as getViewerModified, getCurrentPath } from '@stores/noteViewer.svelte';
  import { getSelectedPath, setSelectedPath } from '@stores/selectedNote.svelte';
  import { createHnotesEditor, setMarkdownContent } from '@utils/editorConfig';
  import type { Editor } from 'svelte-tiptap';
  import { formatRelativeTime } from '@utils/format';
  import { getModified } from '@stores/noteEditor.svelte';
  import { setSlashCommandRenderer, resetSlashCommandRenderer } from '@utils/slashCommandExtension';
  import { setWikilinkRenderer, resetWikilinkRenderer, setWikilinkItemsCallback, resetWikilinkItemsCallback } from '@utils/wikilinkExtension';
  import type { WikilinkItem } from '@utils/wikilinkExtension';
  import {
    openMenu,
    updateItems,
    updateCommand,
    closeMenu,
    selectUp,
    selectDown,
    executeSelected,
  } from '@stores/slashMenu.svelte';
  import {
    openMenu as openWikilinkMenu,
    updateItems as updateWikilinkItems,
    updateCommand as updateWikilinkCommand,
    closeMenu as closeWikilinkMenu,
    selectUp as wikilinkSelectUp,
    selectDown as wikilinkSelectDown,
    executeSelected as wikilinkExecuteSelected,
  } from '@stores/wikilinkMenu.svelte';
  import { getScrollPosition, saveScrollPosition, getCursorPosition, saveCursorPosition, navigateToRoot } from '@stores/router.svelte';
  import { getTree } from '@stores/fileTree.svelte';
  import { getAllNoteNames, filterNoteNames } from '@utils/wikilinkResolver';
  import { getIsOpen as getWikilinkCreateOpen, getTargetName as getWikilinkTargetName, resolveWikilinkClick, handleConfirmCreate as handleWikilinkConfirmCreate, handleCancelCreate as handleWikilinkCancelCreate } from '@stores/wikilinkCreate.svelte';
  import { getIsOpen as getAIPromptOpen, getTitle as getAIPromptTitle, getMessage as getAIPromptMessage, getPlaceholder as getAIPromptPlaceholder, getSubmitLabel as getAIPromptSubmitLabel, submitPromptModal, cancelPromptModal } from '@stores/aiPromptModal.svelte';
  /** Scroll event listener reference for cleanup */
  let scrollListener: (() => void) | null = null;

  // Banner modal state
  let bannerPromptOpen = $state(false);
  let bannerRemoveConfirmOpen = $state(false);

  /** Open the banner picker modal */
  function handleSetBanner(): void {
    bannerPromptOpen = true;
  }

  /** Submit the banner prompt — set or change the banner path.
   *  Updates the stored frontmatter in the editor store. The TipTap editor
   *  only sees the body (no frontmatter), so we do NOT push frontmatter into it.
   *  The banner image updates reactively from the store. */
  function handleBannerPromptSubmit(path: string): void {
    bannerPromptOpen = false;
    const content = getEditorContent();
    const updated = setBannerPath(content, path);
    // setEditorContent with fromEditor=false — content already includes frontmatter
    setEditorContent(updated);
  }

  /** Cancel the banner prompt */
  function handleBannerPromptCancel(): void {
    bannerPromptOpen = false;
  }

  /** Open the remove-banner confirmation after clicking "Remove" in the prompt */
  function handleRemoveBanner(): void {
    bannerPromptOpen = false;
    bannerRemoveConfirmOpen = true;
  }

  /** Confirm removing the banner.
   *  Removes the banner field from frontmatter. The TipTap editor only sees
   *  the body content, so no editor update is needed. */
  function handleRemoveBannerConfirm(): void {
    bannerRemoveConfirmOpen = false;
    const content = getEditorContent();
    const updated = setBannerPath(content, null);
    // setEditorContent with fromEditor=false — content already includes frontmatter
    setEditorContent(updated);
  }

  /** Cancel the remove-banner confirmation */
  function handleRemoveBannerCancel(): void {
    bannerRemoveConfirmOpen = false;
  }

  /** Get the editor scroll container as an HTMLElement, or null if not found / wrong type.
   *  Centralizes the querySelector + type guard to avoid repeated `as HTMLElement` casts. */
  function getEditorScrollEl(): HTMLElement | null {
    const el = document.querySelector('.note-editor__content');
    return el instanceof HTMLElement ? el : null;
  }

  /** Save scroll and cursor position for the current note to the router store.
   *  Called continuously via scroll event listener so positions are always up-to-date. */
  function handleScroll(): void {
    const path = editingPath;
    if (path) {
      const scrollEl = getEditorScrollEl();
      if (scrollEl) {
        saveScrollPosition(path, scrollEl.scrollTop);
      }
      if (editor && editor.state && editor.state.selection) {
        saveCursorPosition(path, editor.state.selection.from);
      }
    }
  }

  /** The TipTap editor instance (svelte-tiptap Editor extends core with contentElement at mount) */
  let editor: Editor | null = $state(null);


  /** Previous path to detect note changes */
  let previousPath = $state<string | null>(null);

  // Reactive derived values from stores
  const editingPath = $derived(getEditingPath());
  const saveStatus = $derived(getSaveStatus());
  const saveError = $derived(getSaveError());
  const selectedPath = $derived(getSelectedPath());
  const loading = $derived(isViewerLoading());
  const viewerError = $derived(getViewerError());
  const modified = $derived(getModified());
  const currentBanner = $derived(getCurrentBanner());
  const workspaceRootForBanner = $derived(getEditorWorkspaceRoot());

  /** Formatted last-modified string */
  const modifiedText = $derived(formatRelativeTime(modified));

  /** Handle content changes from the editor — update the store (triggers auto-save)
   *  and save cursor position for non-scrolling edits.
   *  The markdown from TipTap is body-only (no frontmatter), so we pass fromEditor=true
   *  so the store re-prepends the stored frontmatter before saving. */
  function handleContentChange(markdown: string): void {
    setEditorContent(markdown, true);
    // Save cursor position on content change to handle non-scrolling edits (P1-002)
    if (editingPath && editor && editor.state && editor.state.selection) {
      saveCursorPosition(editingPath, editor.state.selection.from);
    }
  }
  /** Handle clicks on wikilinks in the editor.
   *  - Always prevents browser navigation (the <a href> is a proper SPA route).
   *  - Single click navigates; cursor positioning is available by clicking elsewhere. */
  function handleEditorWikilinkClick(event: MouseEvent): void {
    if (!(event.target instanceof HTMLElement)) return;
    const wikilinkEl = event.target.closest('[data-wikilink]');
    if (!wikilinkEl) return;

    event.preventDefault();

    const wikilinkTarget = wikilinkEl.getAttribute('data-wikilink');
    if (!wikilinkTarget) return;

    resolveWikilinkClick(wikilinkTarget);
  }

  /** Handle Ctrl+S — flush auto-save immediately */
  function handleKeydown(event: KeyboardEvent): void {
    if ((event.ctrlKey || event.metaKey) && event.key === 's') {
      event.preventDefault();
      flushAutoSave();
    }
  }

  /** Resolve conflict by overwriting (force save without OCC) */
  async function handleOverwrite(): Promise<void> {
    await forceOverwrite();
  }

  /** Resolve conflict by reloading from server (discard local changes) */
  async function handleReload(): Promise<void> {
    const content = await reloadNote();
    if (content !== null && editor) {
      // Only push the body (no frontmatter) to TipTap — frontmatter is stored separately
      setMarkdownContent(editor, getBodyContent());
    }
  }

  // When the selected note changes, save cursor position for the current note
  // BEFORE switchNote() SYNCHRONOUSLY clears editingPath (P1-001).
  $effect(() => {
    const path = selectedPath;

    if (path && path !== previousPath) {
      if (previousPath !== null) {
        untrack(() => {
          // Save cursor BEFORE switchNote clears editingPath
          if (editor && editingPath && editor.state && editor.state.selection) {
            saveCursorPosition(editingPath, editor.state.selection.from);
          }
          switchNote();
        });
      }
      previousPath = path;
    } else if (!path && previousPath !== null) {
      untrack(() => {
        // Save cursor BEFORE switchNote clears editingPath
        if (editor && editingPath && editor.state && editor.state.selection) {
          saveCursorPosition(editingPath, editor.state.selection.from);
        }
        switchNote();
      });
      previousPath = null;
    }
  });

  // When the selected note changes, destroy the old editor and clean up.
  $effect(() => {
    selectedPath;

    untrack(() => {
      if (editor) {
        editor.destroy();
        editor = null;
      }
      if (scrollListener) {
        scrollListener();
        scrollListener = null;
      }
    });
  });

  // Create the editor when the viewer has finished loading the CORRECT note.
  // Guards: isLoading must be false, viewerPath must match selectedPath,
  // and there must be no viewer error, and no editor already exists.
  //
  // IMPORTANT: This effect calls store getter functions directly instead of
  // reading $derived wrappers. This ensures $state signals from the noteViewer
  // store are tracked directly, which is necessary for proper reactivity when
  // loadNote() completes asynchronously and sets loading=false. $derived
  // wrappers over cross-module getter functions may not propagate async
  // $state changes reliably in Svelte 5.
  //
  // Also, `editor` is read outside untrack() so it's a tracked dependency.
  // This ensures the effect re-fires when Effect #2 destroys the editor
  // (sets editor=null), providing a reliable fallback trigger point.
  $effect(() => {
    const isLoading = isViewerLoading();
    const path = getSelectedPath();
    const vPath = getCurrentPath();
    const err = getViewerError();
    const hasEditor = !!editor;  // Track editor as dependency for re-trigger on destroy

    if (!isLoading && path && vPath === path && !err && !hasEditor) {
      untrack(() => {
        const content = getContent() || '';
        startEditing(path, content, getViewerModified());
        // Pass body-only content (no frontmatter) to TipTap — frontmatter is stored separately
        const newEditor = createHnotesEditor(getBodyContent(), handleContentChange) as Editor;
        editor = newEditor;

        // Focus the editor, restore cursor position, then restore scroll position.
        // Order matters: focus() → setTextSelection() → scrollTop
        // scrollTop must be LAST to override any scroll from cursor positioning.
        requestAnimationFrame(() => {
          newEditor.commands.focus();
          const savedCursor = getCursorPosition(path);
          if (savedCursor !== undefined && savedCursor >= 0) {
            const docSize = newEditor.state.doc.content.size;
            const clampedPos = Math.min(savedCursor, docSize - 1);
            newEditor.commands.setTextSelection(clampedPos);
          }
          const savedPosition = getScrollPosition(path);
          if (savedPosition !== undefined && savedPosition >= 0) {
            const scrollEl = getEditorScrollEl();
            if (scrollEl) {
              scrollEl.scrollTop = savedPosition;
            }
          }
        });

        // Set up continuous scroll + cursor position saving via event listener.
        requestAnimationFrame(() => {
          const scrollEl = getEditorScrollEl();
          if (scrollEl) {
            if (scrollListener) {
              scrollListener();
            }
            scrollEl.addEventListener('scroll', handleScroll, { passive: true });
            scrollListener = () => scrollEl.removeEventListener('scroll', handleScroll);
          }
        });
      });
    }
  });
  onMount(() => {
    setSlashCommandRenderer({
      onStart: (props) => {
        openMenu(props.items, props.command, props.decorationNode);
      },
      onUpdate: (props) => {
        updateItems(props.items);
        updateCommand(props.command, props.decorationNode);
      },
      onKeyDown: ({ event }) => {
        if (event.key === 'ArrowUp') {
          selectUp();
          return true;
        }
        if (event.key === 'ArrowDown') {
          selectDown();
          return true;
        }
        if (event.key === 'Enter') {
          executeSelected();
          return true;
        }
        if (event.key === 'Escape') {
          closeMenu();
          return true;
        }
        return false;
      },
      onExit: () => {
        closeMenu();
      },
    });

    setWikilinkRenderer({
      onStart: (props) => {
        openWikilinkMenu(props.items, props.command, props.decorationNode);
      },
      onUpdate: (props) => {
        updateWikilinkItems(props.items);
        updateWikilinkCommand(props.command, props.decorationNode);
      },
      onKeyDown: ({ event }) => {
        if (event.key === 'ArrowUp') {
          wikilinkSelectUp();
          return true;
        }
        if (event.key === 'ArrowDown') {
          wikilinkSelectDown();
          return true;
        }
        if (event.key === 'Enter') {
          wikilinkExecuteSelected();
          return true;
        }
        if (event.key === 'Escape') {
          closeWikilinkMenu();
          return true;
        }
        return false;
      },
      onExit: () => {
        closeWikilinkMenu();
      },
    });

    setWikilinkItemsCallback((query: string): WikilinkItem[] => {
      const tree = getTree();
      const allNotes = getAllNoteNames(tree);
      return filterNoteNames(allNotes, query);
    });

    document.addEventListener('keydown', handleKeydown);
    return () => {
      resetSlashCommandRenderer();
      resetWikilinkRenderer();
      resetWikilinkItemsCallback();
      document.removeEventListener('keydown', handleKeydown);
      if (scrollListener) {
        scrollListener();
        scrollListener = null;
      }
      if (editor) {
        editor.destroy();
      }
    };
  });
</script>

<div class="note-editor">
  <div class="note-editor__header">
    <span class="note-editor__path">{editingPath ?? selectedPath ?? ''}</span>
    <div class="note-editor__actions">
      {#if loading}
        <span class="note-editor__status note-editor__status--loading" aria-live="polite">Loading…</span>
      {:else if saveStatus === 'conflict'}
        <span class="note-editor__status note-editor__status--conflict" role="alert" aria-live="assertive" title={saveError}>⚠ Conflict</span>
        <button class="note-editor__btn note-editor__btn--overwrite" onclick={handleOverwrite} title="Force overwrite (ignore server changes)">
          Overwrite
        </button>
        <button class="note-editor__btn note-editor__btn--reload" onclick={handleReload} title="Reload from server (discard local changes)">
          Reload
        </button>
      {:else if saveStatus === 'saving'}
        <span class="note-editor__status note-editor__status--saving" aria-live="polite">Saving…</span>
      {:else if saveStatus === 'unsaved'}
        <span class="note-editor__status note-editor__status--unsaved" aria-live="polite">● Unsaved</span>
      {:else if saveStatus === 'saved'}
        <span class="note-editor__status note-editor__status--saved" aria-live="polite">✓ Saved</span>
      {:else}
        <span class="note-editor__modified">Modified {modifiedText}</span>
      {/if}
    </div>
  </div>

  {#if loading}
    <div class="note-editor__loading">
      <div class="note-editor__spinner"></div>
      <span>Loading note…</span>
    </div>
  {:else if viewerError}
    <div class="note-editor__error">
      {#if viewerError === 'Note not found'}
        <h2>Note not found</h2>
        <p>The note at <code>{selectedPath ?? 'unknown'}</code> could not be found.</p>
        <button class="note-editor__home-link" onclick={() => { setSelectedPath(null); navigateToRoot(); }}>Go back to notes</button>
      {:else}
        <h2>Error loading note</h2>
        <p>{viewerError}</p>
      {/if}
    </div>
  {:else if editor}
    <div class="note-editor__toolbar">
      <EditorToolbar {editor} banner={currentBanner} onSetBanner={handleSetBanner} />
      <TagsEditor />
    </div>
    <NoteBanner banner={currentBanner} workspaceRoot={workspaceRootForBanner} onSetBanner={handleSetBanner} />
    <div class="note-editor__content" onclick={handleEditorWikilinkClick}>
      <EditorContent {editor} />
    </div>
  {:else if selectedPath}
    <div class="note-editor__loading">
      <div class="note-editor__spinner"></div>
      <span>Preparing editor…</span>
    </div>
  {:else}
    <div class="note-editor__empty">
      <p>Select a note to start editing</p>
    </div>
  {/if}
  <SlashMenu />
  <WikilinkMenu />
  <ConfirmModal
    isOpen={getWikilinkCreateOpen()}
    title="Create Note?"
    message='Note "{getWikilinkTargetName()}" does not exist. Create it?'
    onConfirm={handleWikilinkConfirmCreate}
    onCancel={handleWikilinkCancelCreate}
    confirmLabel="Create"
  />
  <BannerImagePicker
    isOpen={bannerPromptOpen}
    currentBanner={getCurrentBanner()}
    workspaceRoot={workspaceRootForBanner}
    onSubmit={handleBannerPromptSubmit}
    onRemove={getCurrentBanner() ? handleRemoveBanner : undefined}
    onCancel={handleBannerPromptCancel}
  />
  <ConfirmModal
    isOpen={bannerRemoveConfirmOpen}
    title="Remove banner?"
    message="The banner image path will be removed from this note's frontmatter."
    onConfirm={handleRemoveBannerConfirm}
    onCancel={handleRemoveBannerCancel}
    confirmLabel="Remove"
    destructive={true}
  />
  <AttributesModal />
  <ImagePicker
    isOpen={getImagePickerOpen()}
    editor={editor}
    workspaceRoot={workspaceRootForBanner}
  />
  <ImageUploadIndicator />
  <PromptModal
    isOpen={getAIPromptOpen()}
    title={getAIPromptTitle()}
    message={getAIPromptMessage()}
    placeholder={getAIPromptPlaceholder()}
    submitLabel={getAIPromptSubmitLabel()}
    onSubmit={submitPromptModal}
    onCancel={cancelPromptModal}
  />
</div>

<style>
  .note-editor {
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
  }

  /* Header with path and save status */
  .note-editor__header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.5rem 1.5rem;
    border-bottom: 1px solid var(--color-border-primary, #e5e7eb);
    background: var(--color-surface-secondary, #f9fafb);
    flex-shrink: 0;
  }

  .note-editor__path {
    font-family: var(--font-mono);
    font-size: 0.8rem;
    color: var(--color-text-secondary, #6b7280);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .note-editor__actions {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-shrink: 0;
  }

  .note-editor__modified {
    font-size: 0.75rem;
    color: var(--color-text-tertiary, #9ca3af);
    white-space: nowrap;
  }

  /* Save status indicators */
  .note-editor__status {
    font-size: 0.75rem;
    white-space: nowrap;
    padding: 0.15rem 0.5rem;
    border-radius: var(--border-radius-sm);
  }

  .note-editor__status--loading {
    color: var(--color-text-secondary, #6b7280);
    background: var(--color-surface-tertiary, #f3f4f6);
  }

  .note-editor__status--saving {
    color: var(--color-interactive-hover, #2563eb);
    background: var(--color-interactive-subtle, #eff6ff);
  }

  .note-editor__status--saved {
    color: var(--color-success-text, #059669);
    background: var(--color-success-light, #ecfdf5);
  }

  .note-editor__status--unsaved {
    color: var(--color-warning, #d97706);
    background: var(--color-warning-light, #fffbeb);
  }

  .note-editor__status--conflict {
    color: var(--color-danger, #dc2626);
    background: var(--color-danger-light, #fef2f2);
  }

  /* Conflict resolution buttons */
  .note-editor__btn {
    padding: 0.2rem 0.5rem;
    border: 1px solid var(--color-border-secondary, #d1d5db);
    border-radius: var(--border-radius-sm);
    background: var(--color-surface-primary, #ffffff);
    color: var(--color-text-primary, #374151);
    font-size: 0.7rem;
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .note-editor__btn:hover {
    background: var(--color-surface-tertiary, #f3f4f6);
    border-color: var(--color-border-disabled, #9ca3af);
  }

  .note-editor__btn--overwrite {
    color: var(--color-danger, #dc2626);
    border-color: var(--color-border-danger, #fca5a5);
  }

  .note-editor__btn--overwrite:hover {
    background: var(--color-danger-light, #fef2f2);
  }

  .note-editor__btn--reload {
    color: var(--color-interactive-hover, #2563eb);
    border-color: var(--color-border-interactive, #93c5fd);
  }

  .note-editor__btn--reload:hover {
    background: var(--color-interactive-subtle, #eff6ff);
  }

  /* Toolbar area */
  .note-editor__toolbar {
    border-bottom: 1px solid var(--color-border-primary, #e5e7eb);
    background: var(--color-surface-secondary, #f9fafb);
    flex-shrink: 0;
  }

  /* Scrollable editor content */
  .note-editor__content {
    flex: 1;
    overflow-y: auto;
    padding: 1.5rem 2rem;
  }

  /* ProseMirror styles */
  .note-editor__content :global(.ProseMirror) {
    outline: none;
    min-height: 100%;
  }

  .note-editor__content :global(.ProseMirror p.is-editor-empty:first-child::before) {
    color: var(--color-text-placeholder, #adb5bd);
    content: attr(data-placeholder);
    float: left;
    pointer-events: none;
    height: 0;
  }

  /* Code blocks inside the editor — match the viewer's dark code-block look so
     fenced code (including ```dbquery) is visually distinct while editing. */
  .note-editor__content :global(.ProseMirror pre) {
    margin: 0 0 1em;
    padding: 0.85em 1em;
    border-radius: var(--border-radius-md);
    overflow-x: auto;
    background: var(--color-code-background, #282c34);
    color: var(--color-code-text, #1f2937);
    font-family: var(--font-mono);
    font-size: 0.875rem;
    line-height: 1.5;
  }

  .note-editor__content :global(.ProseMirror pre code) {
    padding: 0;
    background: none;
    color: inherit;
    font-size: inherit;
    font-family: inherit;
  }

  /* Inline code spans — light surface, monospace, accent color. */
  .note-editor__content :global(.ProseMirror code) {
    font-family: var(--font-mono);
    font-size: 0.875em;
    padding: 0.2em 0.4em;
    background: var(--color-surface-tertiary, #f3f4f6);
    border-radius: var(--border-radius-sm);
    color: var(--color-danger, #dc2626);
  }

  /* `pre code` wins over the inline-code rule above by virtue of being a more
     specific selector chain through .ProseMirror pre code, so no override
     needed — but keep the rules near each other for clarity. */

  /* Loading state */
  .note-editor__loading {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    flex: 1;
    color: var(--color-text-tertiary, #9ca3af);
    gap: 1rem;
  }

  .note-editor__spinner {
    width: 2rem;
    height: 2rem;
    border: 3px solid var(--color-spinner-border, #e5e7eb);
    border-top-color: var(--color-spinner-active, #3b82f6);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .note-editor__spinner {
      animation: none;
      border-top-color: var(--color-spinner-active, #3b82f6);
    }
  }

  /* Error state */
  .note-editor__error {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    flex: 1;
    color: var(--color-text-secondary, #6b7280);
    text-align: center;
    padding: 2rem;
  }

  .note-editor__error h2 {
    font-size: 1.25rem;
    color: var(--color-text-primary, #374151);
    margin-bottom: 0.5rem;
  }

  .note-editor__error code {
    font-family: var(--font-mono);
    font-size: 0.85rem;
    background: var(--color-surface-tertiary, #f3f4f6);
    padding: 0.15rem 0.4rem;
    border-radius: var(--border-radius-sm);
    color: var(--color-danger, #dc2626);
  }

  .note-editor__home-link {
    color: var(--color-interactive, #3b82f6);
    text-decoration: underline;
    cursor: pointer;
  }

  .note-editor__home-link:hover {
    color: var(--color-interactive-active, #1d4ed8);
  }

  /* Empty state */
  .note-editor__empty {
    display: flex;
    align-items: center;
    justify-content: center;
    flex: 1;
    color: var(--color-text-tertiary, #9ca3af);
    font-style: italic;
  }

  /* Wikilink styling in the editor */
  .note-editor__content :global(a.wikilink) {
    color: var(--color-primary, #6366f1);
    text-decoration: underline;
    cursor: pointer;
    background: var(--color-primary-ghost, rgba(99, 102, 241, 0.08));
    border-radius: var(--border-radius-sm);
    padding: 0 2px;
  }

  .note-editor__content :global(a.wikilink:hover) {
    color: var(--color-primary-medium, #4f46e5);
    background: var(--color-primary-ghost-hover, rgba(99, 102, 241, 0.15));
  }

  /* Table styling — ProseMirror tables rendered by TipTap.
     Core table styles live in theme.css (.note-editor__content :global(table), etc.).
     Only editor-specific overrides remain here. */
  .note-editor__content :global(.tableWrapper) {
    overflow-x: auto;
    margin-bottom: 1em;
  }

  .note-editor__content :global(table) {
    margin-bottom: 0;
  }
</style>

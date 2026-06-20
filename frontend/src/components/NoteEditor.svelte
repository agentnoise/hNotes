<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { EditorContent } from 'svelte-tiptap';
  // Highlight.js theme — matches the viewer so syntax-highlighted code blocks
  // (including ```dbquery`) are legible against the dark code-block background.
  import 'highlight.js/styles/atom-one-dark.css';
  import EditorToolbar from '@components/EditorToolbar.svelte';
  import NoteMasthead from '@components/NoteMasthead.svelte';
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
  import { setBannerPath, extractTags, setTagsInFrontmatter } from '@utils/frontmatter';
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
  import { createBannerModalHandlers } from '@hooks/useNoteBannerModals';
  import AlertTriangle from 'lucide-svelte/icons/alert-triangle';
  import Check from 'lucide-svelte/icons/check';
  /** Scroll event listener reference for cleanup */
  let scrollListener: (() => void) | null = null;

  // Banner modal state machine — the two flags below are mutated by
  // the handlers from `useNoteBannerModals`. The hook is a thin
  // factory; the runes stay here because Svelte 5 `$state` requires
  // a .svelte / .svelte.ts file.
  let bannerFlags = $state({ promptOpen: false, removeConfirmOpen: false });
  const bannerModals = createBannerModalHandlers({
    flags: bannerFlags,
    getContent: () => getEditorContent(),
    // setEditorContent with fromEditor=false — content already includes
    // frontmatter, so the store shouldn't re-prepend it.
    setContent: (next) => setEditorContent(next),
    setBannerInContent: setBannerPath,
  });
  const handleSetBanner = bannerModals.onSetBanner;
  const handleBannerPromptSubmit = bannerModals.onPromptSubmit;
  const handleBannerPromptCancel = bannerModals.onPromptCancel;
  const handleRemoveBanner = bannerModals.onRemoveBanner;
  const handleRemoveBannerConfirm = bannerModals.onRemoveConfirm;
  const handleRemoveBannerCancel = bannerModals.onRemoveCancel;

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

  /** Reactive mirror of `editor.isEmpty`. TipTap mutates its doc in place
   *  rather than reassigning, so `{#if editor.isEmpty}` in the template
   *  doesn't re-evaluate when the user types. This flag is updated from
   *  `handleContentChange` (the editor's onUpdate hook) and reset whenever
   *  a new note is loaded, which gives Svelte a real reactive source to
   *  drive the blank-state visibility. */
  let isEditorEmpty = $state(true);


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

  /** Display title for the masthead — leaf path with the extension
   *  stripped. Falls back to the empty string when no note is loaded so
   *  the masthead can guard rendering on it. */
  const mastheadTitle = $derived(deriveMastheadTitle(editingPath));

  /** Live note content (frontmatter + body) for word/tag derivation. */
  const mastheadContent = $derived(getEditorContent());

  function deriveMastheadTitle(path: string | null): string {
    if (!path) return '';
    const leaf = path.includes('/') ? path.substring(path.lastIndexOf('/') + 1) : path;
    return leaf.replace(/\.(md|hnotesdb|whiteboard|diagram|wnote)$/, '');
  }

  /** Add a tag to the current note's frontmatter. Duplicates are ignored
   *  (the masthead also filters, this is belt-and-suspenders). */
  function handleAddTag(tag: string): void {
    const current = extractTags(getEditorContent());
    if (current.includes(tag)) return;
    const next = setTagsInFrontmatter(getEditorContent(), [...current, tag]);
    setEditorContent(next);
  }

  /** Remove a tag from the current note's frontmatter. */
  function handleRemoveTag(tag: string): void {
    const current = extractTags(getEditorContent());
    const next = setTagsInFrontmatter(
      getEditorContent(),
      current.filter((t) => t !== tag),
    );
    setEditorContent(next);
  }

  /** Handle content changes from the editor — update the store (triggers auto-save)
   *  and save cursor position for non-scrolling edits.
   *  The markdown from TipTap is body-only (no frontmatter), so we pass fromEditor=true
   *  so the store re-prepends the stored frontmatter before saving. */
  function handleContentChange(markdown: string): void {
    setEditorContent(markdown, true);
    // Drive the blank-state visibility from the editor's own emptiness
    // check rather than the markdown string — TipTap considers a doc with
    // a single empty paragraph "empty", which the markdown serializer
    // would render as an empty string anyway, but going through the
    // editor keeps us aligned with what TipTap will show.
    if (editor) {
      isEditorEmpty = editor.isEmpty;
    }
    // Save cursor position on content change to handle non-scrolling edits.
    if (editingPath && editor && editor.state && editor.state.selection) {
      saveCursorPosition(editingPath, editor.state.selection.from);
    }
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
  // BEFORE switchNote() SYNCHRONOUSLY clears editingPath.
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
        const newEditor = createHnotesEditor(
          getBodyContent(),
          handleContentChange,
          resolveWikilinkClick,
        ) as Editor;
        editor = newEditor;
        // Seed the reactive flag from the just-loaded doc; opening a note
        // that already has content shouldn't flash the blank-state hint.
        isEditorEmpty = newEditor.isEmpty;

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
      <div class="note-editor__actions">
        {#if saveStatus === 'conflict'}
          <span class="note-editor__status note-editor__status--conflict" role="alert" aria-live="assertive" title={saveError}>
            <AlertTriangle size={12} strokeWidth={1.75} /> Conflict
          </span>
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
          <span class="note-editor__status note-editor__status--saved" aria-live="polite">
            <Check size={12} strokeWidth={2} /> Saved
          </span>
        {:else if modifiedText}
          <span class="note-editor__modified">Modified {modifiedText}</span>
        {/if}
      </div>
    </div>
    <NoteBanner banner={currentBanner} workspaceRoot={workspaceRootForBanner} onSetBanner={handleSetBanner} />
    <div class="note-editor__content">
      <!-- §11 capped reading measure (max-width 720px, generous top padding,
           centered). When the doc is empty the inviting blank-note state
           sits inside the same column. -->
      <div class="note-editor__measure">
        {#if mastheadTitle}
          <NoteMasthead
            title={mastheadTitle}
            updated={modified}
            content={mastheadContent}
            onAddTag={handleAddTag}
            onRemoveTag={handleRemoveTag}
          />
        {/if}
        <div class="note-editor__body">
          <EditorContent {editor} />
          {#if isEditorEmpty}
            <div class="note-editor__blank-state" aria-hidden="true">
              <span class="hint">Begin writing</span>
              <span class="caret" aria-hidden="true"></span>
            </div>
          {/if}
        </div>
      </div>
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
    isOpen={bannerFlags.promptOpen}
    currentBanner={getCurrentBanner()}
    workspaceRoot={workspaceRootForBanner}
    onSubmit={handleBannerPromptSubmit}
    onRemove={getCurrentBanner() ? handleRemoveBanner : undefined}
    onCancel={handleBannerPromptCancel}
  />
  <ConfirmModal
    isOpen={bannerFlags.removeConfirmOpen}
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

  .note-editor__actions {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-shrink: 0;
    margin-left: auto;
    padding-left: 0.5rem;
  }

  .note-editor__modified {
    font-size: 0.75rem;
    color: var(--color-text-tertiary);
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
    color: var(--color-text-secondary);
    background: var(--color-surface-tertiary);
  }

  .note-editor__status--saving {
    color: var(--color-interactive-hover);
    background: var(--color-interactive-subtle);
  }

  .note-editor__status--saved {
    color: var(--color-success-text);
    background: var(--color-success-light);
  }

  .note-editor__status--unsaved {
    color: var(--color-warning);
    background: var(--color-warning-light);
  }

  .note-editor__status--conflict {
    color: var(--color-danger);
    background: var(--color-danger-light);
  }

  /* Conflict resolution buttons */
  .note-editor__btn {
    padding: 0.2rem 0.5rem;
    border: 1px solid var(--color-border-secondary);
    border-radius: var(--border-radius-sm);
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    font-size: 0.7rem;
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .note-editor__btn:hover {
    background: var(--color-surface-tertiary);
    border-color: var(--color-border-disabled);
  }

  .note-editor__btn--overwrite {
    color: var(--color-danger);
    border-color: var(--color-border-danger);
  }

  .note-editor__btn--overwrite:hover {
    background: var(--color-danger-light);
  }

  .note-editor__btn--reload {
    color: var(--color-interactive-hover);
    border-color: var(--color-border-interactive);
  }

  .note-editor__btn--reload:hover {
    background: var(--color-interactive-subtle);
  }

  /* Toolbar area */
  .note-editor__toolbar {
    border-bottom: 1px solid var(--color-border-primary);
    background: var(--color-surface-secondary);
    flex-shrink: 0;
  }

  /* Scrollable editor content — the canvas owns the scroll; the measure
     column inside is the actual writing column. */
  .note-editor__content {
    flex: 1;
    overflow-y: auto;
  }

  /* Editorial reading measure (spec §5): 700px column, centered, generous
     top + bottom padding so the title sits in a calm field and the bottom
     of the doc never butts against the canvas edge. Body type is serif
     17/1.72 — comfortable for prose, not for code. */
  .note-editor__measure {
    max-width: 700px;
    margin: 0 auto;
    padding: 72px 40px 120px;
    position: relative;
    font-family: var(--font-read);
    font-size: 17px;
    line-height: 1.72;
    color: var(--color-text-primary);
  }

  /* ProseMirror styles */
  .note-editor__measure :global(.ProseMirror) {
    outline: none;
    min-height: 100%;
  }

  /* Doc title: serif 46/1.1, weight 500, tight tracking. */
  .note-editor__measure :global(.ProseMirror h1) {
    font-family: var(--font-read);
    font-size: 46px;
    line-height: 1.1;
    font-weight: 500;
    letter-spacing: -0.018em;
    color: var(--color-text-heading);
    margin: 0 0 0.5em;
  }

  /* Section heading: serif 25/1.28, weight 600 — no underline rule. */
  .note-editor__measure :global(.ProseMirror h2) {
    font-family: var(--font-read);
    font-size: 25px;
    line-height: 1.28;
    font-weight: 600;
    letter-spacing: -0.01em;
    color: var(--color-text-heading);
    margin: 34px 0 14px;
  }

  /* Body paragraphs read better with text-wrap:pretty (rebalances the last
     line). Bold gets the heading color to mirror the editorial mockup. */
  .note-editor__measure :global(.ProseMirror p) {
    margin: 0 0 20px;
    text-wrap: pretty;
  }
  .note-editor__measure :global(.ProseMirror strong) {
    color: var(--color-text-heading);
    font-weight: 600;
  }

  /* Links: brand-color text with a quiet 40%-opacity underline. The
     color-mix gives us a per-theme tinted underline that pairs with the
     link color without needing a separate token. */
  .note-editor__measure :global(.ProseMirror a) {
    cursor: pointer;
    color: var(--color-text-link);
    text-decoration: none;
    border-bottom: 1px solid color-mix(in oklab, var(--color-text-link) 40%, transparent);
    transition: border-color 0.15s ease;
  }
  .note-editor__measure :global(.ProseMirror a:hover) {
    border-bottom-color: var(--color-text-link);
  }

  /* Editorial blockquote: 2px brand-accent bar + italic serif. */
  .note-editor__measure :global(.ProseMirror blockquote) {
    margin: 0 0 22px;
    padding: 4px 0 4px 20px;
    border-left: 2px solid var(--color-interactive);
    color: var(--color-text-secondary);
    font-style: italic;
    font-size: 16.5px;
    line-height: 1.66;
    background: none;
  }
  .note-editor__measure :global(.ProseMirror blockquote p) {
    margin-bottom: 0;
  }

  /* Task list (checklist): TipTap renders ul[data-type=taskList] /
     li[data-type=taskItem][data-checked=true|false]. Style the box itself
     (an <input type=checkbox>) and recolor the label when done. */
  .note-editor__measure :global(.ProseMirror ul[data-type='taskList']) {
    list-style: none;
    padding: 0;
    margin: 0 0 22px;
  }
  .note-editor__measure :global(.ProseMirror ul[data-type='taskList'] li) {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    margin-bottom: 10px;
  }
  .note-editor__measure :global(.ProseMirror ul[data-type='taskList'] li > label) {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
    margin-top: 4px;
  }
  .note-editor__measure :global(.ProseMirror ul[data-type='taskList'] input[type='checkbox']) {
    appearance: none;
    width: 18px;
    height: 18px;
    border-radius: 5px;
    border: 1.5px solid var(--color-border-secondary);
    background: transparent;
    margin: 0;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: background 0.12s ease, border-color 0.12s ease;
  }
  .note-editor__measure :global(.ProseMirror ul[data-type='taskList'] input[type='checkbox']:checked) {
    background: var(--color-interactive);
    border-color: var(--color-interactive);
    /* Lucide-equivalent check glyph baked into the SVG so we don't have to
       mount a component into a contenteditable node. */
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M20 6 9 17l-5-5'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: center;
    background-size: 12px 12px;
  }
  .note-editor__measure :global(.ProseMirror ul[data-type='taskList'] li[data-checked='true'] > div p) {
    color: var(--color-text-tertiary);
    text-decoration: line-through;
  }

  /* Images render at the full measure with the editorial 8px radius. */
  .note-editor__measure :global(.ProseMirror img) {
    max-width: 100%;
    height: auto;
    border-radius: 8px;
  }

  .note-editor__measure :global(.ProseMirror p.is-editor-empty:first-child::before) {
    color: var(--color-text-placeholder);
    content: attr(data-placeholder);
    float: left;
    pointer-events: none;
    height: 0;
  }

  /* Code blocks inside the editor — match the viewer's dark code-block look so
     fenced code (including ```dbquery) is visually distinct while editing. */
  .note-editor__measure :global(.ProseMirror pre) {
    margin: 0 0 1em;
    padding: 0.85em 1em;
    border-radius: var(--border-radius-md);
    overflow-x: auto;
    background: var(--color-code-background);
    color: var(--color-code-text);
    font-family: var(--font-mono);
    font-size: 0.875rem;
    line-height: 1.5;
  }

  .note-editor__measure :global(.ProseMirror pre code) {
    padding: 0;
    background: none;
    color: inherit;
    font-size: inherit;
    font-family: inherit;
  }

  /* Inline code spans — light surface, monospace, accent color. */
  .note-editor__measure :global(.ProseMirror code) {
    font-family: var(--font-mono);
    font-size: 0.875em;
    padding: 0.2em 0.4em;
    background: var(--color-surface-tertiary);
    border-radius: var(--border-radius-sm);
    color: var(--color-danger);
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
    color: var(--color-text-tertiary);
    gap: 1rem;
  }

  .note-editor__spinner {
    width: 2rem;
    height: 2rem;
    border: 3px solid var(--color-spinner-border);
    border-top-color: var(--color-spinner-active);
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
      border-top-color: var(--color-spinner-active);
    }
  }

  /* Error state */
  .note-editor__error {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    flex: 1;
    color: var(--color-text-secondary);
    text-align: center;
    padding: 2rem;
  }

  .note-editor__error h2 {
    font-size: 1.25rem;
    color: var(--color-text-primary);
    margin-bottom: 0.5rem;
  }

  .note-editor__error code {
    font-family: var(--font-mono);
    font-size: 0.85rem;
    background: var(--color-surface-tertiary);
    padding: 0.15rem 0.4rem;
    border-radius: var(--border-radius-sm);
    color: var(--color-danger);
  }

  .note-editor__home-link {
    color: var(--color-interactive);
    text-decoration: underline;
    cursor: pointer;
  }

  .note-editor__home-link:hover {
    color: var(--color-interactive-active);
  }

  /* Empty state */
  .note-editor__empty {
    display: flex;
    align-items: center;
    justify-content: center;
    flex: 1;
    color: var(--color-text-tertiary);
    font-style: italic;
  }

  /* Wikilink styling in the editor */
  .note-editor__measure :global(a.wikilink) {
    color: var(--color-primary);
    text-decoration: underline;
    cursor: pointer;
    background: var(--color-primary-ghost);
    border-radius: var(--border-radius-sm);
    padding: 0 2px;
  }

  .note-editor__measure :global(a.wikilink:hover) {
    color: var(--color-primary-medium);
    background: var(--color-primary-ghost-hover);
  }

  /* Table styling — ProseMirror tables rendered by TipTap.
     Core table styles live in theme.css (.note-editor__content :global(table), etc.).
     Only editor-specific overrides remain here. */
  .note-editor__measure :global(.tableWrapper) {
    overflow-x: auto;
    margin-bottom: 1em;
  }

  .note-editor__measure :global(table) {
    margin-bottom: 0;
  }

  /* Body wrap — owns the position context for the blank-state hint so
     the hint sits at the start of the writing column (right after the
     masthead's hairline rule), not at the top of the whole measure. */
  .note-editor__body {
    position: relative;
  }

  /* Editorial blank-note hint (spec §5): one serif line, "Begin writing"
     in tertiary text, with a blinking brand-accent caret next to it.
     pointer-events:none so the user can click "through" the hint into the
     empty paragraph below. */
  .note-editor__blank-state {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    font-family: var(--font-read);
    font-size: 17px;
    line-height: 1.72;
    color: var(--color-text-tertiary);
    pointer-events: none;
  }

  .note-editor__blank-state .caret {
    display: inline-block;
    width: 2px;
    height: 1.1em;
    background: var(--color-interactive);
    animation: editor-caret-blink 1.1s steps(1) infinite;
    vertical-align: text-bottom;
  }

  @keyframes editor-caret-blink {
    0%, 49% { opacity: 1; }
    50%, 100% { opacity: 0; }
  }

  @media (prefers-reduced-motion: reduce) {
    .note-editor__blank-state .caret {
      animation: none;
    }
  }

</style>

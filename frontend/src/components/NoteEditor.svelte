<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { EditorContent } from 'svelte-tiptap';
  // Highlight.js theme — matches the viewer so syntax-highlighted code blocks
  // (including ```dbquery`) are legible against the dark code-block background.
  import 'highlight.js/styles/atom-one-dark.css';
  import EditorToolbar from '@components/EditorToolbar.svelte';
  import NoteMasthead from '@components/NoteMasthead.svelte';
  import IncomingLinksPanel from '@components/IncomingLinksPanel.svelte';
  import RelatedNotesPanel from '@components/RelatedNotesPanel.svelte';
  import FolderOverviewPanel from '@components/FolderOverviewPanel.svelte';
  import { openGitHistory, getRestoreSignal } from '@stores/gitHistoryModal.svelte';
  import SlashMenu from '@components/SlashMenu.svelte';
  import SlashInsertMenu from '@components/notebook/SlashInsertMenu.svelte';
  import WritingTools from '@components/notebook/WritingTools.svelte';
  import { isNotebookLayout } from '@stores/layout.svelte';
  import { getBannerAction, setBannerAction, staysInList } from '@stores/notebook.svelte';
  import { trackFocus, trackOutline } from '@stores/noteOutline.svelte';
  import MarginAsk from '@components/notebook/MarginAsk.svelte';
  import { getIsConfigured as isAiConfigured } from '@stores/aiConfig.svelte';
  import { layOutMargin, type Margin } from '@utils/marginLayout';
  import { bestMatch, INSERT_KEYS, insertColumns, insertItems, stepInGrid, type InsertItem } from '@utils/insertMenu';
  import WikilinkMenu from '@components/WikilinkMenu.svelte';
  import ConfirmModal from '@components/ConfirmModal.svelte';
  import PromptModal from '@components/PromptModal.svelte';
  import BannerImagePicker from '@components/BannerImagePicker.svelte';
  import NoteBanner from '@components/NoteBanner.svelte';
  import AttributesModal from '@components/AttributesModal.svelte';
  import ImagePicker from '@components/ImagePicker.svelte';
  import { getIsOpen as getImagePickerOpen } from '@stores/imagePicker.svelte';
  import ImageUploadIndicator from '@components/ImageUploadIndicator.svelte';
  import { setBannerPath, extractTags, setTagsInFrontmatter, setFrontmatterKey, removeFrontmatterKey, findFrontmatterBounds } from '@utils/frontmatter';
  import { frontmatterLineCount as fmLineCount, lineToEditorPos } from '@utils/lineScroll';
  import { isDropCapEnabled } from '@stores/editorPrefs.svelte';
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
  import { setEditorSelectionText, clearEditorSelectionText } from '@stores/editorSelection.svelte';
  import type { Editor } from 'svelte-tiptap';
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
    getItems as getSlashItems,
    getSelectedIndex as getSlashIndex,
    setSelectedIndex as setSlashIndex,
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
  import { consumePendingScroll, getPendingScroll } from '@stores/pendingScroll.svelte';
  import { getTree } from '@stores/fileTree.svelte';
  import { overviewDisplayName, overviewFolderOf } from '@utils/overviewNote';
  import { isPinned, togglePin } from '@stores/pins.svelte';
  import { getAllNoteNames, filterNoteNames } from '@utils/wikilinkResolver';
  import { getIsOpen as getWikilinkCreateOpen, getTargetName as getWikilinkTargetName, resolveWikilinkClick, handleConfirmCreate as handleWikilinkConfirmCreate, handleCancelCreate as handleWikilinkCancelCreate } from '@stores/wikilinkCreate.svelte';
  import { getIsOpen as getAIPromptOpen, getTitle as getAIPromptTitle, getMessage as getAIPromptMessage, getPlaceholder as getAIPromptPlaceholder, getSubmitLabel as getAIPromptSubmitLabel, submitPromptModal, cancelPromptModal } from '@stores/aiPromptModal.svelte';
  import { createBannerModalHandlers } from '@hooks/useNoteBannerModals';
  import { setLogEditor, clearLogEditor } from '@stores/logToProject.svelte';
  import { trackOpenNote } from '@utils/openNotes';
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

  /** Count the lines a YAML frontmatter block occupies in the full note
   *  content (0 when there is no frontmatter). The closing `---` line is
   *  included; the blank line after it is not. Used to convert a source-file
   *  1-based line number (as stored by the §53 task extractor) into a body
   *  line number the editor can map to a ProseMirror position. */
  function frontmatterLineCount(content: string): number {
    const bounds = findFrontmatterBounds(content);
    if (!bounds) return 0;
    // Slice through the closing `---` (afterClose), not past the trailing
    // newline (bodyStart) — robust to a missing trailing newline, which the
    // §53 task extractor counts as a line regardless.
    return fmLineCount(content.slice(0, bounds.afterClose));
  }

  /** Map a 1-based source-file line number to a ProseMirror document position
   *  in the editor's body-only doc. Walks top-level block nodes, collecting
   *  each block's rendered text and nodeSize, then delegates to the pure
   *  `lineToEditorPos` in @utils/lineScroll. Returns null when the line
   *  can't be placed. */
  function mapLineToEditorPos(editor: Editor, sourceLine: number, fullContent: string): number | null {
    const fmLines = frontmatterLineCount(fullContent);
    const blocks: { text: string; nodeSize: number }[] = [];
    editor.state.doc.forEach((child, _offset) => {
      blocks.push({
        text: child.textBetween(0, child.content.size, '\n'),
        nodeSize: child.nodeSize,
      });
    });
    return lineToEditorPos(sourceLine, fmLines, blocks, editor.state.doc.content.size);
  }

  /** Set when this component starts unmounting: its cleanup has recorded
   *  the caret and scroll, and effects still running during teardown must
   *  not overwrite them with a half-torn-down editor's state. */
  let unmounting = false;

  /** Whether the current editor's caret has been placed (restored, or put on
   *  a "go to source" line). Until then it sits at the start of the note and
   *  is not worth remembering. A tab switch mounts this component while the
   *  selection still names the previous note, so it briefly builds an editor
   *  for that note; without this flag, the selection-change effect would
   *  save that editor's start-of-note caret over the real one. */
  let caretPlaced = false;

  /** Save scroll and cursor position for the current note to the router store.
   *  Called continuously via scroll event listener so positions are always up-to-date. */
  function handleScroll(): void {
    const path = editingPath;
    if (path) {
      const scrollEl = getEditorScrollEl();
      if (scrollEl) {
        saveScrollPosition(path, scrollEl.scrollTop);
      }
      if (editor && caretPlaced && !unmounting && editor.state && editor.state.selection) {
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

  /** Display title for the masthead — leaf path with the extension
   *  stripped. Falls back to the empty string when no note is loaded so
   *  the masthead can guard rendering on it. */
  const mastheadTitle = $derived(deriveMastheadTitle(editingPath));

  /** Red kicker above the title — the parent folder path for context
   *  (spec §6). Empty string when the note is at the workspace root. */
  const mastheadKicker = $derived(deriveMastheadKicker(editingPath));

  /** The margin beside the text (Notebook layout). */
  let margin = $state.raw<Margin | null>(null);

  /** The folder this note is the overview of (live stats drawn above it), else null. */
  const overviewFolder = $derived(editingPath ? overviewFolderOf(editingPath) : null);

  /** Live note content (frontmatter + body) for word/tag derivation. */
  const mastheadContent = $derived(getEditorContent());

  function deriveMastheadTitle(path: string | null): string {
    if (!path) return '';
    // A folder's overview note is the folder's page: titled with its name.
    const folderName = overviewDisplayName(path);
    if (folderName !== null) return folderName;
    const leaf = path.includes('/') ? path.substring(path.lastIndexOf('/') + 1) : path;
    return leaf.replace(/\.(md|hnotesdb|whiteboard|wnote)$/, '');
  }

  /** Derive the kicker (parent folder path) for the masthead. */
  function deriveMastheadKicker(path: string | null): string {
    if (!path) return '';
    // For an overview note the kicker is the folder's parent, not the folder.
    const folder = overviewFolderOf(path);
    if (folder !== null) path = folder;
    if (!path.includes('/')) return '';
    const parent = path.substring(0, path.lastIndexOf('/'));
    return parent || '';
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

  /** Set (create or update) a frontmatter attribute from the masthead's
   *  inline editor. Mirrors the tag handlers — write through frontmatter and
   *  push the result back into the editor store (triggers auto-save). */
  function handleSetAttribute(key: string, value: string): void {
    setEditorContent(setFrontmatterKey(getEditorContent(), key, value));
  }

  /** Remove a frontmatter attribute by key. */
  function handleRemoveAttribute(key: string): void {
    setEditorContent(removeFrontmatterKey(getEditorContent(), key));
  }

  /** Handle content changes from the editor — update the store (triggers auto-save)
   *  and save cursor position for non-scrolling edits.
   *  The markdown from TipTap is body-only (no frontmatter), so we pass fromEditor=true
   *  so the store re-prepends the stored frontmatter before saving. */
  function handleContentChange(markdown: string): void {
    setEditorContent(markdown, true);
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

  // §62: after a git restore of the currently-open note, reload it from disk so
  // the editor shows the restored content (and doesn't clobber it via autosave).
  let lastRestoreNonce = 0;
  $effect(() => {
    const signal = getRestoreSignal();
    if (!signal || signal.nonce === lastRestoreNonce) return;
    lastRestoreNonce = signal.nonce;
    if (signal.path === untrack(() => editingPath)) {
      void handleReload();
    }
  });

  // Something else may add to the open note (a slip kept in today's note).
  $effect(() => {
    if (!editingPath) return;
    return trackOpenNote(editingPath, {
      flush: flushAutoSave,
      reload: async () => {
        if (getSaveStatus() === 'saved') await handleReload();
      },
    });
  });

  // When the selected note changes, save cursor position for the current note
  // BEFORE switchNote() SYNCHRONOUSLY clears editingPath.
  $effect(() => {
    const path = selectedPath;

    if (path && path !== previousPath) {
      if (previousPath !== null) {
        untrack(() => {
          // Save cursor BEFORE switchNote clears editingPath
          if (editor && caretPlaced && !unmounting && editingPath && editor.state && editor.state.selection) {
            saveCursorPosition(editingPath, editor.state.selection.from);
          }
          switchNote();
        });
      }
      previousPath = path;
    } else if (!path && previousPath !== null) {
      untrack(() => {
        // Save cursor BEFORE switchNote clears editingPath
        if (editor && caretPlaced && !unmounting && editingPath && editor.state && editor.state.selection) {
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
        clearLogEditor(editor);
        editor.destroy();
        editor = null;
        clearEditorSelectionText();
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
          setEditorSelectionText,
          // A folder's page: its own text sits under the live stats.
          { placeholder: overviewFolderOf(path) !== null ? 'Notes about this folder' : undefined },
        ) as Editor;
        editor = newEditor;
        caretPlaced = false;
        // §76 "Log to project…" works on the last editor focused.
        setLogEditor(newEditor, path);
        newEditor.on('focus', () => setLogEditor(newEditor, path));

        // Focus the editor, restore cursor position, then restore scroll position.
        // Order matters: focus() → setTextSelection() → scrollTop
        // scrollTop must be LAST to override any scroll from cursor positioning.
        // Both frame callbacks bail if this editor was already replaced or
        // destroyed (a quick note switch, e.g. the restored tab then a deep
        // link): touching a destroyed editor throws ("reading 'commands'") or
        // dispatches against a stale state ("mismatched transaction").
        const isStale = (): boolean => newEditor.isDestroyed || editor !== newEditor;
        requestAnimationFrame(() => {
          if (isStale()) return;
          // ProseMirror's view.focus(), not TipTap's focus command: on iOS and
          // Android that command focuses the DOM synchronously, whose focus
          // event dispatches first and leaves the command's own transaction
          // stale ("Applying a mismatched transaction"; TipTap 3.27).
          if (!staysInList(path)) newEditor.view.focus();
          // §53 Phase 2a-bis: a pending "go to source" click (from QueryEmbed)
          // takes precedence over the saved cursor — place the cursor on the
          // target line and scroll it into view. The pending target is
          // one-shot and path-scoped, so a stale entry can't hijack a
          // different note.
          const pendingLine = consumePendingScroll(path);
          if (pendingLine !== undefined) {
            const targetPos = mapLineToEditorPos(newEditor, pendingLine, getContent());
            if (targetPos !== null && targetPos >= 0) {
              const docSize = newEditor.state.doc.content.size;
              const clamped = Math.min(targetPos, docSize - 1);
              // Chain setTextSelection → scrollIntoView so ProseMirror scrolls
              // to the NEW selection (the target line). setTextSelection alone
              // doesn't scroll; focus() scrolls to the pre-jump position, and
              // there's no DOM class on a text selection to query for. The
              // scrollIntoView command dispatches a transaction flagged for
              // the view to scroll the current selection into view.
              newEditor.chain().setTextSelection(clamped).scrollIntoView().run();
            }
          } else {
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
          }
          caretPlaced = true;
        });

        // Set up continuous scroll + cursor position saving via event listener.
        requestAnimationFrame(() => {
          if (isStale()) return;
          const scrollEl = getEditorScrollEl();
          if (scrollEl) {
            if (scrollListener) {
              scrollListener();
            }
            scrollEl.addEventListener('scroll', handleScroll, { passive: true });
            const stopFocus = trackFocus(newEditor);
            const stopOutline = isNotebookLayout() ? trackOutline(path, newEditor, scrollEl) : null;
            const measure = scrollEl.querySelector<HTMLElement>('.note-editor__measure');
            const laidOut = isNotebookLayout() && measure ? layOutMargin(newEditor, scrollEl, measure) : null;
            margin = laidOut;
            scrollListener = () => {
              scrollEl.removeEventListener('scroll', handleScroll);
              stopFocus();
              stopOutline?.();
              laidOut?.stop();
              if (margin === laidOut) margin = null;
            };
          }
        });
      });
    }
  });

  // §53 Phase 2a-bis: same-tab re-click path. When a query row is clicked for
  // the note that's ALREADY active, openTab() is a no-op, the editor-creation
  // effect above doesn't re-fire, and the pending scroll would otherwise leak
  // (firing unexpectedly the next time this note is loaded fresh). This effect
  // watches the pending-scroll store + the active editingPath: when the
  // pending target matches the note already mounted in the live editor, it
  // consumes the entry and scrolls the existing editor to the target line.
  $effect(() => {
    const pending = getPendingScroll();
    const path = editingPath;
    const ed = editor;
    if (!pending || !path || !ed) return;
    if (pending.path !== path) return;
    untrack(() => {
      const line = consumePendingScroll(path);
      if (line === undefined) return;
      const targetPos = mapLineToEditorPos(ed, line, getContent());
      if (targetPos === null || targetPos < 0) return;
      const docSize = ed.state.doc.content.size;
      const clamped = Math.min(targetPos, docSize - 1);
      ed.chain().focus().setTextSelection(clamped).scrollIntoView().run();
    });
  });
  onMount(() => {
    setSlashCommandRenderer({
      onStart: (props) => {
        openMenu(isNotebookLayout() ? insertItems(props.query ?? '') : props.items, props.command, props.decorationNode);
      },
      onUpdate: (props) => {
        if (isNotebookLayout()) {
          const query = props.query ?? '';
          const items = insertItems(query);
          updateItems(items);
          setSlashIndex(bestMatch(items, query));
        } else {
          updateItems(props.items);
        }
        updateCommand(props.command, props.decorationNode);
      },
      onKeyDown: ({ event }) => {
        if (isNotebookLayout() && INSERT_KEYS.includes(event.key)) {
          setSlashIndex(stepInGrid(getSlashItems() as InsertItem[], insertColumns(), getSlashIndex(), event.key));
          return true;
        }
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
    setBannerAction(handleSetBanner);
    return () => {
      if (getBannerAction() === handleSetBanner) setBannerAction(null);
      // AppRouter remounts this component per tab ({#key activeTab}), so a
      // note switch usually ends here rather than in the selectedPath effect
      // above. Do what that effect does: remember where the caret and scroll
      // were, and save edits still waiting for the autosave timer (the next
      // note's startEditing would otherwise cancel them).
      const leaving = untrack(() => editingPath);
      if (leaving && editor && caretPlaced && !editor.isDestroyed && !unmounting) {
        saveCursorPosition(leaving, editor.state.selection.from);
        const scrollEl = getEditorScrollEl();
        if (scrollEl) saveScrollPosition(leaving, scrollEl.scrollTop);
      }
      unmounting = true;
      if (leaving) void switchNote();
      resetSlashCommandRenderer();
      resetWikilinkRenderer();
      resetWikilinkItemsCallback();
      document.removeEventListener('keydown', handleKeydown);
      if (scrollListener) {
        scrollListener();
        scrollListener = null;
      }
      if (editor) {
        clearLogEditor(editor);
        editor.destroy();
        clearEditorSelectionText();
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
    {#if !isNotebookLayout()}
      <EditorToolbar
        {editor}
        banner={currentBanner}
        onSetBanner={handleSetBanner}
        {saveStatus}
        {saveError}
        onOverwrite={handleOverwrite}
        onReload={handleReload}
      />
    {:else if saveStatus === 'conflict'}
      <div class="note-editor__conflict" role="alert">
        <p>This note was changed somewhere else since you opened it.</p>
        <button type="button" onclick={handleOverwrite}>Keep what's here</button>
        <button type="button" onclick={handleReload}>Load the other one</button>
      </div>
    {/if}
    <NoteBanner banner={currentBanner} workspaceRoot={workspaceRootForBanner} onSetBanner={handleSetBanner} />
    <div class="note-editor__content">
      <!-- §11 capped reading measure (max-width 720px, generous top padding,
           centered). When the doc is empty the inviting blank-note state
           sits inside the same column. -->
      <div class="note-editor__measure" class:drop-cap={isDropCapEnabled()}>
        {#if mastheadTitle}
          <NoteMasthead
            title={mastheadTitle}
            kicker={mastheadKicker}
            updated={modified}
            content={mastheadContent}
            onAddTag={handleAddTag}
            onRemoveTag={handleRemoveTag}
            onSetAttribute={handleSetAttribute}
            onRemoveAttribute={handleRemoveAttribute}
            freezable
            onShowHistory={editingPath ? () => openGitHistory(editingPath) : undefined}
            pinned={editingPath ? isPinned(editingPath) : false}
            onTogglePin={editingPath ? () => togglePin(editingPath) : undefined}
          />
        {/if}
        {#if overviewFolder !== null}
          <FolderOverviewPanel folder={overviewFolder} />
        {/if}
        <EditorContent {editor} />
        {#if margin && editingPath && overviewFolder === null && isAiConfigured()}
          {#key margin}<MarginAsk {editor} note={editingPath} {margin} />{/key}
        {/if}
        {#if editingPath}
          <IncomingLinksPanel path={editingPath} />
          <RelatedNotesPanel path={editingPath} />
        {/if}
      </div>
    </div>
    {#if isNotebookLayout()}
      {#key editor}<WritingTools {editor} />{/key}
    {/if}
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
  {#if isNotebookLayout()}<SlashInsertMenu />{:else}<SlashMenu />{/if}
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

  .note-editor__conflict {
    flex: none;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin: 0 28px 8px;
    padding: 10px 14px;
    border-radius: 6px;
    background: var(--color-danger-light);
  }

  .note-editor__conflict p {
    flex: 1 1 240px;
    margin: 0;
  }

  .note-editor__conflict button {
    min-height: 36px;
    padding: 5px 13px;
    border: 1px solid currentColor;
    border-radius: 6px;
    background: none;
    color: inherit;
    font-size: 15px;
    font-weight: 700;
    cursor: pointer;
  }

  /* Scrollable editor content — the canvas owns the scroll; the measure
     column inside is the actual writing column. */
  .note-editor__content {
    flex: 1;
    overflow-y: auto;
  }

  /* Almanac reading measure (spec §6): 720px column, centered,
     padding 54px 40px 80px. Body type is serif 17/1.66. */
  .note-editor__measure {
    max-width: 720px;
    margin: 0 auto;
    padding: 54px 40px 80px;
    position: relative;
    /* Long URLs / unbroken strings must wrap, not widen the page. */
    overflow-wrap: break-word;
    font-family: var(--font-read);
    font-size: 17px;
    line-height: 1.66;
    color: var(--color-text-primary);
  }

  /* Phone width (matches compactLayout's COMPACT_MEDIA_QUERY). */
  @media (max-width: 768px) {
    .note-editor__measure {
      padding: 28px 18px 64px;
    }

  }

  /* Tables render without a .tableWrapper here, so make the table its own
     horizontal scroll box: a wide table scrolls, the page doesn't.
     TipTap's table view sets an inline `min-width` (the sum of the column
     widths), and min-width beats max-width, so it has to be overridden
     with !important to let max-width cap the box. */
  .note-editor__measure :global(.ProseMirror table) {
    display: block;
    width: max-content;
    max-width: 100%;
    min-width: 0 !important;
    overflow-x: auto;
  }

  /* Long URLs and other unbroken strings wrap inside their cell. The
     measure's `overflow-wrap: break-word` doesn't lower a cell's minimum
     width, so a URL used to stretch the table past the column; `anywhere`
     does. Ordinary words still wrap at spaces. */
  .note-editor__measure :global(.ProseMirror td),
  .note-editor__measure :global(.ProseMirror th) {
    overflow-wrap: anywhere;
  }

  /* ProseMirror styles */
  .note-editor__measure :global(.ProseMirror) {
    outline: none;
    min-height: 100%;
    caret-color: var(--color-interactive);
  }

  /* Doc title rendered by NoteMasthead; ProseMirror h1 is a fallback. */
  .note-editor__measure :global(.ProseMirror h1) {
    font-family: var(--font-disp);
    font-size: 48px;
    line-height: 1.03;
    font-weight: 600;
    letter-spacing: -0.018em;
    color: var(--color-text-heading);
    margin: 0 0 16px;
    max-width: 18ch;
  }

  /* Section heading: ui small-caps 13/.2em with a bottom 1px hair rule
     (spec §6 `.prose h2`). */
  .note-editor__measure :global(.ProseMirror h2) {
    font-family: var(--font-ui);
    font-size: 13px;
    font-weight: 700;
    letter-spacing: 0.2em;
    text-transform: uppercase;
    line-height: 1.3;
    color: var(--color-text-primary);
    margin: 30px 0 12px;
    padding-bottom: 7px;
    border-bottom: 1px solid var(--color-border-primary);
  }

  .note-editor__measure :global(.ProseMirror h3) {
    font-family: var(--font-ui);
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--color-text-heading);
    margin: 24px 0 8px;
  }

  /* Body paragraphs — 17/1.66, text-wrap:pretty. Drop cap on the lead
     paragraph only (spec §6). The `>` keeps it to a top-level paragraph
     (never a `<p>` nested in a list item, table cell or task); `:first-of-type`
     targets the first such paragraph. */
  .note-editor__measure :global(.ProseMirror p) {
    margin: 0 0 18px;
    text-wrap: pretty;
  }
  .note-editor__measure.drop-cap :global(.ProseMirror > p.lead:first-letter),
  .note-editor__measure.drop-cap :global(.ProseMirror > p:first-of-type:first-letter) {
    font-family: var(--font-disp);
    font-weight: 600;
    float: left;
    font-size: 62px;
    line-height: 0.74;
    padding: 6px 9px 0 0;
    color: var(--color-interactive);
  }
  .note-editor__measure :global(.ProseMirror strong) {
    color: var(--color-text-heading);
    font-weight: 700;
  }

  /* Links: accent red text + 45%-opacity red border-bottom (spec §6). */
  .note-editor__measure :global(.ProseMirror a) {
    cursor: pointer;
    color: var(--color-interactive);
    text-decoration: none;
    border-bottom: 1px solid color-mix(in oklab, var(--color-interactive) 45%, transparent);
    transition: border-color 0.15s ease;
  }
  .note-editor__measure :global(.ProseMirror a:hover) {
    border-bottom-color: var(--color-interactive);
  }

  /* Blockquote: top 2px red rule + bottom 1px strong rule, Newsreader
     italic 20 (spec §6). */
  .note-editor__measure :global(.ProseMirror blockquote) {
    margin: 0 0 18px;
    padding: 14px 0;
    border-top: 2px solid var(--color-interactive);
    border-bottom: 1px solid var(--color-interactive);
    border-left: none;
    color: var(--color-text-primary);
    font-family: var(--font-disp);
    font-style: italic;
    font-size: 20px;
    line-height: 1.34;
    background: none;
  }
  .note-editor__measure :global(.ProseMirror blockquote p) {
    margin: 0;
  }

  /* Task list (checklist): 18px square box, 1.5px secondary-ink border,
     no radius. Done → filled red + check glyph in paper color (spec §6). */
  .note-editor__measure :global(.ProseMirror ul[data-type='taskList']) {
    list-style: none;
    padding: 0;
    margin: 0 0 18px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .note-editor__measure :global(.ProseMirror ul[data-type='taskList'] li) {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 0;
    font-size: 16.5px;
  }
  .note-editor__measure :global(.ProseMirror ul[data-type='taskList'] li > label) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    margin-top: 0;
  }
  /* Zero the paragraph's default 18px bottom margin inside task items — it
     otherwise inflates the content box, so `align-items: center` seats the
     checkbox low and the text reads too high. Row spacing comes from the
     list's `gap`, so nothing collapses. */
  .note-editor__measure :global(.ProseMirror ul[data-type='taskList'] li > div) {
    margin: 0;
  }
  .note-editor__measure :global(.ProseMirror ul[data-type='taskList'] li > div p) {
    margin: 0;
  }
  .note-editor__measure :global(.ProseMirror ul[data-type='taskList'] input[type='checkbox']) {
    appearance: none;
    width: 18px;
    height: 18px;
    border-radius: 0;
    border: 1.5px solid var(--color-text-secondary);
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
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M20 6 9 17l-5-5'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: center;
    background-size: 12px 12px;
  }
  .note-editor__measure :global(.ProseMirror ul[data-type='taskList'] li[data-checked='true'] > div p) {
    color: var(--color-text-tertiary);
    text-decoration: line-through;
  }

  /* Images render full-measure, no radius (spec §6). */
  .note-editor__measure :global(.ProseMirror img) {
    max-width: 100%;
    height: auto;
    border-radius: 0;
  }

  /* Empty note: serif hint + red caret, no chips (spec §6). */
  .note-editor__measure :global(.ProseMirror p.is-editor-empty:first-child::before) {
    color: var(--color-text-tertiary);
    font-style: italic;
    content: attr(data-placeholder);
    float: left;
    pointer-events: none;
    height: 0;
  }

  /* Code blocks — zero radius, dark surface. */
  .note-editor__measure :global(.ProseMirror pre) {
    margin: 0 0 1em;
    padding: 0.85em 1em;
    border-radius: 0;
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

  /* Inline code spans — mono, surface, zero radius. */
  .note-editor__measure :global(.ProseMirror code) {
    font-family: var(--font-mono);
    font-size: 0.875em;
    padding: 0.2em 0.4em;
    background: var(--color-surface-tertiary);
    border-radius: 0;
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

  /* Wikilink styling in the editor — Almanac: accent red, dashed bottom. */
  .note-editor__measure :global(a.wikilink) {
    color: var(--color-interactive);
    text-decoration: none;
    border-bottom: 1px dashed var(--color-interactive);
    cursor: pointer;
    background: transparent;
    border-radius: 0;
    padding: 0 1px;
  }

  .note-editor__measure :global(a.wikilink:hover) {
    border-bottom-style: solid;
    background: var(--color-surface-active);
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

</style>

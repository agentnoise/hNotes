<script lang="ts">
  import { getContext } from 'svelte';
  import type { FileNode } from '@app-types/index';
  import {
    isExpanded,
    toggleExpanded,
    deleteNode,
    trashNodes,
    moveNode,
    pathExists,
    getLastErrorStatus,
    ensureOverviewNote,
    findNodeByPath,
    getTree,
    getDragSourcePath,
    setDragSourcePath,
  } from '@stores/fileTree.svelte';
  import { isSelected } from '@stores/selectedNote.svelte';
  import {
    isMultiSelected,
    toggleInSelection,
    addToSelection,
    clearMultiSelection,
    setLastClickedPath,
    getLastClickedPath,
    selectRange,
    flattenTree,
    getMultiSelectionCount,
    getMultiSelectedPaths,
  } from '@stores/multiSelect.svelte';
  import { showToast } from '@stores/toast.svelte';
  import { placeFolder } from '@stores/folderSettings.svelte';
  import { folderContents } from '@utils/notebookPages';
  import { restoreItem } from '@stores/trash.svelte';
  import { startImport } from '@stores/import.svelte';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { openFilePicker, isExternalFileDrag, readFilesFromDataTransfer, triggerBlobDownload } from '@utils/filePicker';
  import { extractMarkdownFiles } from '@utils/zipExtractor';
  import { exportWorkspace, exportNote } from '@api/client';
  import { formatFileSize, formatRelativeTime } from '@utils/format';
  import { fileExtension, stripExtension } from '@utils/fileNames';
  import { isPluginFilePath } from '@utils/pluginFileViewers';
  import FileTreeNode from './FileTreeNode.svelte';
  import ConfirmModal from '@components/ConfirmModal.svelte';
  import CreateItemModal from '@components/CreateItemModal.svelte';
  import {
    getIsOpen as getCreateModalOpen,
    getType as getCreateModalType,
    getParentPath as getCreateModalParent,
    getSelectedTemplate as getCreateModalSelectedTemplate,
    setSelectedTemplate as setCreateModalSelectedTemplate,
    getNoteSubtype as getCreateModalNoteSubtype,
    setNoteSubtype as setCreateModalNoteSubtype,
    openCreateItemModal,
    closeCreateItemModal,
    confirmCreateItem,
  } from '@stores/createItemModal.svelte';
  import { openAttributesModal } from '@stores/attributesModal.svelte';
  import { openCreateDatabaseModal } from '@stores/createDatabaseModal.svelte';
  import { openCreateWhiteboardModal } from '@stores/createWhiteboardModal.svelte';
  import { getCurrentView, getCurrentDatabasePath, getCurrentWhiteboardPath, getCurrentWrittenNotePath, getCurrentPdfPath } from '@stores/router.svelte';
  import { openTab as openTabStore, getActiveTab, keepTab } from '@stores/tabs.svelte';
  import { createTemplateFromItem, getError } from '@stores/templates.svelte';
  import { setIconForPath } from '@stores/icons.svelte';
  import Tile from './Tile.svelte';
  import IconPicker from './IconPicker.svelte';
  import type { IconColor, IconGlyph } from '@constants/iconGlyphs';
  import { isIconColor, isIconGlyph } from '@constants/iconGlyphs';
  import type { IconMeta } from '@app-types/index';
  import ChevronDown from 'lucide-svelte/icons/chevron-down';
  import ChevronRight from 'lucide-svelte/icons/chevron-right';
  import Plus from 'lucide-svelte/icons/plus';
  import Pencil from 'lucide-svelte/icons/pencil';
  import Trash2 from 'lucide-svelte/icons/trash-2';
  import ClipboardList from 'lucide-svelte/icons/clipboard-list';
  import Download from 'lucide-svelte/icons/download';
  import Upload from 'lucide-svelte/icons/upload';
  import FilePlus from 'lucide-svelte/icons/file-plus';
  import FolderPlus from 'lucide-svelte/icons/folder-plus';
  import FolderInput from 'lucide-svelte/icons/folder-input';
  import Package from 'lucide-svelte/icons/package';
  import DatabaseIcon from 'lucide-svelte/icons/database';
  import ImageIcon from 'lucide-svelte/icons/image';
  import Sparkles from 'lucide-svelte/icons/sparkles';

  interface Props {
    node: FileNode;
    depth?: number;
  }

  let { node, depth = 0 }: Props = $props();
  const treeOpen = getContext<(() => ((node: FileNode) => void) | undefined) | undefined>('file-tree-open');

  let renaming = $state(false);
  let renameValue = $state('');
  let showActions = $state(false);
  let contextMenu = $state<{ x: number; y: number } | null>(null);
  let dropTargetPath = $state<string | null>(null);
  let isExternalDragOver = $state(false);
  let dropPosition = $state<'before' | 'after' | 'inside' | null>(null);
  let isInvalidDrop = $state(false);
  let autoExpandTimer: ReturnType<typeof setTimeout> | null = null;
  let showAddMenu = $state(false);
  let showIconPicker = $state(false);
  let iconPickerPos = $state<{ x: number; y: number }>({ x: 0, y: 0 });

  // Delete confirmation modal state
  let confirmDeleteOpen = $state(false);
  let confirmMultiDeleteOpen = $state(false);

  let isFolder = $derived(node.is_dir);
  let isDatabase = $derived(!!node.is_database);
  let isWhiteboard = $derived(!!node.is_whiteboard);
  let isWrittenNote = $derived(!!node.is_written_note);
  let isPdf = $derived(!!node.is_pdf);
  // A file a plugin's viewer opens (listed only while that plugin is on).
  let isPluginFile = $derived(!node.is_dir && isPluginFilePath(node.path));
  let expanded = $derived(isExpanded(node.path));

  // Per-item tile+glyph metadata (§11 redesign). When the user hasn't
  // customized this row, fall back to a type-aware default: folders get
  // a grey 'folder'/'folder-open' tile; file leaves render chip-less
  // (color=null) with a quiet type-default glyph.
  const customIcon = $derived((node.icon ?? null) as IconMeta | null);
  const defaultGlyph: IconGlyph = $derived(
    isFolder
      ? node.overview_path
        ? 'folder-open'
        : 'folder'
      : isDatabase
        ? 'database'
        : isWhiteboard
          ? 'image'
          : isWrittenNote
            ? 'book'
            : isPdf || isPluginFile
              ? 'file'
              : 'file-text',
  );
  // Editorial default: monochrome glyph (no chip) for ALL uncustomized items.
  // A colored tile only appears when the user explicitly assigns a color.
  const tileColor = $derived<IconColor | null>(
    isIconColor(customIcon?.color)
      ? customIcon.color
      : null,
  );
  const tileGlyph = $derived<IconGlyph>(
    isIconGlyph(customIcon?.glyph) ? customIcon.glyph : defaultGlyph,
  );
  let selected = $derived(!node.is_dir && (() => {
    const active = getActiveTab();
    if (!active) return false;
    if (active === node.path) return true;
    const view = getCurrentView();
    if (isDatabase && view === 'database') {
      const dbPath = node.path.replace(/\.hnotesdb$/, '');
      return getCurrentDatabasePath() === dbPath;
    }
    if (isWhiteboard && view === 'whiteboard') {
      return getCurrentWhiteboardPath() === node.path;
    }
    if (isWrittenNote && view === 'writtenNote') {
      return getCurrentWrittenNotePath() === node.path;
    }
    if (isPdf && view === 'pdf') {
      return getCurrentPdfPath() === node.path;
    }
    return false;
  })());
  let multiSelected = $derived(isMultiSelected(node.path));
  let displayName = $derived(
    node.is_dir
      ? node.name
      : isDatabase
        ? node.name.replace(/\.hnotesdb$/, '')
        : isWhiteboard
          ? node.name.replace(/\.whiteboard$/, '')
          : isWrittenNote
            ? node.name.replace(/\.wnote$/, '')
            : isPdf
              ? node.name.replace(/\.pdf$/i, '')
              : node.name.replace(/\.md$/, ''),
  );
  let hasOverview = $derived(isFolder && !!node.overview_path);

  /**
   * Handle click on a tree node.
   * - Ctrl/Cmd+Click: toggle item in multi-selection
   * - Shift+Click: range select from last clicked item to this one
   * - Plain click: clear multi-selection, perform normal action (open/folder toggle)
   */
  function handleClick(e: MouseEvent): void {
    // Ctrl/Cmd+Click → toggle in multi-selection
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      toggleInSelection(node.path);
      setLastClickedPath(node.path);
      return;
    }

    // Shift+Click → range selection (replaces current selection)
    if (e.shiftKey) {
      e.preventDefault();
      const lastPath = getLastClickedPath();
      if (lastPath) {
        const flatPaths = flattenTree(getTree(), isExpanded);
        clearMultiSelection();
        selectRange(flatPaths, lastPath, node.path);
      } else {
        // No anchor yet — just select this item
        clearMultiSelection();
        addToSelection(node.path);
      }
      setLastClickedPath(node.path);
      return;
    }

    // Plain click → clear multi-selection and perform normal action
    if (getMultiSelectionCount() > 0) {
      clearMultiSelection();
    }

    // Always record the last clicked path as the Shift+Click anchor
    setLastClickedPath(node.path);

    const open = treeOpen?.();
    if (open) {
      open(node);
    } else if (isFolder) {
      toggleExpanded(node.path);
      // Open (or auto-create) the folder's overview note
      ensureOverviewNote(node, { preview: true });
    } else {
      // A plain click opens a preview tab (replaced by the next click,
      // kept on edit or double-click) — openTab handles the navigation.
      openTabStore(node.path, { preview: true });
    }
  }

  function handleArrowClick(e: MouseEvent): void {
    e.stopPropagation();
    toggleExpanded(node.path);
  }

  function handleDoubleClick(): void {
    if (!isFolder) {
      // The clicks before it opened a preview tab; keep it.
      keepTab(node.path);
      startRename();
    }
  }

  function startRename(): void {
    renameValue = displayName;
    renaming = true;
  }

  async function finishRename(): Promise<void> {
    if (!renaming) return;
    renaming = false;

    const trimmed = renameValue.trim();
    if (!trimmed || trimmed === displayName) return;

    // Build base new path from the trimmed rename value
    const parentPath = node.path.includes('/')
      ? node.path.substring(0, node.path.lastIndexOf('/'))
      : '';
    // A file keeps its own extension, whatever its type.
    const fileExt = isFolder ? '' : fileExtension(node.name);
    const baseName = stripExtension(trimmed, fileExt);

    // Helper to build a full path from a name
    function buildPath(name: string): string {
      return parentPath ? `${parentPath}/${name}${fileExt}` : `${name}${fileExt}`;
    }

    // Resolve duplicate names by checking the tree first (same pattern as createNewNote/createNewFolder).
    // Use continue to skip the current node's own path instead of exiting the loop.
    let counter = 1;
    let newName = baseName;
    let newPath = buildPath(newName);

    while (pathExists(newPath) && counter < 100) {
      if (newPath === node.path) {
        // Current node's own path — skip it, keep searching
        counter++;
        newName = `${baseName} - ${counter}`;
        newPath = buildPath(newName);
        continue;
      }
      counter++;
      newName = `${baseName} - ${counter}`;
      newPath = buildPath(newName);
    }

    // If after auto-numbering the path is the same as current, nothing to do
    if (newPath === node.path) return;

    // Update selection AFTER the async move completes to avoid loading
    // the note at its new path before the backend has moved it (404).
    // Only update if the move succeeded. On 409 (race condition), retry
    // with incremented name (same pattern as createNewNote/createNewFolder).
    if (!isFolder) {
      let success = await moveNode(node.path, newPath);
      if (!success && getLastErrorStatus() === 409 && counter < 100) {
        counter++;
        newName = `${baseName} - ${counter}`;
        newPath = buildPath(newName);
        success = await moveNode(node.path, newPath);
      }
      if (success) {
        // Re-open the moved file at its new path.
        openTabStore(newPath);
      }
    } else {
      let success = await moveNode(node.path, newPath);
      if (!success && getLastErrorStatus() === 409 && counter < 100) {
        counter++;
        newName = `${baseName} - ${counter}`;
        newPath = buildPath(newName);
        success = await moveNode(node.path, newPath);
      }
      // Folder rename doesn't need selection update, but we still capture
      // the result for potential error feedback
      if (!success) {
        console.warn('Rename failed after retry:', newPath);
      }
    }
  }

  function handleRenameKeydown(e: KeyboardEvent): void {
    if (e.key === 'Enter') {
      finishRename();
    } else if (e.key === 'Escape') {
      renaming = false;
    }
  }

  /** Export this folder as a ZIP archive */
  async function handleExportFolderZip(): Promise<void> {
    contextMenu = null;
    showAddMenu = false;
    const root = getActiveWorkspace()?.root_path;
    try {
      const blob = await exportWorkspace(root, node.path);
      const name = node.name || 'folder';
      triggerBlobDownload(blob, `${name}-export.zip`);
      showToast('Export complete');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Export failed');
    }
  }

  /** Export this single note as a raw markdown file */
  async function handleExportNote(): Promise<void> {
    contextMenu = null;
    showAddMenu = false;
    const root = getActiveWorkspace()?.root_path;
    try {
      const content = await exportNote(node.path, root);
      // Use leaf filename for download
      const filename = node.path.includes('/')
        ? node.path.substring(node.path.lastIndexOf('/') + 1)
        : node.path;
      // Ensure .md extension for raw export
      const downloadName = filename.endsWith('.md') || filename.endsWith('.markdown')
        ? filename
        : `${filename}.md`;
      const blob = new Blob([content], { type: 'text/markdown; charset=utf-8' });
      triggerBlobDownload(blob, downloadName);
      showToast('Export complete');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Export failed');
    }
  }

  function handleDelete(): void {
    const multiCount = getMultiSelectionCount();
    if (multiCount > 1 && isMultiSelected(node.path)) {
      confirmMultiDeleteOpen = true;
      confirmDeleteOpen = false;
    } else {
      confirmDeleteOpen = true;
      confirmMultiDeleteOpen = false;
    }
    contextMenu = null;
    showAddMenu = false;
  }

  async function handleMakeTemplate(): Promise<void> {
    contextMenu = null;
    const sourceType = isDatabase ? 'database' : isFolder ? 'folder' : 'note';
    const result = await createTemplateFromItem(node.path, sourceType);
    if (result) {
      showToast(`Template "${result.name}" created`);
    } else {
      const err = getError();
      showToast(err ?? 'Failed to create template');
    }
  }

  /** Open the attributes modal for this note */
  function handleAttributes(): void {
    // The window edits the note in the editor, so open this one first.
    openTabStore(node.path, { preview: true });
    openAttributesModal(node.path);
    contextMenu = null;
  }

  async function handleImportFilesHere(): Promise<void> {
    contextMenu = null;
    const files = await openFilePicker({ accept: '.md,.markdown', multiple: true });
    if (files.length === 0) return;
    const root = getActiveWorkspace()?.root_path;
    await startImport(files, node.path, root);
  }

  async function handleImportFolderHere(): Promise<void> {
    contextMenu = null;
    const files = await openFilePicker({ directory: true });
    if (files.length === 0) return;
    const root = getActiveWorkspace()?.root_path;
    await startImport(files, node.path, root);
  }

  async function handleImportZipHere(): Promise<void> {
    contextMenu = null;
    const zipFiles = await openFilePicker({ accept: '.zip', multiple: false });
    if (zipFiles.length === 0) return;
    const zipFile = zipFiles[0];
    try {
      const buffer = await zipFile.arrayBuffer();
      const mdFiles = extractMarkdownFiles(buffer);
      if (mdFiles.length === 0) {
        showToast('No markdown files found in ZIP archive');
        return;
      }
      const root = getActiveWorkspace()?.root_path;
      await startImport(mdFiles, node.path, root);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not read ZIP file');
    }
  }

  /** Handle confirm delete from modal */
  function handleConfirmDelete(): void {
    confirmDeleteOpen = false;
    const multiCount = getMultiSelectionCount();
    if (multiCount > 1 && isMultiSelected(node.path)) {
      handleConfirmMultiDelete();
      return;
    }
    const itemName = node.is_dir ? node.name : displayName;
    deleteNode(node.path).then((trashId) => {
      if (trashId) {
        showToast(`${itemName} deleted.`, async () => {
          await restoreItem(trashId);
        });
      }
    }).catch((err: unknown) => {
      console.error('Delete operation failed:', err);
    });
  }

  async function handleConfirmMultiDelete(): Promise<void> {
    confirmMultiDeleteOpen = false;
    const paths = getMultiSelectedPaths();
    if (paths.length === 0) return;
    try {
      const failed = await trashNodes(paths);
      clearMultiSelection();
      if (failed > 0) {
        showToast(`${failed} of ${paths.length} item(s) failed to trash.`);
      }
    } catch (err) {
      showToast('Failed to trash selected items.');
      console.error('Batch trash failed:', err);
    }
  }

  function handleCancelMultiDelete(): void {
    confirmMultiDeleteOpen = false;
  }

  /** Handle cancel delete from modal */
  function handleCancelDelete(): void {
    confirmDeleteOpen = false;
  }

  function handleContextMenu(e: MouseEvent): void {
    e.preventDefault();
    e.stopPropagation(); // Prevent parent folders from also showing context menu
    contextMenu = { x: e.clientX, y: e.clientY };
    showAddMenu = false;
  }

  function closeContextMenu(): void {
    contextMenu = null;
  }

  function handleDragStart(e: DragEvent): void {
    e.stopPropagation(); // Prevent parent folders from overwriting drag data
    if (!e.dataTransfer) return;
    e.dataTransfer.setData('text/plain', node.path);
    e.dataTransfer.effectAllowed = 'move';

    // Store source path at global level for dragover comparison
    // (dataTransfer.getData is restricted during dragover events)
    setDragSourcePath(node.path);

    // Custom drag preview: show just the node name instead of the whole row
    const preview = document.createElement('div');
    preview.textContent = displayName;
    preview.style.cssText =
      'position: absolute; top: -9999px; left: -9999px;' +
      'padding: 2px 8px; border-radius: var(--border-radius-sm); font-size: 13px;' +
      'background: var(--color-surface-primary);' +
      'border: 1px solid var(--color-border-focus);' +
      'color: var(--color-text-primary);' +
      'white-space: nowrap;';
    document.body.appendChild(preview);
    e.dataTransfer.setDragImage(preview, 0, 0);
    // Remove the preview element after the drag image is captured
    requestAnimationFrame(() => preview.remove());
  }

  function handleDragOver(e: DragEvent): void {
    e.stopPropagation();
    e.preventDefault();
    if (!e.dataTransfer) return;

    // External file drag — use green overlay behavior (existing)
    if (isExternalFileDrag(e.dataTransfer)) {
      e.dataTransfer.dropEffect = 'copy';
      isExternalDragOver = true;
      dropTargetPath = node.path;
      dropPosition = isFolder ? 'inside' : null;
      isInvalidDrop = false;
      return;
    }

    // Internal drag — compute drop position
    const sourcePath = getDragSourcePath();
    // Check for invalid drop: parent onto descendant or self-drop
    if (sourcePath && (sourcePath === node.path || node.path.startsWith(sourcePath + '/'))) {
      isInvalidDrop = true;
      dropPosition = null;
      e.dataTransfer.dropEffect = 'none';
      dropTargetPath = node.path;
      return;
    }

    isInvalidDrop = false;

    // Compute drop position from cursor Y relative to the row element
    const row = (e.currentTarget as HTMLElement).querySelector('.node-row')
      || (e.currentTarget as HTMLElement);
    if (row) {
      const rect = row.getBoundingClientRect();
      const relativeY = e.clientY - rect.top;
      const ratio = relativeY / rect.height;

      if (isFolder) {
        if (ratio < 0.25) {
          dropPosition = 'before';
        } else if (ratio > 0.75) {
          dropPosition = 'after';
        } else {
          dropPosition = 'inside';
        }
      } else {
        // Files cannot receive "inside" drops — only before/after
        if (ratio < 0.5) {
          dropPosition = 'before';
        } else {
          dropPosition = 'after';
        }
      }

      // Set drop effect
      e.dataTransfer.dropEffect = 'move';
    }

    dropTargetPath = node.path;

    // Auto-expand on hover: start a 500ms timer when hovering over a collapsed folder
    if (isFolder && !expanded) {
      if (!autoExpandTimer) {
        autoExpandTimer = setTimeout(() => {
          toggleExpanded(node.path);
          autoExpandTimer = null;
        }, 500);
      }
    }
  }

  function handleDragLeave(e: DragEvent): void {
    e.stopPropagation();
    // Cancel auto-expand timer if running
    if (autoExpandTimer) {
      clearTimeout(autoExpandTimer);
      autoExpandTimer = null;
    }
    dropTargetPath = null;
    isExternalDragOver = false;
    dropPosition = null;
    isInvalidDrop = false;
  }

  async function handleDrop(e: DragEvent): Promise<void> {
    e.stopPropagation();
    e.preventDefault();
    // Cancel auto-expand timer
    if (autoExpandTimer) {
      clearTimeout(autoExpandTimer);
      autoExpandTimer = null;
    }

    // Save current drop state before clearing
    const currentDropPosition = dropPosition;
    const currentIsExternal = isExternalDragOver;
    const currentIsInvalid = isInvalidDrop;

    // Clear all drag state
    dropTargetPath = null;
    isExternalDragOver = false;
    dropPosition = null;
    isInvalidDrop = false;

    if (!e.dataTransfer) return;

    // Invalid drop — reject
    if (currentIsInvalid) return;

    // External file drop — import files into this folder (or parent for files)
    if (currentIsExternal) {
      if (!isFolder) return;
      const files = await readFilesFromDataTransfer(e.dataTransfer);
      if (files.length > 0) {
        const root = getActiveWorkspace()?.root_path;
        await startImport(files, node.path, root);
      }
      return;
    }

    // Internal drag-and-drop move
    const sourcePath = e.dataTransfer.getData('text/plain');
    if (!sourcePath || sourcePath === node.path) return;

    // Prevent dropping a folder into itself or its descendants
    if (node.path.startsWith(sourcePath + '/')) return;

    // Compute target based on drop position
    let targetPath: string;
    if (isFolder && currentDropPosition === 'inside') {
      // Drop inside the folder
      const name = sourcePath.includes('/')
        ? sourcePath.substring(sourcePath.lastIndexOf('/') + 1)
        : sourcePath;
      targetPath = `${node.path}/${name}`;
    } else if (currentDropPosition === 'before' || currentDropPosition === 'after') {
      // Drop as a sibling — move into the same parent as this node
      const parentPath = node.path.includes('/')
        ? node.path.substring(0, node.path.lastIndexOf('/'))
        : '';
      const name = sourcePath.includes('/')
        ? sourcePath.substring(sourcePath.lastIndexOf('/') + 1)
        : sourcePath;
      targetPath = parentPath ? `${parentPath}/${name}` : name;
    } else {
      // Fallback: if drop position wasn't computed, treat as drop-inside for folders
      if (isFolder) {
        const name = sourcePath.includes('/')
          ? sourcePath.substring(sourcePath.lastIndexOf('/') + 1)
          : sourcePath;
        targetPath = `${node.path}/${name}`;
      } else {
        return; // Can't drop on a file without position
      }
    }

    // A folder dropped before or after another folder takes that place.
    const parentOfTarget = targetPath.slice(0, Math.max(0, targetPath.lastIndexOf('/')));
    const beside = currentDropPosition === 'inside' ? null : currentDropPosition;
    const takePlace = beside !== null && isFolder && !!findNodeByPath(sourcePath)?.is_dir;
    const place = (): void => {
      if (!takePlace || beside === null) return;
      const siblings = folderContents(getTree(), parentOfTarget).filter((n) => n.is_dir).map((n) => n.name);
      placeFolder(parentOfTarget, siblings, targetPath.slice(targetPath.lastIndexOf('/') + 1), node.name, beside);
    };

    // Already in that folder: only its place can change.
    if (sourcePath === targetPath) {
      place();
      return;
    }

    // Skip if already in same parent folder with same name (no-op)
    const sourceParent = sourcePath.includes('/')
      ? sourcePath.substring(0, sourcePath.lastIndexOf('/'))
      : '';
    const targetParent = targetPath.includes('/')
      ? targetPath.substring(0, targetPath.lastIndexOf('/'))
      : '';
    if (sourceParent === targetParent) {
      // Same parent — the move is a rename, not a structural move.
      // Let it proceed as the user may want reorder semantics.
    }

    const wasSelected = isSelected(sourcePath);
    const success = await moveNode(sourcePath, targetPath);
    if (success) place();
    if (success && wasSelected) {
      openTabStore(targetPath);
    }
  }

  function handleDragEnd(): void {
    dropTargetPath = null;
    isExternalDragOver = false;
    dropPosition = null;
    isInvalidDrop = false;
    setDragSourcePath(null);
    // Cancel auto-expand timer
    if (autoExpandTimer) {
      clearTimeout(autoExpandTimer);
      autoExpandTimer = null;
    }
  }

  function handleRenameClick(e: MouseEvent): void {
    e.stopPropagation();
    startRename();
    showAddMenu = false;
  }

  function handleDeleteClick(e: MouseEvent): void {
    e.stopPropagation();
    handleDelete();
  }

  function toggleAddMenu(e: MouseEvent): void {
    e.stopPropagation();
    showAddMenu = !showAddMenu;
  }

  function closeAddMenu(): void {
    showAddMenu = false;
  }

  function handleAddMenuKeydown(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      showAddMenu = false;
    }
  }

  function handleAddNote(): void {
    openCreateItemModal('note', node.path);
    showAddMenu = false;
  }

  function handleAddFolder(): void {
    openCreateItemModal('folder', node.path);
    showAddMenu = false;
  }

  function handleAddDatabase(): void {
    openCreateDatabaseModal((response) => {
      // Open the newly created database as a tab
      openTabStore(response.path + '.hnotesdb');
    }, node.path);
    showAddMenu = false;
  }

  function handleAddWhiteboard(): void {
    showAddMenu = false;
    openCreateWhiteboardModal(node.path);
  }

  function handleCreateItem(name: string): void {
    confirmCreateItem(name);
  }

  function handleCancelCreateItem(): void {
    closeCreateItemModal();
  }
</script>

{#if contextMenu}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="click-overlay" onclick={closeContextMenu} oncontextmenu={closeContextMenu}>
    <div
      class="context-menu"
      style="left: {contextMenu.x}px; top: {contextMenu.y}px"
    >
      <button class="context-menu-item" onclick={startRename}>
        <Pencil size={14} strokeWidth={1.75} /> Rename
      </button>
      {#if !isFolder}
        {#if /\.md$/i.test(node.name)}
          <button class="context-menu-item" onclick={handleAttributes}>
            <ClipboardList size={14} strokeWidth={1.75} /> Attributes
          </button>
        {/if}
        <button class="context-menu-item" onclick={handleExportNote}>
          <Download size={14} strokeWidth={1.75} /> Export Note
        </button>
      {/if}
      {#if isFolder}
        <div class="context-menu-separator"></div>
        <button class="context-menu-item" onclick={handleImportFilesHere}>
          <Upload size={14} strokeWidth={1.75} /> Import Files Here
        </button>
        <button class="context-menu-item" onclick={handleImportFolderHere}>
          <FolderInput size={14} strokeWidth={1.75} /> Import Folder Here
        </button>
        <button class="context-menu-item" onclick={handleImportZipHere}>
          <Package size={14} strokeWidth={1.75} /> Import from ZIP Here
        </button>
        <div class="context-menu-separator"></div>
        <button class="context-menu-item" onclick={handleExportFolderZip}>
          <Download size={14} strokeWidth={1.75} /> Export as ZIP
        </button>
        <div class="context-menu-separator"></div>
      {/if}
      <button class="context-menu-item" onclick={handleMakeTemplate}>
        <Sparkles size={14} strokeWidth={1.75} /> Make Template
      </button>
      <button class="context-menu-item delete" onclick={handleDelete}>
        <Trash2 size={14} strokeWidth={1.75} /> Delete
      </button>
    </div>
  </div>
{/if}

  <div
    class="tree-node"
    class:folder={isFolder}
    class:selected
    class:multi-selected={multiSelected}
    class:drag-over-external={dropTargetPath === node.path && isExternalDragOver}
    class:drag-before={dropTargetPath === node.path && !isExternalDragOver && !isInvalidDrop && dropPosition === 'before'}
    class:drag-after={dropTargetPath === node.path && !isExternalDragOver && !isInvalidDrop && dropPosition === 'after'}
    class:drag-inside={dropTargetPath === node.path && !isExternalDragOver && !isInvalidDrop && dropPosition === 'inside'}
    class:drag-invalid={dropTargetPath === node.path && isInvalidDrop}
    class:has-overview={hasOverview}
    draggable="true"
  role="treeitem"
  aria-expanded={isFolder ? expanded : undefined}
  aria-selected={selected || multiSelected}
  ondragstart={handleDragStart}
  ondragover={handleDragOver}
  ondragleave={handleDragLeave}
  ondrop={handleDrop}
  ondragend={handleDragEnd}
  oncontextmenu={handleContextMenu}
>
  <div
    class="node-row"
    onmouseenter={() => (showActions = true)}
    onmouseleave={() => (showActions = false)}
  >
    <!-- Expand/collapse arrow for folders -->
    {#if isFolder}
      <button
        class="arrow-btn"
        aria-label={expanded ? 'Collapse' : 'Expand'}
        onclick={handleArrowClick}
      >
        {#if expanded}
          <ChevronDown size={14} strokeWidth={2} />
        {:else}
          <ChevronRight size={14} strokeWidth={2} />
        {/if}
      </button>
    {:else}
      <span class="arrow-spacer"></span>
    {/if}

    <!-- Icon: tile+glyph (§11) — click to open the icon picker. -->
    <button
      class="icon-btn"
      class:has-custom-icon={!!customIcon}
      aria-label="Change icon"
      aria-haspopup="dialog"
      onclick={(e) => {
        e.stopPropagation();
        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
        iconPickerPos = { x: rect.left, y: rect.bottom + 4 };
        showIconPicker = !showIconPicker;
      }}
    >
      <Tile color={tileColor} glyph={tileGlyph} size="tree" />
    </button>
    {#if showIconPicker}
      <IconPicker
        x={iconPickerPos.x}
        y={iconPickerPos.y}
        value={customIcon}
        onChange={async (next: IconMeta | null) => {
          try {
            await setIconForPath(node.path, next);
          } catch (err) {
            showToast(err instanceof Error ? err.message : 'Failed to set icon');
          }
        }}
        onClose={() => { showIconPicker = false; }}
      />
    {/if}

    <!-- Name or rename input -->
    {#if renaming}
      <input
        class="rename-input"
        type="text"
        bind:value={renameValue}
        onkeydown={handleRenameKeydown}
        onblur={finishRename}
      />
    {:else}
      <button
        class="name-btn"
        onclick={handleClick}
        ondblclick={handleDoubleClick}
      >
        {displayName}
      </button>
    {/if}

    <!-- Metadata for files -->
    {#if !isFolder && (node.size != null || node.modified != null)}
      <span class="metadata">
        {#if node.size != null}
          <span class="meta-size">{formatFileSize(node.size)}</span>
        {/if}
        {#if node.modified != null}
          <span class="meta-time">{formatRelativeTime(node.modified)}</span>
        {/if}
      </span>
    {/if}

    <!-- Hover actions -->
    {#if showActions && !renaming}
      <span class="actions">
        {#if isFolder}
          <span class="add-menu-wrapper">
            <button class="action-btn" onclick={toggleAddMenu} aria-label="Add sub-item">
              <Plus size={14} strokeWidth={2} />
            </button>
            {#if showAddMenu}
              <!-- svelte-ignore a11y_no_static_element_interactions -->
              <div class="click-overlay" onclick={closeAddMenu} onkeydown={handleAddMenuKeydown}></div>
              <div class="add-menu">
                <button class="add-menu-item" onclick={handleAddNote}>
                  <FilePlus size={14} strokeWidth={1.75} /> New Note
                </button>
                <button class="add-menu-item" onclick={handleAddFolder}>
                  <FolderPlus size={14} strokeWidth={1.75} /> New Folder
                </button>
                <button class="add-menu-item" onclick={handleAddDatabase}>
                  <DatabaseIcon size={14} strokeWidth={1.75} /> New Database
                </button>
                <button class="add-menu-item" onclick={handleAddWhiteboard}>
                  <ImageIcon size={14} strokeWidth={1.75} /> New Whiteboard
                </button>
                <div class="add-menu-separator"></div>
                <button class="add-menu-item" onclick={handleImportFilesHere}>
                  <Upload size={14} strokeWidth={1.75} /> Import Files
                </button>
                <button class="add-menu-item" onclick={handleImportFolderHere}>
                  <FolderInput size={14} strokeWidth={1.75} /> Import Folder
                </button>
                <button class="add-menu-item" onclick={handleImportZipHere}>
                  <Package size={14} strokeWidth={1.75} /> Import from ZIP
                </button>
                <div class="add-menu-separator"></div>
                <button class="add-menu-item" onclick={handleExportFolderZip}>
                  <Download size={14} strokeWidth={1.75} /> Export as ZIP
                </button>
              </div>
            {/if}
          </span>
        {/if}
        <button class="action-btn" onclick={handleRenameClick} aria-label="Rename">
          <Pencil size={14} strokeWidth={1.75} />
        </button>
        <button class="action-btn delete-btn" onclick={handleDeleteClick} aria-label="Delete">
          <Trash2 size={14} strokeWidth={1.75} />
        </button>
      </span>
    {/if}
  </div>

  <!-- Children (recursive) -->
  {#if isFolder && expanded && node.children}
    <div class="children" role="group">
      {#each node.children as child (child.path)}
        <FileTreeNode node={child} depth={depth + 1} />
      {/each}
    </div>
  {/if}
</div>

<ConfirmModal
  isOpen={confirmDeleteOpen}
  title="Delete Item?"
  message='"{node.is_dir ? node.name : displayName}" will be moved to trash.'
  onConfirm={handleConfirmDelete}
  onCancel={handleCancelDelete}
  confirmLabel="Delete"
  destructive={true}
/>

<ConfirmModal
  isOpen={confirmMultiDeleteOpen}
  title="Delete {getMultiSelectionCount()} Items?"
  message="{getMultiSelectionCount()} selected items will be moved to trash."
  onConfirm={handleConfirmMultiDelete}
  onCancel={handleCancelMultiDelete}
  confirmLabel="Delete All"
  destructive={true}
/>

<CreateItemModal
  isOpen={getCreateModalOpen()}
  type={getCreateModalType()}
  noteSubtype={getCreateModalNoteSubtype()}
  setNoteSubtype={setCreateModalNoteSubtype}
  parentPath={getCreateModalParent()}
  selectedTemplate={getCreateModalSelectedTemplate()}
  onTemplateSelect={setCreateModalSelectedTemplate}
  onCreate={handleCreateItem}
  onCancel={handleCancelCreateItem}
/>

<style>
  .tree-node {
    user-select: none;
  }

  .node-row {
    display: flex;
    align-items: center;
    gap: 9px;
    padding: 0 6px;
    border-radius: 0;
    cursor: pointer;
    height: 30px;
    position: relative;
  }

  .node-row:hover {
    background-color: var(--color-surface-hover);
  }

  /* Almanac active state §3 `.row.on`: red wash + 3px red left seam
     flush to the sidebar's left edge (left:-14px from the row's own
     padding origin) + name/glyph recolored to accent red. Customized
     tiles keep their own color — `.tile` is intentionally excluded so
     user-assigned colors persist when selected. */
  .selected .node-row {
    background-color: var(--color-surface-active);
  }
  .selected .node-row::before {
    content: '';
    position: absolute;
    left: -14px;
    top: 0;
    bottom: 0;
    width: 3px;
    background: var(--color-interactive);
  }

  .multi-selected .node-row {
    background-color: var(--color-surface-multi-selected);
    border-left: 3px solid var(--color-interactive);
    margin-left: -3px;
    padding-right: 4px;
  }


  .drag-over-external .node-row {
    background-color: var(--color-drag-external);
    outline: 2px dashed var(--color-drag-external-border);
    outline-offset: -2px;
  }

  .drag-before .node-row {
    position: relative;
  }

  .drag-before .node-row::before {
    content: '';
    position: absolute;
    top: -1px;
    left: 0;
    right: 0;
    height: 2px;
    background-color: var(--color-drag-indicator);
    border-radius: var(--border-radius-sm);
  }

  .drag-after .node-row {
    position: relative;
  }

  .drag-after .node-row::after {
    content: '';
    position: absolute;
    bottom: -1px;
    left: 0;
    right: 0;
    height: 2px;
    background-color: var(--color-drag-indicator);
    border-radius: var(--border-radius-sm);
  }

  .drag-inside .node-row {
    background-color: var(--color-drag-over);
    outline: 2px solid var(--color-drag-indicator);
    outline-offset: -2px;
  }

  .drag-invalid .node-row {
    background-color: var(--color-drag-invalid-bg);
    outline: 2px solid var(--color-drag-invalid-border);
    outline-offset: -2px;
  }

  .arrow-btn {
    background: none;
    border: none;
    cursor: pointer;
    padding: 0;
    line-height: 1;
    width: 12px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    color: var(--color-text-tertiary);
  }
  .arrow-btn :global(svg) {
    width: 12px;
    height: 12px;
  }
  .arrow-btn:hover { color: var(--color-text-primary); }

  .arrow-spacer {
    width: 12px;
    flex-shrink: 0;
  }

  /* §11 tile-glyph icon button — clickable wrapper around <Tile/>. */
  .icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: none;
    border: none;
    padding: 0;
    cursor: pointer;
    flex-shrink: 0;
    border-radius: 0;
    transition: background-color 0.15s;
  }
  .icon-btn:hover {
    background-color: var(--color-surface-hover);
  }

  .name-btn {
    flex: 1;
    background: none;
    border: none;
    cursor: pointer;
    text-align: left;
    padding: 0;
    font-family: var(--font-read);
    font-size: 14px;
    font-weight: 400;
    color: var(--color-text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }

  /* Folders read bolder than files (spec §3: folders 600, files 400). */
  .folder .name-btn {
    font-weight: 600;
  }

  .selected .name-btn {
    color: var(--color-interactive);
    font-weight: 600;
  }

  /* Active row's default monochrome glyph recolors to brand accent
     (spec §3). Customized tiles keep their own color — `.tile` is
     intentionally excluded so user-assigned colors persist when selected. */
  .selected :global(.leaf) {
    color: var(--color-interactive);
  }

  .rename-input {
    flex: 1;
    border: 1px solid var(--color-border-focus);
    border-radius: 0;
    padding: 1px 4px;
    font-family: var(--font-read);
    font-size: 14px;
    color: var(--color-text-primary);
    background: var(--color-surface-primary);
    outline: none;
    min-width: 0;
  }

  .metadata {
    display: flex;
    gap: 8px;
    font-family: var(--font-mono);
    font-size: 10px;
    color: var(--color-text-tertiary);
    flex-shrink: 0;
    margin-left: auto;
  }

  .actions {
    display: flex;
    gap: 2px;
    margin-left: auto;
    flex-shrink: 0;
  }

  .add-menu-wrapper {
    position: relative;
    display: flex;
  }

  .action-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: none;
    border: none;
    cursor: pointer;
    padding: 4px;
    border-radius: 0;
    color: var(--color-text-tertiary);
  }
  .action-btn:hover { color: var(--color-text-primary); }

  .action-btn:hover {
    background-color: var(--color-surface-hover-strong);
  }

  .delete-btn:hover {
    background-color: var(--color-danger-ghost);
  }

  /* Almanac indent §3: kid 18px, kid2 32px, kid3 46px. The spec uses
     padding-left on the row, not a border-left guide line. We achieve
     the nested effect by giving each level's children container a
     padding-left that compounds to the spec values. Depth 0 → kid 18,
     depth 1 → kid2 32 (delta 14), depth 2+ → kid3 46 (delta 14). */
  .children {
    padding-left: 14px;
  }

  /* Context menu */
  .context-menu {
    position: fixed;
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-strong);
    border-radius: 0;
    box-shadow: var(--shadow-dropdown);
    padding: 4px 0;
    min-width: 150px;
    z-index: var(--z-index-modal);
  }

  .context-menu-item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 8px 12px;
    background: none;
    border: none;
    cursor: pointer;
    text-align: left;
    font-size: 13px;
    color: var(--color-text-primary);
  }

  .context-menu-item:hover {
    background: var(--color-surface-hover);
  }

  .context-menu-item.delete {
    color: var(--color-danger);
  }

  .context-menu-item.delete:hover {
    background: var(--color-danger-ghost-subtle);
  }

  .context-menu-separator {
    height: 1px;
    background: var(--color-border-primary);
    margin: 4px 0;
  }

  /* Add menu (dropdown from + button on folders) */
  .add-menu {
    position: absolute;
    right: 0;
    top: 100%;
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-strong);
    border-radius: 0;
    box-shadow: var(--shadow-dropdown);
    padding: 4px 0;
    min-width: 150px;
    z-index: var(--z-index-modal);
  }

  .add-menu-item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 8px 12px;
    background: none;
    border: none;
    cursor: pointer;
    text-align: left;
    font-size: 13px;
    color: var(--color-text-primary);
  }

  .add-menu-item:hover {
    background: var(--color-surface-hover);
  }

  .add-menu-separator {
    height: 1px;
    background: var(--color-border-primary);
    margin: 4px 0;
  }

  /* Mobile: on phones the size + edited-time metadata is flex-shrink:0 and
     hogs the row, crushing the note name down to one or two letters —
     especially for nested items that already give width to indentation.
     Drop the secondary metadata so the name gets the full line, tighten the
     per-level indent, and give rows a taller touch target. */
  @media (max-width: 640px) {
    .metadata {
      display: none;
    }

    .children {
      padding-left: 10px;
    }

    .node-row {
      height: 40px;
      gap: 10px;
    }

    .name-btn {
      font-size: 15px;
    }
  }
</style>

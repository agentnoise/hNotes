<script lang="ts">
  import type { FileNode } from '@app-types/index';
  import {
    isExpanded,
    toggleExpanded,
    deleteNode,
    moveNode,
    pathExists,
    getLastErrorStatus,
    ensureOverviewNote,
    getTree,
    getDragSourcePath,
    setDragSourcePath,
    refreshTree,
    getCurrentRootPath,
  } from '@stores/fileTree.svelte';
  import { isSelected, setSelectedPath } from '@stores/selectedNote.svelte';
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
  import { batchTrash } from '@api/client';
  import { showToast } from '@stores/toast.svelte';
  import { restoreItem } from '@stores/trash.svelte';
  import { startImport } from '@stores/import.svelte';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { openFilePicker, isExternalFileDrag, readFilesFromDataTransfer, triggerBlobDownload } from '@utils/filePicker';
  import { extractMarkdownFiles } from '@utils/zipExtractor';
  import { exportWorkspace, exportNote } from '@api/client';
  import { formatFileSize, formatRelativeTime } from '@utils/format';
  import FileTreeNode from './FileTreeNode.svelte';
  import ConfirmModal from '@components/ConfirmModal.svelte';
  import CreateItemModal from '@components/CreateItemModal.svelte';
  import {
    getIsOpen as getCreateModalOpen,
    getType as getCreateModalType,
    getParentPath as getCreateModalParent,
    getSelectedTemplate as getCreateModalSelectedTemplate,
    setSelectedTemplate as setCreateModalSelectedTemplate,
    openCreateItemModal,
    closeCreateItemModal,
    confirmCreateItem,
  } from '@stores/createItemModal.svelte';
  import { openAttributesModal } from '@stores/attributesModal.svelte';
  import { openCreateDatabaseModal } from '@stores/createDatabaseModal.svelte';
  import { openCreateWhiteboardModal } from '@stores/createWhiteboardModal.svelte';
  import { openCreateDiagramModal } from '@stores/createDiagramModal.svelte';
  import { navigateToDatabase, navigateToWhiteboard, navigateToDiagram, getCurrentView, getCurrentDatabasePath, getCurrentWhiteboardPath, getCurrentDiagramPath } from '@stores/router.svelte';
  import { createTemplateFromItem, getError } from '@stores/templates.svelte';
  import { setIconForPath } from '@stores/icons.svelte';
  import EmojiPicker from './EmojiPicker.svelte';

  interface Props {
    node: FileNode;
    depth?: number;
  }

  let { node, depth = 0 }: Props = $props();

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
  let showEmojiPicker = $state(false);
  let emojiPickerPos = $state<{ x: number; y: number }>({ x: 0, y: 0 });

  // Delete confirmation modal state
  let confirmDeleteOpen = $state(false);
  let confirmMultiDeleteOpen = $state(false);

  let isFolder = $derived(node.is_dir);
  let isDatabase = $derived(!!node.is_database);
  let isWhiteboard = $derived(!!node.is_whiteboard);
  let isDiagram = $derived(!!node.is_diagram);
  let expanded = $derived(isExpanded(node.path));
  let selected = $derived(!node.is_dir && (() => {
    if (isSelected(node.path)) return true;
    const view = getCurrentView();
    if (isDatabase && view === 'database') {
      const dbPath = node.path.replace(/\.hnotesdb$/, '');
      return getCurrentDatabasePath() === dbPath;
    }
    if (isWhiteboard && view === 'whiteboard') {
      return getCurrentWhiteboardPath() === node.path;
    }
    if (isDiagram && view === 'diagram') {
      return getCurrentDiagramPath() === node.path;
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
          : isDiagram
            ? node.name.replace(/\.diagram$/, '')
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

    if (isFolder) {
      toggleExpanded(node.path);
      // Open (or auto-create) the folder's overview note
      ensureOverviewNote(node);
    } else if (isDatabase) {
      // Navigate to database viewer — strip .hnotesdb extension for the path
      const dbPath = node.path.replace(/\.hnotesdb$/, '');
      navigateToDatabase(dbPath);
    } else if (isWhiteboard) {
      // Navigate to whiteboard editor — path keeps the .whiteboard extension
      navigateToWhiteboard(node.path);
    } else if (isDiagram) {
      // Navigate to diagram editor — path keeps the .diagram extension
      navigateToDiagram(node.path);
    } else {
      setSelectedPath(node.path);
    }
  }

  function handleArrowClick(e: MouseEvent): void {
    e.stopPropagation();
    toggleExpanded(node.path);
  }

  function handleDoubleClick(): void {
    if (!isFolder) {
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
    // Preserve the original file extension (.md, .hnotesdb, .whiteboard, .diagram)
    const fileExt = isDatabase
      ? '.hnotesdb'
      : isWhiteboard
        ? '.whiteboard'
        : isDiagram
          ? '.diagram'
          : '.md';
    const baseName = isFolder
      ? trimmed
      : trimmed.endsWith(fileExt) ? trimmed.substring(0, trimmed.length - fileExt.length) : trimmed;

    // Helper to build a full path from a name
    function buildPath(name: string): string {
      if (isFolder) {
        return parentPath ? `${parentPath}/${name}` : name;
      }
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
        if (isDatabase) {
          // Navigate to the database at its new path (without .hnotesdb extension)
          navigateToDatabase(newPath.replace(/\.hnotesdb$/, ''));
        } else if (isWhiteboard) {
          // Navigate to the whiteboard at its new path (keeps .whiteboard extension)
          navigateToWhiteboard(newPath);
        } else if (isDiagram) {
          // Navigate to the diagram at its new path (keeps .diagram extension)
          navigateToDiagram(newPath);
        } else {
          setSelectedPath(newPath);
        }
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
    openAttributesModal();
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
      const root = getCurrentRootPath() || undefined;
      const result = await batchTrash(paths, root);
      clearMultiSelection();
      await refreshTree();
      if (result.failed.length > 0) {
        showToast(`${result.failed.length} of ${paths.length} item(s) failed to trash.`);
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
      'background: var(--color-surface-primary, #ffffff);' +
      'border: 1px solid var(--color-border-focus, #3b82f6);' +
      'color: var(--color-text-primary, #374151);' +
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

    // Skip if the source is already at the target path (no-op move)
    if (sourcePath === targetPath) return;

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
    if (success && wasSelected) {
      setSelectedPath(targetPath);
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
      // Navigate to the newly created database
      navigateToDatabase(response.path);
    }, node.path);
    showAddMenu = false;
  }

  function handleAddWhiteboard(): void {
    showAddMenu = false;
    openCreateWhiteboardModal(node.path);
  }

  function handleAddDiagram(): void {
    showAddMenu = false;
    openCreateDiagramModal(node.path);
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
      <button class="context-menu-item" onclick={startRename}>✏️ Rename</button>
      {#if !isFolder}
        <button class="context-menu-item" onclick={handleAttributes}>📋 Attributes</button>
        <button class="context-menu-item" onclick={handleExportNote}>⬇️ Export Note</button>
      {/if}
      {#if isFolder}
        <div class="context-menu-separator"></div>
        <button class="context-menu-item" onclick={handleImportFilesHere}>📥 Import Files Here</button>
        <button class="context-menu-item" onclick={handleImportFolderHere}>📂 Import Folder Here</button>
        <button class="context-menu-item" onclick={handleImportZipHere}>📦 Import from ZIP Here</button>
        <div class="context-menu-separator"></div>
        <button class="context-menu-item" onclick={handleExportFolderZip}>⬇️ Export as ZIP</button>
        <div class="context-menu-separator"></div>
      {/if}
      <button class="context-menu-item" onclick={handleMakeTemplate}>📋 Make Template</button>
      <button class="context-menu-item delete" onclick={handleDelete}>🗑️ Delete</button>
    </div>
  </div>
{/if}

  <div
    class="tree-node"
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
    style="padding-left: {depth * 20 + 8}px"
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
        <span class="arrow" class:expanded>{expanded ? '▼' : '▶'}</span>
      </button>
    {:else}
      <span class="arrow-spacer"></span>
    {/if}

    <!-- Icon -->
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <span
      class="icon"
      class:has-overview={hasOverview}
      class:has-custom-icon={!!node.icon}
      role="button"
      tabindex="0"
      aria-label="Change icon"
      aria-haspopup="dialog"
      onclick={(e) => {
        e.stopPropagation();
        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
        emojiPickerPos = { x: rect.left, y: rect.bottom + 4 };
        showEmojiPicker = !showEmojiPicker;
      }}
      onkeydown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.stopPropagation();
          e.preventDefault();
          const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
          emojiPickerPos = { x: rect.left, y: rect.bottom + 4 };
          showEmojiPicker = !showEmojiPicker;
        }
      }}
    >{node.icon ?? (isFolder ? (hasOverview ? '📂' : '📁') : isDatabase ? '🗃️' : isWhiteboard ? '🎨' : isDiagram ? '🔀' : '📄')}</span>
    {#if showEmojiPicker}
      <EmojiPicker
        x={emojiPickerPos.x}
        y={emojiPickerPos.y}
        currentIcon={node.icon ?? null}
        onSelect={async (emoji: string | null) => {
          try {
            await setIconForPath(node.path, emoji);
            showEmojiPicker = false;
          } catch (err) {
            showToast(err instanceof Error ? err.message : 'Failed to set icon');
          }
        }}
        onClose={() => { showEmojiPicker = false; }}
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
            <button class="action-btn" onclick={toggleAddMenu} title="Add sub-item">➕</button>
            {#if showAddMenu}
              <!-- svelte-ignore a11y_no_static_element_interactions -->
              <div class="click-overlay" onclick={closeAddMenu} onkeydown={handleAddMenuKeydown}></div>
              <div class="add-menu">
                <button class="add-menu-item" onclick={handleAddNote}>📄 New Note</button>
                <button class="add-menu-item" onclick={handleAddFolder}>📁 New Folder</button>
                <button class="add-menu-item" onclick={handleAddDatabase}>🗃️ New Database</button>
                <button class="add-menu-item" onclick={handleAddWhiteboard}>🎨 New Whiteboard</button>
                <button class="add-menu-item" onclick={handleAddDiagram}>🔀 New Diagram</button>
                <div class="add-menu-separator"></div>
                <button class="add-menu-item" onclick={handleImportFilesHere}>📥 Import Files</button>
                <button class="add-menu-item" onclick={handleImportFolderHere}>📂 Import Folder</button>
                <button class="add-menu-item" onclick={handleImportZipHere}>📦 Import from ZIP</button>
                <div class="add-menu-separator"></div>
                <button class="add-menu-item" onclick={handleExportFolderZip}>⬇️ Export as ZIP</button>
              </div>
            {/if}
          </span>
        {/if}
        <button class="action-btn" onclick={handleRenameClick} title="Rename">✏️</button>
        <button class="action-btn delete-btn" onclick={handleDeleteClick} title="Delete">🗑️</button>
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
    gap: 4px;
    padding-top: 2px;
    padding-bottom: 2px;
    padding-right: 8px;
    border-radius: var(--border-radius-sm);
    cursor: pointer;
    min-height: 28px;
  }

  .node-row:hover {
    background-color: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }

  .selected .node-row {
    background-color: var(--color-drag-over, rgba(59, 130, 246, 0.15));
    font-weight: 500;
  }

  .multi-selected .node-row {
    background-color: var(--color-surface-multi-selected, rgba(99, 102, 241, 0.12));
    border-left: 3px solid var(--color-primary, #6366f1);
    margin-left: -3px;
    padding-right: 8px;
  }


  .drag-over-external .node-row {
    background-color: var(--color-drag-external, rgba(16, 185, 129, 0.2));
    outline: 2px dashed var(--color-drag-external-border, #10b981);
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
    background-color: var(--color-drag-indicator, #3b82f6);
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
    background-color: var(--color-drag-indicator, #3b82f6);
    border-radius: var(--border-radius-sm);
  }

  .drag-inside .node-row {
    background-color: var(--color-drag-over, rgba(59, 130, 246, 0.15));
    outline: 2px solid var(--color-drag-indicator, #3b82f6);
    outline-offset: -2px;
  }

  .drag-invalid .node-row {
    background-color: var(--color-drag-invalid-bg, rgba(239, 68, 68, 0.15));
    outline: 2px solid var(--color-drag-invalid-border, #dc2626);
    outline-offset: -2px;
  }

  .arrow-btn {
    background: none;
    border: none;
    cursor: pointer;
    padding: 0;
    font-size: 10px;
    line-height: 1;
    width: 16px;
    text-align: center;
    flex-shrink: 0;
    color: var(--color-text-primary, #374151);
  }

  .arrow {
    display: inline-block;
    transition: transform 0.15s ease;
  }

  .arrow.expanded {
    transform: none;
  }

  .arrow-spacer {
    width: 16px;
    flex-shrink: 0;
  }

  .icon {
    font-size: 14px;
    flex-shrink: 0;
    line-height: 1;
    cursor: pointer;
    border-radius: var(--border-radius-sm);
    transition: background-color 0.15s;
  }

  .icon:hover {
    background-color: var(--color-surface-hover);
  }

  .has-custom-icon {
    font-size: 15px;
  }

  .name-btn {
    flex: 1;
    background: none;
    border: none;
    cursor: pointer;
    text-align: left;
    padding: 0;
    font-size: 13px;
    color: var(--color-text-primary, #374151);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }

  .selected .name-btn {
    color: var(--color-interactive-active, #1d4ed8);
  }

  .rename-input {
    flex: 1;
    border: 1px solid var(--color-border-focus, #3b82f6);
    border-radius: var(--border-radius-sm);
    padding: 1px 4px;
    font-size: 13px;
    outline: none;
    min-width: 0;
  }

  .metadata {
    display: flex;
    gap: 8px;
    font-size: 11px;
    color: var(--color-text-tertiary, #9ca3af);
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
    background: none;
    border: none;
    cursor: pointer;
    padding: 2px 4px;
    font-size: 12px;
    border-radius: var(--border-radius-sm);
    line-height: 1;
  }

  .action-btn:hover {
    background-color: var(--color-surface-hover-strong, rgba(0, 0, 0, 0.08));
  }

  .delete-btn:hover {
    background-color: var(--color-danger-ghost, rgba(239, 68, 68, 0.15));
  }

  .children {
    /* Children are indented via padding-left on each node-row */
  }

  /* Context menu */
  .context-menu {
    position: fixed;
    background: var(--color-surface-primary, #ffffff);
    border: 1px solid var(--color-border-menu, #ddd);
    border-radius: var(--border-radius-md);
    box-shadow: var(--shadow-dropdown, 0 4px 12px rgba(0, 0, 0, 0.15));
    padding: 4px 0;
    min-width: 150px;
    z-index: var(--z-index-modal);
  }

  .context-menu-item {
    display: block;
    width: 100%;
    padding: 8px 12px;
    background: none;
    border: none;
    cursor: pointer;
    text-align: left;
    font-size: 13px;
    color: var(--color-text-primary, #374151);
  }

  .context-menu-item:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }

  .context-menu-item.delete {
    color: var(--color-danger, #dc2626);
  }

  .context-menu-item.delete:hover {
    background: var(--color-danger-ghost-subtle, rgba(239, 68, 68, 0.1));
  }

  .context-menu-separator {
    height: 1px;
    background: var(--color-border-primary, #e5e7eb);
    margin: 4px 0;
  }

  /* Add menu (dropdown from + button on folders) */
  .add-menu {
    position: absolute;
    right: 0;
    top: 100%;
    background: var(--color-surface-primary, #ffffff);
    border: 1px solid var(--color-border-menu, #ddd);
    border-radius: var(--border-radius-md);
    box-shadow: var(--shadow-dropdown, 0 4px 12px rgba(0, 0, 0, 0.15));
    padding: 4px 0;
    min-width: 150px;
    z-index: var(--z-index-modal);
  }

  .add-menu-item {
    display: block;
    width: 100%;
    padding: 8px 12px;
    background: none;
    border: none;
    cursor: pointer;
    text-align: left;
    font-size: 13px;
    color: var(--color-text-primary, #374151);
  }

  .add-menu-item:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }

  .add-menu-separator {
    height: 1px;
    background: var(--color-border-primary, #e5e7eb);
    margin: 4px 0;
  }
</style>

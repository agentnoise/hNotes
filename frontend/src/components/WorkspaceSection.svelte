<script lang="ts">
  /**
   * WorkspaceSection — Workspace management settings section.
   *
   * Features:
   * - List all workspaces with name, root path, and active indicator
   * - Create a new workspace (name + root path form with OS directory picker)
   * - Edit workspace name and root path
   * - Delete workspace with confirmation (does not delete notes on disk)
   * - Set active workspace by clicking in the list
   * - Uses existing ConfirmModal patterns from the app
   */
  import {
    getWorkspaces,
    getActiveWorkspaceId,
    setActiveWorkspace,
    createWorkspace,
    updateWorkspace,
    deleteWorkspace,
    getActiveWorkspace,
  } from '@stores/workspaceStore.svelte';
  import { rebuildIndexes } from '@api/client';
  import { showToast } from '@stores/toast.svelte';
  import {
    STARTER_FOLDERS_HINT,
    STARTER_FOLDERS_LABEL,
    starterFoldersMessage,
  } from '@utils/starterFolders';
  import { isWorkspaceCreateRequested, consumeWorkspaceCreateRequest } from '@stores/settings.svelte';
  import { isAbsolutePath } from '@utils/pathUtils';
  import ConfirmModal from './ConfirmModal.svelte';
  import DirectoryBrowserModal from './DirectoryBrowserModal.svelte';
  import StorageWarning from './StorageWarning.svelte';
  import Pencil from 'lucide-svelte/icons/pencil';
  import Trash2 from 'lucide-svelte/icons/trash-2';
  import type { Workspace } from '@app-types/index';

  // Reactive derived values from store getters
  const workspaces = $derived(getWorkspaces());
  const activeWorkspaceId = $derived(getActiveWorkspaceId());

  // UI state
  let editingWorkspace = $state<Workspace | null>(null);
  let creatingNew = $state(false);
  let formName = $state('');
  let formRootPath = $state('');
  /** §73 — new workspaces start with Inbox / Projects / Journal / Learning. */
  let starterFolders = $state(true);
  let formError = $state<string | null>(null);
  let saving = $state(false);

  // Delete confirmation modal
  let showDeleteConfirm = $state(false);
  let deleteTarget = $state<Workspace | null>(null);

  // Directory browser modal
  let showDirectoryBrowser = $state(false);

  /** Rebuilding the active workspace's tag, search and task indexes. */
  let rebuilding = $state(false);

  async function handleRebuildIndexes(): Promise<void> {
    const workspace = getActiveWorkspace();
    if (!workspace || rebuilding) return;
    rebuilding = true;
    try {
      const r = await rebuildIndexes(workspace.root_path);
      const removed = r.removed > 0 ? `, ${r.removed} removed` : '';
      showToast(`Indexes rebuilt: ${r.updated} note${r.updated === 1 ? '' : 's'} read${removed}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not rebuild the indexes');
    } finally {
      rebuilding = false;
    }
  }

  // Watch for workspace create request from WorkspaceSwitcher shortcut
  $effect(() => {
    if (isWorkspaceCreateRequested()) {
      consumeWorkspaceCreateRequest();
      openCreateForm();
    }
  });

  /** Open the create form */
  function openCreateForm(): void {
    creatingNew = true;
    editingWorkspace = null;
    formName = '';
    formRootPath = '';
    formError = null;
    starterFolders = true;
    requestAnimationFrame(() => {
      document.getElementById('workspace-name-input')?.focus();
    });
  }

  /** Open the edit form for an existing workspace */
  function openEditForm(workspace: Workspace): void {
    editingWorkspace = workspace;
    creatingNew = false;
    formName = workspace.name;
    formRootPath = workspace.root_path;
    formError = null;
    requestAnimationFrame(() => {
      document.getElementById('workspace-name-input')?.focus();
    });
  }

  /** Cancel form */
  function cancelForm(): void {
    creatingNew = false;
    editingWorkspace = null;
    formName = '';
    formRootPath = '';
    formError = null;
  }

  /** Open the directory browser modal to choose a folder on the backend host. */
  function handlePickDirectory(): void {
    showDirectoryBrowser = true;
  }

  function handleDirectorySelected(path: string): void {
    formRootPath = path;
    formError = null;
    showDirectoryBrowser = false;
  }

  /** Validate and submit the form */
  async function handleSubmit(): Promise<void> {
    const trimmedName = formName.trim();
    const trimmedRootPath = formRootPath.trim();

    if (!trimmedName) {
      formError = 'Name is required';
      return;
    }
    if (trimmedName.length > 100) {
      formError = 'Name must be 100 characters or less';
      return;
    }
    if (!trimmedRootPath) {
      formError = 'Root path is required';
      return;
    }
    if (!isAbsolutePath(trimmedRootPath)) {
      formError =
        'Root path must be an absolute path (e.g., /home/user/MyNotes or C:\\Users\\You\\Notes)';
      return;
    }

    // Check for duplicate name (excluding the workspace being edited)
    const duplicate = workspaces.find(
      (ws) => ws.name.toLowerCase() === trimmedName.toLowerCase() && ws.id !== editingWorkspace?.id,
    );
    if (duplicate) {
      formError = 'A workspace with this name already exists';
      return;
    }

    saving = true;
    formError = null;

    try {
      if (editingWorkspace) {
        // initialize: true matters only when root_path is changing to a
        // directory that has no marker yet — backend ignores it otherwise.
        // The user has gone through the choose-folder flow, so opt in.
        const rootChanged = trimmedRootPath !== editingWorkspace.root_path;
        await updateWorkspace(editingWorkspace.id, {
          name: trimmedName,
          root_path: trimmedRootPath,
          ...(rootChanged ? { initialize: true } : {}),
        });
        showToast(`Workspace "${trimmedName}" updated`);
      } else {
        const ws = await createWorkspace(trimmedName, trimmedRootPath, {
          setActive: false,
          starterFolders,
        });
        showToast(
          starterFoldersMessage(starterFolders, ws.starter_folders) ??
            `Workspace "${trimmedName}" created`,
        );
      }
      cancelForm();
    } catch (err) {
      formError = err instanceof Error ? err.message : 'Failed to save workspace';
    } finally {
      saving = false;
    }
  }

  /** Initiate delete confirmation */
  function promptDelete(workspace: Workspace): void {
    deleteTarget = workspace;
    showDeleteConfirm = true;
  }

  /** Confirm deletion */
  async function handleDeleteConfirm(): Promise<void> {
    if (!deleteTarget) return;
    const name = deleteTarget.name;
    try {
      await deleteWorkspace(deleteTarget.id);
      showToast(`Workspace "${name}" deleted`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to delete workspace');
    }
    showDeleteConfirm = false;
    deleteTarget = null;
  }

  /** Set workspace as active — only if click originated on the item itself, not a button */
  function handleSetActive(id: string): void {
    if (id === activeWorkspaceId) return;
    setActiveWorkspace(id).catch((err: unknown) => {
      showToast(err instanceof Error ? err.message : 'Failed to switch workspace');
    });
  }
</script>

<div class="workspace-section">
  <h2 class="section-heading">Workspaces</h2>

  <!-- Workspace List -->
  <div class="workspace-list">
    {#each workspaces as workspace (workspace.id)}
      <div
        class="workspace-item"
        class:active={workspace.id === activeWorkspaceId}
      >
        <button
          type="button"
          class="workspace-info"
          aria-pressed={workspace.id === activeWorkspaceId}
          onclick={() => handleSetActive(workspace.id)}
        >
          <span class="workspace-name">
            {workspace.name}
            {#if workspace.id === activeWorkspaceId}
              <span class="active-badge">Active</span>
            {/if}
          </span>
          <span class="workspace-path">{workspace.root_path}</span>
        </button>
        <div class="workspace-actions" role="group" aria-label="Workspace actions">
          <button
            class="action-btn edit-btn"
            onclick={() => openEditForm(workspace)}
            aria-label="Edit {workspace.name}"
            title="Edit"
          ><Pencil size={14} strokeWidth={1.75} /></button>
          <button
            class="action-btn delete-btn"
            onclick={() => promptDelete(workspace)}
            aria-label="Delete {workspace.name}"
            title="Delete"
          ><Trash2 size={14} strokeWidth={1.75} /></button>
        </div>
      </div>
      <StorageWarning path={workspace.root_path} />
    {/each}

    {#if workspaces.length === 0}
      <div class="workspace-empty">No workspaces found.</div>
    {/if}
  </div>

  <!-- Create Workspace Button / Form -->
  {#if creatingNew || editingWorkspace}
    <div class="workspace-form" role="region" aria-label="Workspace form">
      <h3 class="form-title">
        {editingWorkspace ? `Edit "${editingWorkspace.name}"` : 'Create Workspace'}
      </h3>

      <div class="form-group">
        <label for="workspace-name-input" class="form-label">Name</label>
        <input
          id="workspace-name-input"
          type="text"
          class="form-input"
          bind:value={formName}
          placeholder="My Workspace"
          maxlength="100"
        />
      </div>

      <div class="form-group">
        <label for="workspace-root-input" class="form-label">Root Path</label>
        <div class="root-path-row">
          <input
            id="workspace-root-input"
            type="text"
            class="form-input"
            bind:value={formRootPath}
            placeholder="/home/user/MyNotes"
          />
          <button
            class="choose-folder-btn"
            onclick={handlePickDirectory}
            type="button"
          >Browse...</button>
        </div>
        <span class="form-hint">Type the absolute path or use "Browse" to navigate the server's filesystem.</span>
        {#if formRootPath.trim() !== editingWorkspace?.root_path}
          <StorageWarning path={formRootPath} />
        {/if}
      </div>

      {#if !editingWorkspace}
        <div class="form-group">
          <label class="starter-check">
            <input type="checkbox" bind:checked={starterFolders} />
            {STARTER_FOLDERS_LABEL}
          </label>
          <span class="form-hint">{STARTER_FOLDERS_HINT}</span>
        </div>
      {/if}

      {#if formError}
        <p class="error-text" role="alert">{formError}</p>
      {/if}

      <div class="form-actions">
        <button class="cancel-btn" onclick={cancelForm} disabled={saving}>Cancel</button>
        <button class="save-btn" onclick={handleSubmit} disabled={saving}>
          {saving ? 'Saving…' : (editingWorkspace ? 'Update' : 'Create')}
        </button>
      </div>
    </div>
  {:else}
    <button class="create-btn" onclick={openCreateForm}>
      + Create Workspace
    </button>
  {/if}

  {#if activeWorkspaceId}
    <div class="index-block">
      <h3 class="form-title">Tags and search</h3>
      <span class="form-hint">
        Re-reads every note of the active workspace into tags, search and open tasks, and drops
        notes that no longer exist. hnotes does this by itself after a git pull and at startup; use
        it if tags or search seem out of date after editing notes outside hnotes.
      </span>
      <button class="btn-cancel rebuild-btn" onclick={handleRebuildIndexes} disabled={rebuilding}>
        {rebuilding ? 'Rebuilding…' : 'Rebuild indexes'}
      </button>
    </div>
  {/if}
</div>

<!-- Delete Confirmation Modal -->
<ConfirmModal
  isOpen={showDeleteConfirm}
  title="Delete Workspace"
  message="Are you sure you want to delete workspace &quot;{deleteTarget?.name ?? ''}&quot;? This will not delete notes on disk."
  confirmLabel="Delete"
  destructive={true}
  onConfirm={handleDeleteConfirm}
  onCancel={() => { showDeleteConfirm = false; deleteTarget = null; }}
/>

<!-- Directory Browser Modal -->
<DirectoryBrowserModal
  isOpen={showDirectoryBrowser}
  initialPath={formRootPath || undefined}
  onSelect={handleDirectorySelected}
  onCancel={() => { showDirectoryBrowser = false; }}
/>

<style>
  .workspace-section {
    padding: 8px 0;
  }

  .section-heading {
    font-size: 18px;
    font-weight: 600;
    color: var(--color-text-primary);
    margin: 0 0 16px 0;
  }

  .workspace-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-bottom: 16px;
  }

  .workspace-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 12px 0 0;
    border-radius: var(--border-radius-md);
    border: 1px solid var(--color-border-primary);
    background: var(--color-surface-primary);
    transition: background 0.1s ease;
  }

  .workspace-item:hover {
    background: var(--color-surface-hover);
  }

  .workspace-item.active {
    background: var(--color-surface-active);
    border-color: var(--color-border-focus);
  }

  .workspace-info {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1;
    min-width: 0;
    padding: 10px 12px;
    border: none;
    background: none;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .workspace-name {
    font-size: 14px;
    font-weight: 500;
    color: var(--color-text-primary);
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .active-badge {
    font-size: 11px;
    font-weight: 600;
    color: var(--color-primary);
    background: var(--color-surface-active);
    border: 1px solid var(--color-border-focus);
    border-radius: var(--border-radius-sm);
    padding: 1px 6px;
    line-height: 1;
    vertical-align: middle;
  }

  .workspace-path {
    font-size: 12px;
    color: var(--color-text-tertiary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .workspace-actions {
    display: flex;
    gap: 4px;
    flex-shrink: 0;
  }

  .action-btn {
    background: none;
    border: none;
    cursor: pointer;
    padding: 4px 6px;
    font-size: 14px;
    border-radius: var(--border-radius-sm);
    line-height: 1;
    transition: background 0.1s ease;
    color: var(--color-text-secondary);
  }

  .action-btn:hover {
    background: var(--color-surface-hover);
  }

  .delete-btn:hover {
    color: var(--color-danger);
    background: var(--color-danger-light);
  }

  .workspace-empty {
    font-size: 14px;
    color: var(--color-text-tertiary);
    font-style: italic;
    padding: 16px 0;
    text-align: center;
  }

  .create-btn {
    width: 100%;
    padding: 10px 16px;
    font-size: 14px;
    font-weight: 500;
    color: var(--color-primary);
    background: var(--color-surface-primary);
    border: 1px dashed var(--color-border-focus);
    border-radius: var(--border-radius-md);
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .create-btn:hover {
    background: var(--color-surface-active);
  }

  .workspace-form {
    margin-top: 16px;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-lg);
    padding: 16px;
    background: var(--color-surface-secondary);
  }

  .form-title {
    font-size: 15px;
    font-weight: 600;
    color: var(--color-text-primary);
    margin: 0 0 12px 0;
  }

  .form-group {
    margin-bottom: 12px;
  }

  .form-label {
    display: block;
    font-size: 13px;
    font-weight: 500;
    color: var(--color-text-secondary);
    margin-bottom: 4px;
  }

  .form-input {
    width: 100%;
    padding: 8px 12px;
    font-size: 14px;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-md);
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    box-sizing: border-box;
  }

  .form-input:focus {
    outline: 2px solid var(--color-border-focus);
    outline-offset: 2px;
  }

  .index-block {
    margin-top: 24px;
    padding-top: 16px;
    border-top: 1px solid var(--color-border-primary);
  }

  .rebuild-btn {
    margin-top: 10px;
  }

  .form-hint {
    display: block;
    font-size: 12px;
    color: var(--color-text-tertiary);
    margin-top: 4px;
  }

  .error-text {
    font-size: 13px;
    color: var(--color-danger);
    margin: 0 0 12px 0;
  }

  .form-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 8px;
  }

  .cancel-btn {
    padding: 8px 16px;
    font-size: 14px;
    font-weight: 500;
    color: var(--color-text-secondary);
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-md);
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .cancel-btn:hover {
    background: var(--color-surface-hover);
  }

  .cancel-btn:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .save-btn {
    padding: 8px 16px;
    font-size: 14px;
    font-weight: 500;
    color: var(--color-text-inverse);
    background: var(--color-primary);
    border: none;
    border-radius: var(--border-radius-md);
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .save-btn:hover:not(:disabled) {
    background: var(--color-primary-dark);
  }

  .save-btn:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .root-path-row {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .root-path-row .form-input {
    flex: 1;
  }

  .choose-folder-btn {
    padding: 8px 14px;
    font-size: 13px;
    font-weight: 500;
    color: var(--color-text-primary);
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-md);
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.15s ease;
  }

  .choose-folder-btn:hover {
    background: var(--color-surface-hover);
  }

  .starter-check {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    color: var(--color-text-primary);
    cursor: pointer;
  }
</style>
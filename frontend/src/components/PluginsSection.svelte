<script lang="ts">
  import { getPlugins, loadPlugins, installPlugin, togglePlugin, removePlugin } from '@stores/plugins.svelte';
  import { showToast } from '@stores/toast.svelte';
  import { syncPluginClients } from '@utils/pluginLoader';
  import ConfirmModal from './ConfirmModal.svelte';

  const plugins = $derived(getPlugins());

  $effect(() => {
    loadPlugins();
    void syncPluginClients();
  });

  /** Toggle a plugin enabled/disabled and re-sync the client JS loader so
   *  slash commands / settings panels are added (enable) or removed
   *  (disable) without requiring a page reload. */
  async function handleToggle(id: string, enabled: boolean): Promise<void> {
    try {
      await togglePlugin(id, enabled);
      await syncPluginClients();
    } catch (err) {
      showToast(`Failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    }
  }

  let installing = $state(false);
  let installError = $state('');
  let fileInput: HTMLInputElement;

  let revokeId = $state('');
  let revokeName = $state('');
  let showRemoveConfirm = $state(false);

  async function handleFileSelect() {
    const file = fileInput.files?.[0];
    if (!file) return;
    installing = true;
    installError = '';
    try {
      await installPlugin(file);
      showToast(`Plugin installed: ${file.name}`);
    } catch (err) {
      installError = err instanceof Error ? err.message : 'Installation failed';
      showToast(`Installation failed: ${installError}`);
    }
    installing = false;
    fileInput.value = '';
  }

  function promptRemove(id: string, name: string) {
    revokeId = id;
    revokeName = name;
    showRemoveConfirm = true;
  }

  async function handleRemove() {
    try {
      await removePlugin(revokeId);
      // Drop any in-memory hooks (slash commands etc.) from the now-gone
      // plugin; new state is "no plugins of this id" so syncPluginClients
      // will unload it.
      await syncPluginClients();
      showToast('Plugin removed');
    } catch (err) {
      showToast(`Failed to remove: ${err instanceof Error ? err.message : 'unknown error'}`);
    }
    showRemoveConfirm = false;
    revokeId = '';
    revokeName = '';
  }

  function formatStatus(status: string): string {
    return status.charAt(0).toUpperCase() + status.slice(1);
  }
</script>

<div class="plugins-section">
  <h2 class="modal-title">Plugins</h2>
  <p class="section-desc">
    Extend hnotes with community plugins. Upload a ZIP file containing a
    <code>manifest.json</code> and optional WASM/JS modules.
  </p>

  {#if showRemoveConfirm}
    <ConfirmModal
      isOpen={showRemoveConfirm}
      title="Remove Plugin"
      message="Are you sure you want to remove &quot;{revokeName}&quot;? This cannot be undone."
      confirmLabel="Remove"
      onConfirm={handleRemove}
      onCancel={() => { showRemoveConfirm = false; revokeId = ''; }}
    />
  {/if}

  <div class="plugins-actions">
    <button class="btn-confirm" onclick={() => fileInput.click()} disabled={installing}>
      {installing ? 'Installing...' : '+ Install Plugin'}
    </button>
    <input
      type="file"
      bind:this={fileInput}
      accept=".zip"
      onchange={handleFileSelect}
      class="file-input"
    />
  </div>

  {#if installError}
    <p class="error-message">{installError}</p>
  {/if}

  {#if plugins.length === 0}
    <p class="empty-message">No plugins installed yet.</p>
  {:else}
    <div class="plugins-table">
      <div class="plugins-table-header">
        <span class="col-name">Name</span>
        <span class="col-version">Version</span>
        <span class="col-status">Status</span>
        <span class="col-server">Server</span>
        <span class="col-client">Client</span>
        <span class="col-actions"></span>
      </div>
      {#each plugins as plugin (plugin.id)}
        <div class="plugins-table-row">
          <span class="col-name">
            <span class="plugin-name">{plugin.name}</span>
            <span class="plugin-id">{plugin.id}</span>
          </span>
          <span class="col-version">{plugin.version}</span>
          <span class="col-status">
            <span class="status-badge status-{plugin.status}">{formatStatus(plugin.status)}</span>
          </span>
          <span class="col-server">{plugin.has_server ? '✓' : '—'}</span>
          <span class="col-client">{plugin.has_client ? '✓' : '—'}</span>
          <span class="col-actions">
            <button
              class="btn-sm toggle-btn"
              class:enabled={plugin.enabled}
              onclick={() => handleToggle(plugin.id, !plugin.enabled)}
            >
              {plugin.enabled ? 'Disable' : 'Enable'}
            </button>
            <button class="btn-danger btn-sm" onclick={() => promptRemove(plugin.id, plugin.name)}>
              Remove
            </button>
          </span>
        </div>
      {/each}
    </div>
  {/if}
</div>

<style>
  .plugins-section {
    padding: 1rem;
  }

  .section-desc {
    color: var(--color-text-secondary, #6b7280);
    font-size: 0.875rem;
    margin-bottom: 1rem;
    line-height: 1.5;
  }

  .section-desc code {
    font-family: var(--font-mono);
    font-size: 0.8125rem;
    background: var(--color-surface-tertiary, #f3f4f6);
    padding: 0.125rem 0.25rem;
    border-radius: 3px;
  }

  .plugins-actions {
    margin-bottom: 1rem;
    display: flex;
    gap: 0.5rem;
    align-items: center;
  }

  .file-input {
    display: none;
  }

  .btn-sm {
    font-size: 0.75rem;
    padding: 0.25rem 0.5rem;
  }

  .toggle-btn {
    background: var(--color-surface-secondary, #f9fafb);
    color: var(--color-text-primary, #374151);
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: 4px;
    cursor: pointer;
    font-size: 0.75rem;
    padding: 0.25rem 0.5rem;
    transition: background 0.15s;
  }

  .toggle-btn:hover {
    background: var(--color-surface-hover, rgba(0, 0, 0, 0.05));
  }

  .toggle-btn.enabled {
    background: color-mix(in srgb, var(--color-primary, #6366f1) 10%, transparent);
    color: var(--color-primary, #6366f1);
    border-color: color-mix(in srgb, var(--color-primary, #6366f1) 30%, transparent);
  }

  .plugins-table {
    border: 1px solid var(--color-border-primary, #e5e7eb);
    border-radius: 6px;
    overflow: hidden;
  }

  .plugins-table-header,
  .plugins-table-row {
    display: grid;
    grid-template-columns: 1.5fr 0.7fr 0.9fr 0.6fr 0.6fr auto;
    gap: 0.5rem;
    padding: 0.5rem 0.75rem;
    align-items: center;
    font-size: 0.8125rem;
  }

  .plugins-table-header {
    background: var(--color-surface-secondary, #f9fafb);
    font-weight: 600;
    color: var(--color-text-secondary, #6b7280);
    border-bottom: 1px solid var(--color-border-primary, #e5e7eb);
  }

  .plugins-table-row {
    border-bottom: 1px solid var(--color-border-primary, #e5e7eb);
  }

  .plugins-table-row:last-child {
    border-bottom: none;
  }

  .plugin-name {
    font-weight: 600;
  }

  .plugin-id {
    display: block;
    font-size: 0.6875rem;
    color: var(--color-text-tertiary, #9ca3af);
    font-family: var(--font-mono);
  }

  .status-badge {
    display: inline-block;
    padding: 0.125rem 0.375rem;
    border-radius: 4px;
    font-size: 0.6875rem;
    font-weight: 600;
    text-transform: capitalize;
  }

  .status-enabled {
    background: color-mix(in srgb, var(--color-success) 15%, transparent);
    color: var(--color-success);
  }

  .status-disabled {
    background: var(--color-surface-tertiary, #f3f4f6);
    color: var(--color-text-tertiary, #9ca3af);
  }

  .status-error {
    background: color-mix(in srgb, var(--color-danger, #dc2626) 15%, transparent);
    color: var(--color-danger, #dc2626);
  }

  .error-message {
    color: var(--color-danger, #dc2626);
    font-size: 0.8125rem;
    margin-bottom: 0.75rem;
  }

  .empty-message {
    color: var(--color-text-secondary, #6b7280);
    font-size: 0.875rem;
    text-align: center;
    padding: 2rem 0;
  }

  .col-actions {
    display: flex;
    gap: 0.375rem;
    justify-content: flex-end;
  }
</style>
<script lang="ts">
  import {
    getPlugins,
    loadPlugins,
    installPlugin,
    togglePlugin,
    removePlugin,
    savePluginSettings,
  } from '@stores/plugins.svelte';
  import { showToast } from '@stores/toast.svelte';
  import { syncPluginClients } from '@utils/pluginLoader';
  import { forgetRenderedFences } from '@utils/pluginFenceRenderers';
  import { initialFormValues, splitForSave, missingRequired } from '@utils/pluginSettings';
  import {
    getPluginDetail,
    getPluginRegistry,
    refreshPluginRegistry,
    installFromRegistry,
  } from '@api/client';
  import { getCurrentRootPath } from '@stores/fileTree.svelte';
  import type {
    PluginDetailResponse,
    RegistryPlugin,
  } from '@app-types/index';
  import ConfirmModal from './ConfirmModal.svelte';
  import PluginListSetting from './PluginListSetting.svelte';
  import PluginView from './PluginView.svelte';
  import Settings from 'lucide-svelte/icons/settings';
  import Check from 'lucide-svelte/icons/check';

  const plugins = $derived(getPlugins());

  $effect(() => {
    loadPlugins();
    void syncPluginClients();
  });

  /** Toggle a plugin enabled/disabled and re-sync the declared commands and
   *  fences (§81) so they are added or removed without a page reload. */
  async function handleToggle(id: string, enabled: boolean): Promise<void> {
    try {
      await togglePlugin(id, enabled);
      await syncPluginClients();
      // Collapse settings if we just disabled this plugin — its hook is
      // gone and the auto-form might be stale.
      if (!enabled && expandedPluginId === id) {
        expandedPluginId = null;
      }
    } catch (err) {
      showToast(`Failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    }
  }

  let installing = $state(false);
  let installError = $state('');
  let fileInput = $state<HTMLInputElement>();

  let revokeId = $state('');
  let revokeName = $state('');
  let showRemoveConfirm = $state(false);

  // ── §70 Store tab state ──────────────────────────────────────────────
  let tab = $state<'installed' | 'store'>('installed');
  let registry = $state<RegistryPlugin[] | null>(null);
  let registryConfigured = $state(true);
  let registryLoading = $state(false);
  let registryError = $state('');
  let installingId = $state<string | null>(null);

  async function loadStore(force = false): Promise<void> {
    registryLoading = true;
    registryError = '';
    try {
      const root = getCurrentRootPath() || undefined;
      const res = force ? await refreshPluginRegistry(root) : await getPluginRegistry(root);
      registryConfigured = res.configured;
      registry = res.plugins;
      registryError = res.error ?? '';
    } catch (e) {
      registry = [];
      registryError = e instanceof Error ? e.message : 'Could not load the store';
    } finally {
      registryLoading = false;
    }
  }

  function openStore(): void {
    tab = 'store';
    if (registry === null) void loadStore(false);
  }

  /** The installed version of a registry plugin, or null if not installed. */
  function installedVersion(id: string): string | null {
    return plugins.find((p) => p.id === id)?.version ?? null;
  }

  async function handleStoreInstall(entry: RegistryPlugin): Promise<void> {
    installingId = entry.id;
    const wasInstalled = installedVersion(entry.id) !== null;
    try {
      const root = getCurrentRootPath() || undefined;
      await installFromRegistry(entry.id, entry.latest, root);
      await loadPlugins();
      await syncPluginClients();
      showToast(
        wasInstalled
          ? `Updated ${entry.name} to ${entry.latest}`
          : `Installed ${entry.name} — enable it in the Installed tab`,
      );
    } catch (e) {
      showToast(e instanceof Error ? e.message : `Could not install ${entry.name}`);
    } finally {
      installingId = null;
    }
  }

  // ── Settings panel state ─────────────────────────────────────────────
  /** Plugin id whose settings are currently expanded, or null if none. */
  let expandedPluginId = $state<string | null>(null);
  /** Detail (with setting_defs) of the currently expanded plugin. */
  let expandedDetail = $state<PluginDetailResponse | null>(null);
  /** Current form values keyed by setting key — strings for the wire format. */
  let formValues = $state<Record<string, string>>({});
  /** Loading flag for the inline settings area. */
  let settingsLoading = $state(false);
  /** Saving flag for the Save button. */
  let settingsSaving = $state(false);

  async function handleFileSelect() {
    const file = fileInput?.files?.[0];
    if (!file) return;
    installing = true;
    installError = '';
    try {
      const known = new Set(getPlugins().map((p) => p.id));
      const installed = await installPlugin(file);
      // §82: uploading an installed plugin again updates it in place.
      showToast(
        installed && known.has(installed.id)
          ? `Plugin updated: ${installed.name} ${installed.version}`
          : `Plugin installed: ${installed?.name ?? file.name}`,
      );
    } catch (err) {
      installError = err instanceof Error ? err.message : 'Installation failed';
      showToast(`Installation failed: ${installError}`);
    }
    installing = false;
    if (fileInput) fileInput.value = '';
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
      if (expandedPluginId === revokeId) {
        expandedPluginId = null;
      }
      showToast('Plugin removed');
    } catch (err) {
      showToast(`Failed to remove: ${err instanceof Error ? err.message : 'unknown error'}`);
    }
    showRemoveConfirm = false;
    revokeId = '';
    revokeName = '';
  }

  /** Toggle the inline settings panel for one plugin. Fetches the detail
   *  (setting_defs + current settings) the first time the panel opens for
   *  a given plugin id; subsequent toggles are local. */
  async function toggleSettings(id: string): Promise<void> {
    if (expandedPluginId === id) {
      expandedPluginId = null;
      expandedDetail = null;
      return;
    }
    expandedPluginId = id;
    expandedDetail = null;
    formValues = {};
    settingsLoading = true;
    try {
      const root = getCurrentRootPath() || undefined;
      const detail = await getPluginDetail(id, root);
      // The workspace's settings, else the manifest defaults; secret
      // fields start empty (their values never reach the client).
      formValues = initialFormValues(detail.setting_defs ?? [], detail.settings);
      expandedDetail = detail;
    } catch (err) {
      showToast(`Failed to load settings: ${err instanceof Error ? err.message : 'unknown error'}`);
      expandedPluginId = null;
    } finally {
      settingsLoading = false;
    }
  }

  function setFormValue(key: string, value: string | undefined): void {
    const next = { ...formValues };
    if (value === undefined) delete next[key];
    else next[key] = value;
    formValues = next;
  }

  /** §81: after the plugin's settings view saved, re-read the form. */
  async function reloadExpanded(): Promise<void> {
    if (!expandedPluginId) return;
    try {
      const fresh = await getPluginDetail(expandedPluginId, getCurrentRootPath() || undefined);
      formValues = initialFormValues(fresh.setting_defs ?? [], fresh.settings);
      expandedDetail = fresh;
    } catch {
      /* the form keeps what it had */
    }
  }

  async function saveSettings(): Promise<void> {
    if (!expandedPluginId || !expandedDetail) return;
    const defs = expandedDetail.setting_defs ?? [];
    const missing = missingRequired(defs, formValues, expandedDetail.secrets_set ?? []);
    if (missing) {
      showToast(`"${missing.label}" is required`);
      return;
    }
    settingsSaving = true;
    try {
      const { settings, secrets } = splitForSave(defs, formValues);
      await savePluginSettings(expandedPluginId, settings, secrets);
      forgetRenderedFences(expandedPluginId);
      // Re-fetch so the form mirrors what the backend stored (and which
      // secrets are now saved).
      const root = getCurrentRootPath() || undefined;
      const fresh = await getPluginDetail(expandedPluginId, root);
      formValues = initialFormValues(fresh.setting_defs ?? [], fresh.settings);
      expandedDetail = fresh;
      showToast('Settings saved');
    } catch (e) {
      showToast(`Save failed: ${e instanceof Error ? e.message : 'unknown error'}`);
    } finally {
      settingsSaving = false;
    }
  }

  function formatStatus(status: string): string {
    return status.charAt(0).toUpperCase() + status.slice(1);
  }

  function permissionDescription(perm: string): string {
    switch (perm) {
      case 'read_notes':
        return 'Reads notes and files in your workspace.';
      case 'write_notes':
        return 'Creates and modifies notes and files in your workspace.';
      case 'read_databases':
        return 'Reads rows from your .hnotesdb databases.';
      case 'write_databases':
        return 'Can create new databases and insert rows.';
      case 'http_fetch':
        return 'Makes outbound HTTP requests (public hosts only by default).';
      case 'local_http_fetch':
        return 'Bypasses the SSRF guard — can reach private network hosts like 192.168.x.x and localhost. Only install plugins you trust to talk to your LAN.';
      case 'plugin_storage':
        return 'Keeps its own private files in your workspace (isolated from other plugins). No access to your notes.';
      case 'use_ai':
        return 'Sends prompts to your configured AI provider. The plugin never sees your API key, and this can be revoked on its own.';
      case 'subscribe_events':
        return 'Is notified when notes are created, saved, deleted, or renamed (including their content on save). It cannot block or change the edit.';
      case 'read_files':
        return 'Reads any file in your workspace (including binary files like PDFs and images).';
      case 'write_files':
        return 'Creates and overwrites any file in your workspace, including your notes. Only install plugins you trust.';
      case 'query':
        return 'Runs read-only queries over your notes and databases (the same engine as query blocks).';
      default:
        return perm;
    }
  }

</script>

<div class="plugins-section">
  <h2 class="modal-title">Plugins</h2>
  <p class="section-desc">
    Extend hnotes with community plugins. Upload a ZIP file containing a
    <code>manifest.json</code>, its server WASM and any HTML views. Plugins
    don't run code in this page: views run in a locked-down frame. A plugin is
    installed once for the server, then enabled and set up separately in
    each workspace; this list shows the current workspace.
  </p>

  <div class="plugins-tabs" role="tablist">
    <button
      class="plugins-tab"
      class:active={tab === 'installed'}
      role="tab"
      aria-selected={tab === 'installed'}
      onclick={() => (tab = 'installed')}
    >Installed</button>
    <button
      class="plugins-tab"
      class:active={tab === 'store'}
      role="tab"
      aria-selected={tab === 'store'}
      onclick={openStore}
    >Store</button>
  </div>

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

  {#if tab === 'installed'}
  <div class="plugins-actions">
    <button class="btn-confirm" onclick={() => fileInput?.click()} disabled={installing}>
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
            {#if plugin.legacy_server || plugin.legacy_client}
              <span
                class="status-badge status-legacy"
                title={plugin.legacy_server
                  ? 'Built for an older hnotes: it no longer runs. Install an update.'
                  : 'Built for an older hnotes: its app code no longer runs. Its server part still works. Install an update.'}
              >Needs update</span>
            {/if}
          </span>
          <span class="col-server">{#if plugin.has_server}<Check size={13} strokeWidth={2} />{:else}—{/if}</span>
          <span class="col-client">{#if plugin.has_client}<Check size={13} strokeWidth={2} />{:else}—{/if}</span>
          <span class="col-actions">
            <button
              class="btn-sm gear-btn"
              class:active={expandedPluginId === plugin.id}
              title="Settings"
              aria-label="Settings"
              aria-expanded={expandedPluginId === plugin.id}
              onclick={() => toggleSettings(plugin.id)}
            ><Settings size={14} strokeWidth={1.75} /></button>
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

        {#if expandedPluginId === plugin.id}
          <div class="settings-panel" role="region" aria-label="Plugin settings">
            {#if expandedDetail && (expandedDetail.permissions ?? []).length > 0}
              <div class="permissions-list" role="group" aria-label="Granted permissions">
                <span class="permissions-label">Granted permissions:</span>
                {#each expandedDetail.permissions as perm (perm)}
                  <span
                    class="perm-badge"
                    class:perm-badge--warning={perm === 'local_http_fetch' || perm === 'write_databases' || perm === 'write_files'}
                    title={permissionDescription(perm)}
                  >{perm}</span>
                {/each}
              </div>
            {/if}
            {#if settingsLoading}
              <p class="settings-info">Loading settings…</p>
            {:else if expandedDetail && (expandedDetail.setting_defs ?? []).length > 0}
              <form class="settings-form" onsubmit={(e) => { e.preventDefault(); void saveSettings(); }}>
                {#each expandedDetail.setting_defs ?? [] as def (def.key)}
                  {#if def.type === 'list'}
                    <PluginListSetting
                      {def}
                      values={formValues}
                      secretsSet={expandedDetail.secrets_set ?? []}
                      onset={setFormValue}
                    />
                  {:else}
                  <label class="settings-field">
                    <span class="settings-field-label">
                      {def.label}
                      {#if def.required}<span class="required" title="Required">*</span>{/if}
                    </span>
                    {#if def.type === 'boolean'}
                      <input
                        type="checkbox"
                        checked={formValues[def.key] === 'true'}
                        oninput={(e) => setFormValue(def.key, (e.currentTarget as HTMLInputElement).checked ? 'true' : 'false')}
                      />
                    {:else if def.type === 'select'}
                      <select
                        value={formValues[def.key] ?? ''}
                        onchange={(e) => setFormValue(def.key, (e.currentTarget as HTMLSelectElement).value)}
                      >
                        {#if !def.required}<option value="">—</option>{/if}
                        {#each def.options ?? [] as opt (opt)}
                          <option value={opt}>{opt}</option>
                        {/each}
                      </select>
                    {:else if def.secret}
                      <input
                        type="password"
                        autocomplete="off"
                        placeholder={(expandedDetail.secrets_set ?? []).includes(def.key) ? 'Saved (type to replace)' : 'Not set'}
                        value={formValues[def.key] ?? ''}
                        oninput={(e) => setFormValue(def.key, (e.currentTarget as HTMLInputElement).value)}
                      />
                      <span class="settings-field-hint">Kept on the server, never in the workspace or git.</span>
                    {:else if def.type === 'number'}
                      <input
                        type="number"
                        value={formValues[def.key] ?? ''}
                        oninput={(e) => setFormValue(def.key, (e.currentTarget as HTMLInputElement).value)}
                      />
                    {:else}
                      <input
                        type="text"
                        value={formValues[def.key] ?? ''}
                        oninput={(e) => setFormValue(def.key, (e.currentTarget as HTMLInputElement).value)}
                      />
                    {/if}
                  </label>
                  {/if}
                {/each}
                <div class="settings-form-actions">
                  <button class="btn-confirm btn-sm" type="submit" disabled={settingsSaving}>
                    {settingsSaving ? 'Saving…' : 'Save'}
                  </button>
                  <button class="btn-sm" type="button" onclick={() => toggleSettings(plugin.id)}>
                    Close
                  </button>
                </div>
              </form>
            {:else if !expandedDetail?.client?.settings_view}
              <p class="settings-info">This plugin has no settings.</p>
            {/if}
            {#if !settingsLoading && expandedDetail?.client?.settings_view && !expandedDetail.legacy_client && !expandedDetail.legacy_server}
              <PluginView
                pluginId={expandedDetail.id}
                view={expandedDetail.client.settings_view}
                kind="settings"
                endpoints={expandedDetail.server?.endpoints ?? []}
                initialHeight={220}
                title="{expandedDetail.name} settings"
                onSaved={reloadExpanded}
              />
            {/if}
          </div>
        {/if}
      {/each}
    </div>
  {/if}
  {/if}

  {#if tab === 'store'}
    <div class="store-actions">
      <button class="btn-sm" onclick={() => loadStore(true)} disabled={registryLoading}>
        {registryLoading ? 'Refreshing…' : 'Refresh'}
      </button>
    </div>

    {#if registryLoading && registry === null}
      <p class="empty-message">Loading store…</p>
    {:else if !registryConfigured}
      <p class="empty-message">
        No plugin store is configured. Set <code>registry_url</code> and
        <code>registry_public_key</code> to enable the store.
      </p>
    {:else if registryError}
      <p class="error-message">{registryError}</p>
    {:else if (registry?.length ?? 0) === 0}
      <p class="empty-message">The store has no plugins.</p>
    {:else}
      <div class="store-list">
        {#each registry ?? [] as entry (entry.id)}
          {@const installed = installedVersion(entry.id)}
          {@const isUpdate = installed !== null && installed !== entry.latest}
          <div class="store-card">
            <div class="store-card-head">
              <span class="store-card-name">{entry.name}</span>
              <span class="store-card-meta">v{entry.latest}{entry.author ? ` · ${entry.author}` : ''}{entry.category ? ` · ${entry.category}` : ''}</span>
            </div>
            {#if entry.description}<p class="store-card-desc">{entry.description}</p>{/if}
            {#if entry.permissions.length > 0}
              <div class="permissions-list" role="group" aria-label="Requested permissions">
                {#each entry.permissions as perm (perm)}
                  <span
                    class="perm-badge"
                    class:perm-badge--warning={perm === 'local_http_fetch' || perm === 'write_databases' || perm === 'write_files'}
                    title={permissionDescription(perm)}
                  >{perm}</span>
                {/each}
              </div>
            {/if}
            <div class="store-card-actions">
              {#if installed !== null && !isUpdate}
                <button class="btn-sm" disabled>Installed</button>
              {:else}
                <button
                  class="btn-confirm btn-sm"
                  onclick={() => handleStoreInstall(entry)}
                  disabled={installingId === entry.id}
                >
                  {#if installingId === entry.id}
                    {isUpdate ? 'Updating…' : 'Installing…'}
                  {:else if isUpdate}
                    Update to {entry.latest}
                  {:else}
                    Install
                  {/if}
                </button>
              {/if}
            </div>
          </div>
        {/each}
      </div>
    {/if}
  {/if}
</div>

<style>
  .plugins-section {
    padding: 1rem;
  }

  .section-desc {
    color: var(--color-text-secondary);
    font-size: 0.875rem;
    margin-bottom: 1rem;
    line-height: 1.5;
  }

  .section-desc code {
    font-family: var(--font-mono);
    font-size: 0.8125rem;
    background: var(--color-surface-tertiary);
    padding: 0.125rem 0.25rem;
    border-radius: 3px;
  }

  .plugins-tabs {
    display: flex;
    gap: 4px;
    border-bottom: 1px solid var(--color-border-primary);
    margin-bottom: 1rem;
  }

  .plugins-tab {
    padding: 6px 12px;
    font-size: 0.875rem;
    font-family: var(--font-sans);
    color: var(--color-text-secondary);
    background: none;
    border: none;
    border-bottom: 2px solid transparent;
    margin-bottom: -1px;
    cursor: pointer;
  }

  .plugins-tab:hover {
    color: var(--color-text-primary);
  }

  .plugins-tab.active {
    color: var(--color-interactive);
    border-bottom-color: var(--color-interactive);
    font-weight: 600;
  }

  .store-actions {
    display: flex;
    justify-content: flex-end;
    margin-bottom: 0.75rem;
  }

  .store-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .store-card {
    padding: 12px 14px;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-md);
    background: var(--color-surface-secondary);
  }

  .store-card-head {
    display: flex;
    align-items: baseline;
    gap: 8px;
    flex-wrap: wrap;
  }

  .store-card-name {
    font-size: 0.9375rem;
    font-weight: 600;
    color: var(--color-text-primary);
  }

  .store-card-meta {
    font-size: 0.75rem;
    color: var(--color-text-tertiary);
  }

  .store-card-desc {
    margin: 6px 0 8px;
    font-size: 0.8125rem;
    line-height: 1.45;
    color: var(--color-text-secondary);
  }

  .store-card-actions {
    margin-top: 10px;
    display: flex;
    justify-content: flex-end;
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
    background: var(--color-surface-secondary);
    color: var(--color-text-primary);
    border: 1px solid var(--color-border-primary);
    border-radius: 4px;
    cursor: pointer;
    font-size: 0.75rem;
    padding: 0.25rem 0.5rem;
    transition: background 0.15s;
  }

  .toggle-btn:hover {
    background: var(--color-surface-hover);
  }

  .toggle-btn.enabled {
    background: color-mix(in srgb, var(--color-primary) 10%, transparent);
    color: var(--color-primary);
    border-color: color-mix(in srgb, var(--color-primary) 30%, transparent);
  }

  .gear-btn {
    background: var(--color-surface-secondary);
    border: 1px solid var(--color-border-primary);
    border-radius: 4px;
    cursor: pointer;
    padding: 0.25rem 0.4rem;
    line-height: 1;
    transition: background 0.15s;
  }
  .gear-btn:hover { background: var(--color-surface-hover); }
  .gear-btn.active {
    background: color-mix(in srgb, var(--color-primary) 12%, transparent);
    border-color: color-mix(in srgb, var(--color-primary) 30%, transparent);
  }

  .plugins-table {
    border: 1px solid var(--color-border-primary);
    border-radius: 6px;
    overflow: hidden;
    /* The columns live on the table and the header and rows are subgrids
       of it, so every row lines up with the header whatever its contents
       (separate grids each sized the `auto` actions column on their own). */
    display: grid;
    grid-template-columns: minmax(0, 1.5fr) minmax(0, 0.7fr) minmax(0, 0.9fr) minmax(0, 0.6fr) minmax(0, 0.6fr) auto;
  }

  .plugins-table-header,
  .plugins-table-row {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: subgrid;
    column-gap: 0.5rem;
    padding: 0.5rem 0.75rem;
    align-items: center;
    font-size: 0.8125rem;
  }

  .plugins-table-header {
    background: var(--color-surface-secondary);
    font-weight: 600;
    color: var(--color-text-secondary);
    border-bottom: 1px solid var(--color-border-primary);
  }

  .plugins-table-row {
    border-bottom: 1px solid var(--color-border-primary);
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
    color: var(--color-text-tertiary);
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
    background: var(--color-surface-tertiary);
    color: var(--color-text-tertiary);
  }

  .status-error {
    background: color-mix(in srgb, var(--color-danger) 15%, transparent);
    color: var(--color-danger);
  }

  .status-legacy {
    margin-left: 0.25rem;
    background: color-mix(in srgb, var(--color-warning) 18%, transparent);
    color: var(--color-warning);
  }

  .error-message {
    color: var(--color-danger);
    font-size: 0.8125rem;
    margin-bottom: 0.75rem;
  }

  .empty-message {
    color: var(--color-text-secondary);
    font-size: 0.875rem;
    text-align: center;
    padding: 2rem 0;
  }

  .col-actions {
    display: flex;
    gap: 0.375rem;
    justify-content: flex-end;
  }

  .settings-panel {
    grid-column: 1 / -1;
    padding: 0.875rem 1rem;
    background: var(--color-surface-secondary);
    border-top: 1px dashed var(--color-border-primary);
    border-bottom: 1px solid var(--color-border-primary);
  }

  .permissions-list {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.375rem;
    margin-bottom: 0.625rem;
    font-size: 0.75rem;
  }
  .permissions-label {
    color: var(--color-text-secondary);
    margin-right: 0.125rem;
  }
  .perm-badge {
    display: inline-block;
    padding: 0.125rem 0.4375rem;
    border-radius: 999px;
    background: var(--color-surface-tertiary);
    color: var(--color-text-secondary);
    border: 1px solid var(--color-border-primary);
    font-family: var(--font-mono);
    font-size: 0.6875rem;
    cursor: help;
  }
  .perm-badge--warning {
    background: var(--color-warning-light);
    color: var(--color-warning);
    border-color: var(--color-border-warning);
  }

  .settings-info {
    margin: 0;
    font-size: 0.8125rem;
    color: var(--color-text-secondary);
  }

  .settings-form {
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
    max-width: 480px;
  }

  .settings-field {
    display: grid;
    grid-template-columns: 160px 1fr;
    gap: 0.625rem;
    align-items: center;
    font-size: 0.8125rem;
  }
  .settings-field-label {
    color: var(--color-text-secondary);
  }
  .settings-field input[type='text'],
  .settings-field input[type='number'],
  .settings-field input[type='password'],
  .settings-field select {
    padding: 0.3125rem 0.5rem;
    border: 1px solid var(--color-border-primary);
    border-radius: 4px;
    font-size: 0.8125rem;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
  }
  .required {
    color: var(--color-danger);
    margin-left: 0.25rem;
  }
  .settings-field-hint {
    font-size: 0.75rem;
    color: var(--color-text-tertiary);
  }

  .settings-form-actions {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    margin-top: 0.25rem;
  }
</style>

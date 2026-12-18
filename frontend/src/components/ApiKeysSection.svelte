<script lang="ts">
  import { getApiKeys, loadApiKeys, createNewApiKey, revokeApiKey } from '@stores/apiKeys.svelte';
  import { showToast } from '@stores/toast.svelte';
  import ConfirmModal from './ConfirmModal.svelte';
  import { safeSetItem } from '@utils/storage';
  import AlertTriangle from 'lucide-svelte/icons/alert-triangle';
  import Check from 'lucide-svelte/icons/check';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { mcpUrl, mcpClientConfig } from '@utils/mcpConfig';

  const keys = $derived(getApiKeys());

  /** §72 — where an AI app reaches this workspace over MCP. */
  const mcpEndpoint = $derived(mcpUrl(window.location.origin, getActiveWorkspace()?.name));
  let mcpCopied = $state<'url' | 'config' | 'key-config' | null>(null);

  async function copyMcp(what: 'url' | 'config' | 'key-config') {
    const text =
      what === 'url'
        ? mcpEndpoint
        : mcpClientConfig(mcpEndpoint, what === 'key-config' ? revealKeyValue : undefined);
    try {
      await navigator.clipboard.writeText(text);
      mcpCopied = what;
    } catch {
      showToast('Failed to copy to clipboard');
    }
  }

  $effect(() => {
    loadApiKeys();
  });

  let showCreateForm = $state(false);
  let newLabel = $state('');
  let newPermissions = $state<string[]>(['read']);
  let newExpiresAt = $state('');
  let creating = $state(false);

  let revealKeyId = $state<string | null>(null);
  let revealKeyValue = $state('');
  let revealCopied = $state(false);

  let revokeTargetId = $state<string | null>(null);
  let revokeTargetLabel = $state('');
  let showRevokeConfirm = $state(false);

  const permissionOptions = [
    { value: 'read', label: 'Read' },
    { value: 'write', label: 'Write' },
    { value: 'admin', label: 'Admin' },
  ];

  function togglePermission(perm: string) {
    if (newPermissions.includes(perm)) {
      if (newPermissions.length > 1) {
        newPermissions = newPermissions.filter((p) => p !== perm);
      }
    } else {
      newPermissions = [...newPermissions, perm];
    }
  }

  async function handleCreate() {
    const trimmed = newLabel.trim();
    if (!trimmed) {
      showToast('Label is required');
      return;
    }
    creating = true;
    try {
      const expiresAt = newExpiresAt ? new Date(newExpiresAt).toISOString() : null;
      const response = await createNewApiKey(
        trimmed,
        newPermissions as any,
        expiresAt,
      );
      revealKeyId = response.id;
      revealKeyValue = response.key;
      revealCopied = false;
      newLabel = '';
      newPermissions = ['read'];
      newExpiresAt = '';
      showCreateForm = false;
    } catch (err) {
      showToast(`Failed to create API key: ${err instanceof Error ? err.message : 'unknown error'}`);
    }
    creating = false;
  }

  function closeReveal() {
    revealKeyId = null;
    revealKeyValue = '';
    revealCopied = false;
  }

  async function copyKey() {
    try {
      await navigator.clipboard.writeText(revealKeyValue);
      revealCopied = true;
      safeSetItem('hnotes-last-api-key-copied', Date.now().toString());
    } catch {
      showToast('Failed to copy to clipboard');
    }
  }

  function promptRevoke(id: string, label: string) {
    revokeTargetId = id;
    revokeTargetLabel = label;
    showRevokeConfirm = true;
  }

  async function handleRevoke() {
    if (!revokeTargetId) return;
    try {
      await revokeApiKey(revokeTargetId);
      showToast('API key revoked');
    } catch (err) {
      showToast(`Failed to revoke key: ${err instanceof Error ? err.message : 'unknown error'}`);
    }
    showRevokeConfirm = false;
    revokeTargetId = null;
    revokeTargetLabel = '';
  }

  function formatDate(iso: string | null | undefined): string {
    if (!iso) return '—';
    try {
      return new Date(iso).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return iso;
    }
  }
</script>

<div class="api-keys-section">
  <h2 class="modal-title">API Keys</h2>
  <p class="section-desc">
    API keys allow third-party applications to access the hnotes API.
    Keys are shown <strong>once</strong> at creation — store them securely.
  </p>

  {#if revealKeyId}
    <div class="reveal-overlay">
      <div class="reveal-card">
        <h3 class="reveal-title">API Key Created</h3>
        <p class="reveal-warning">
          <AlertTriangle size={14} strokeWidth={1.75} /> Copy this key now. It cannot be retrieved later.
        </p>
        <div class="reveal-key-row">
          <code class="reveal-key-value">{revealKeyValue}</code>
          <button class="btn-confirm" onclick={copyKey}>
            {#if revealCopied}<Check size={13} strokeWidth={2} /> Copied{:else}Copy{/if}
          </button>
        </div>
        <div class="reveal-actions">
          <button class="btn-cancel" onclick={() => copyMcp('key-config')}>
            {#if mcpCopied === 'key-config'}<Check size={13} strokeWidth={2} /> Copied{:else}Copy MCP config with this key{/if}
          </button>
          <button class="btn-cancel" onclick={closeReveal}>Close</button>
        </div>
      </div>
    </div>
  {/if}

  <div class="mcp-box">
    <h3 class="mcp-title">Connect an AI app (MCP)</h3>
    <p class="mcp-desc">
      AI apps that support MCP (Claude, ChatGPT, Cursor and others) can search and read this
      workspace with a <strong>Read</strong> key. Tick <strong>Write</strong> too to let them add
      notes, tasks and databases, edit notes and tick tasks off; they can never delete, move or rename.
      Give the app this address and the key as a Bearer token.
    </p>
    <div class="mcp-row">
      <code class="mcp-url">{mcpEndpoint}</code>
      <button class="btn-cancel" onclick={() => copyMcp('url')}>
        {#if mcpCopied === 'url'}<Check size={13} strokeWidth={2} /> Copied{:else}Copy address{/if}
      </button>
      <button class="btn-cancel" onclick={() => copyMcp('config')}>
        {#if mcpCopied === 'config'}<Check size={13} strokeWidth={2} /> Copied{:else}Copy config{/if}
      </button>
    </div>
  </div>

  {#if showRevokeConfirm}
    <ConfirmModal
      isOpen={showRevokeConfirm}
      title="Revoke API Key"
      message="Are you sure you want to revoke the key &quot;{revokeTargetLabel}&quot;? Applications using this key will lose access immediately."
      confirmLabel="Revoke"
      onConfirm={handleRevoke}
      onCancel={() => { showRevokeConfirm = false; revokeTargetId = null; }}
    />
  {/if}

  <div class="keys-actions">
    {#if !showCreateForm}
      <button class="btn-confirm" onclick={() => { showCreateForm = true; newLabel = ''; newPermissions = ['read']; newExpiresAt = ''; }}>
        + Create API Key
      </button>
    {/if}
  </div>

  {#if showCreateForm}
    <div class="create-form">
      <label class="form-label">
        Label
        <input type="text" class="form-input" bind:value={newLabel} placeholder="e.g. My Integration" />
      </label>
      <label class="form-label">
        Permissions
        <div class="permission-checks">
          {#each permissionOptions as opt}
            <label class="permission-check">
              <input
                type="checkbox"
                checked={newPermissions.includes(opt.value)}
                onchange={() => togglePermission(opt.value)}
              />
              {opt.label}
            </label>
          {/each}
        </div>
      </label>
      <label class="form-label">
        Expiration (optional)
        <input type="datetime-local" class="form-input" bind:value={newExpiresAt} />
      </label>
      <div class="form-actions">
        <button class="btn-confirm" onclick={handleCreate} disabled={creating}>
          {creating ? 'Creating...' : 'Create Key'}
        </button>
        <button class="btn-cancel" onclick={() => { showCreateForm = false; }}>Cancel</button>
      </div>
    </div>
  {/if}

  {#if keys.length === 0 && !showCreateForm}
    <p class="empty-message">No API keys yet.</p>
  {:else}
    <div class="keys-table">
      <div class="keys-table-header">
        <span class="col-label">Label</span>
        <span class="col-key">Key</span>
        <span class="col-permissions">Permissions</span>
        <span class="col-created">Created</span>
        <span class="col-expires">Expires</span>
        <span class="col-actions"></span>
      </div>
      {#each keys as key (key.id)}
        <div class="keys-table-row">
          <span class="col-label">{key.label}</span>
          <span class="col-key"><code>{key.key_prefix}</code></span>
          <span class="col-permissions">
            {#each key.permissions as perm}
              <span class="perm-badge perm-{perm}">{perm}</span>
            {/each}
          </span>
          <span class="col-created">{formatDate(key.created_at)}</span>
          <span class="col-expires">{formatDate(key.expires_at)}</span>
          <span class="col-actions">
            <button class="btn-danger btn-sm" onclick={() => promptRevoke(key.id, key.label)}>
              Revoke
            </button>
          </span>
        </div>
      {/each}
    </div>
  {/if}
</div>

<style>
  .api-keys-section {
    padding: 1rem;
  }

  .section-desc {
    color: var(--color-text-secondary);
    font-size: 0.875rem;
    margin-bottom: 1rem;
    line-height: 1.5;
  }

  .keys-actions {
    margin-bottom: 1rem;
  }

  .create-form {
    background: var(--color-surface-secondary);
    border: 1px solid var(--color-border-primary);
    border-radius: 6px;
    padding: 1rem;
    margin-bottom: 1rem;
  }

  .form-label {
    display: block;
    font-size: 0.8125rem;
    font-weight: 600;
    margin-bottom: 0.5rem;
    color: var(--color-text-secondary);
  }

  .form-input {
    display: block;
    width: 100%;
    padding: 0.375rem 0.5rem;
    border: 1px solid var(--color-border-primary);
    border-radius: 4px;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    font-size: 0.8125rem;
    margin-top: 0.25rem;
    box-sizing: border-box;
  }

  .permission-checks {
    display: flex;
    gap: 1rem;
    margin-top: 0.25rem;
  }

  .permission-check {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    font-size: 0.8125rem;
    font-weight: 400;
    cursor: pointer;
  }

  .form-actions {
    display: flex;
    gap: 0.5rem;
    margin-top: 0.75rem;
  }

  .btn-sm {
    font-size: 0.75rem;
    padding: 0.25rem 0.5rem;
  }

  .keys-table {
    border: 1px solid var(--color-border-primary);
    border-radius: 6px;
    overflow: hidden;
  }

  .keys-table-header,
  .keys-table-row {
    display: grid;
    grid-template-columns: 1.5fr 1fr 1fr 1fr 1fr auto;
    gap: 0.5rem;
    padding: 0.5rem 0.75rem;
    align-items: center;
    font-size: 0.8125rem;
  }

  .keys-table-header {
    background: var(--color-surface-secondary);
    font-weight: 600;
    color: var(--color-text-secondary);
    border-bottom: 1px solid var(--color-border-primary);
  }

  .keys-table-row {
    border-bottom: 1px solid var(--color-border-primary);
  }

  .keys-table-row:last-child {
    border-bottom: none;
  }

  .col-key code {
    font-family: var(--font-mono);
    font-size: 0.75rem;
  }

  .perm-badge {
    display: inline-block;
    padding: 0.125rem 0.375rem;
    border-radius: 4px;
    font-size: 0.6875rem;
    font-weight: 600;
    text-transform: uppercase;
    margin-right: 0.25rem;
  }

  .perm-read {
    background: var(--color-surface-tertiary);
    color: var(--color-text-secondary);
  }

  .perm-write {
    background: color-mix(in srgb, var(--color-primary) 15%, transparent);
    color: var(--color-primary);
  }

  .perm-admin {
    background: color-mix(in srgb, var(--color-danger) 15%, transparent);
    color: var(--color-danger);
  }

  .mcp-box {
    margin: 0 0 1.25rem;
    padding: 12px 14px;
    border: 1px solid var(--color-border-primary);
    border-radius: 8px;
    background: var(--color-surface-secondary);
  }

  .mcp-title {
    margin: 0 0 4px;
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--color-text-primary);
  }

  .mcp-desc {
    margin: 0 0 10px;
    font-size: 0.8125rem;
    line-height: 1.5;
    color: var(--color-text-secondary);
  }

  .mcp-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .mcp-url {
    flex: 1 1 260px;
    min-width: 0;
    overflow-wrap: anywhere;
    font-family: var(--font-mono);
    font-size: 0.75rem;
    color: var(--color-text-primary);
  }

  .reveal-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .empty-message {
    color: var(--color-text-secondary);
    font-size: 0.875rem;
    text-align: center;
    padding: 2rem 0;
  }

  .reveal-overlay {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.5);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 1000;
  }

  .reveal-card {
    background: var(--color-surface-primary);
    border-radius: 12px;
    padding: 1.5rem;
    max-width: 480px;
    width: 90%;
    box-shadow: 0 8px 32px rgba(0, 0, 0, 0.2);
  }

  .reveal-title {
    font-size: 1.125rem;
    font-weight: 700;
    margin-bottom: 0.75rem;
  }

  .reveal-warning {
    color: var(--color-danger);
    font-size: 0.875rem;
    margin-bottom: 1rem;
    line-height: 1.4;
  }

  .reveal-key-row {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    margin-bottom: 1rem;
  }

  .reveal-key-value {
    flex: 1;
    font-family: var(--font-mono);
    font-size: 0.75rem;
    padding: 0.5rem;
    background: var(--color-surface-tertiary);
    border: 1px solid var(--color-border-primary);
    border-radius: 4px;
    word-break: break-all;
  }
</style>
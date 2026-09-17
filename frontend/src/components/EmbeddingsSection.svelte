<script lang="ts">
  /**
   * EmbeddingsSection — §51 Semantic Search settings, rendered inside the AI
   * settings section. Per-workspace: a single "Enable semantic search" toggle
   * that, when on, reveals the embedding endpoint/model config, a "Reindex"
   * action, and an index status readout.
   *
   * Config lives in the active workspace's `settings` map (semantic_search_*),
   * persisted via updateWorkspace. Ollama is the only embedding provider in v1.
   */
  import { onDestroy, onMount } from 'svelte';
  import { getActiveWorkspace, updateWorkspace } from '@stores/workspaceStore.svelte';
  import { getEmbeddingsStatus, reindexEmbeddings } from '@api/client';
  import type { EmbeddingsStatus } from '@app-types/index';
  import { showToast } from '@stores/toast.svelte';
  import Database from 'lucide-svelte/icons/database';

  const DEFAULT_MODEL = 'nomic-embed-text';

  const workspace = $derived(getActiveWorkspace());

  let enabled = $state(false);
  let endpoint = $state('');
  let model = $state(DEFAULT_MODEL);
  let saving = $state(false);
  let reindexing = $state(false);
  let status = $state<EmbeddingsStatus | null>(null);
  let pollTimer: ReturnType<typeof setInterval> | null = null;

  // Hydrate the form from the active workspace's settings whenever it changes.
  $effect(() => {
    const s = workspace?.settings ?? {};
    enabled = s.semantic_search_enabled === 'true';
    endpoint = s.embedding_endpoint ?? '';
    model = s.embedding_model ?? DEFAULT_MODEL;
  });

  onMount(() => {
    void refreshStatus();
  });
  onDestroy(() => stopPolling());

  function stopPolling(): void {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  async function refreshStatus(): Promise<void> {
    try {
      status = await getEmbeddingsStatus(workspace?.root_path);
    } catch {
      // Status never errors server-side; ignore transient network blips.
    }
  }

  async function save(): Promise<void> {
    if (!workspace) return;
    saving = true;
    try {
      const merged: Record<string, string> = {
        ...workspace.settings,
        semantic_search_enabled: enabled ? 'true' : 'false',
        embedding_provider: 'ollama',
        embedding_endpoint: endpoint.trim(),
        embedding_model: model.trim() || DEFAULT_MODEL,
      };
      await updateWorkspace(workspace.id, { settings: merged });
      showToast('Semantic search settings saved');
      await refreshStatus();
    } catch {
      showToast('Failed to save semantic search settings');
    } finally {
      saving = false;
    }
  }

  async function reindex(): Promise<void> {
    if (!workspace) return;
    // Completion is detected when the index's last_reindex timestamp advances.
    const before = status?.last_reindex ?? null;
    reindexing = true;
    try {
      await reindexEmbeddings(workspace.root_path);
      showToast('Reindexing started…');
      startPolling(before);
    } catch {
      reindexing = false;
      showToast('Could not start reindex');
    }
  }

  function startPolling(before: number | null): void {
    stopPolling();
    let ticks = 0;
    pollTimer = setInterval(async () => {
      ticks += 1;
      await refreshStatus();
      const done = status?.last_reindex != null && status.last_reindex !== before;
      // Stop on completion, or after ~2 minutes as a safety valve.
      if (done || ticks > 120) {
        stopPolling();
        reindexing = false;
        if (done) showToast('Reindex complete');
      }
    }, 1000);
  }

  function formatWhen(secs: number | null): string {
    if (!secs) return 'never';
    return new Date(secs * 1000).toLocaleString();
  }
</script>

<div class="embeddings-section">
  <h3 class="sub-heading">
    <Database size={14} strokeWidth={1.75} /> Semantic Search
  </h3>
  <p class="blurb">
    Opt-in meaning-based search alongside the default keyword search. Requires an
    Ollama embedding model. Off by default.
  </p>

  <label class="toggle-row">
    <input type="checkbox" bind:checked={enabled} />
    <span>Enable semantic search</span>
  </label>

  {#if enabled}
    <div class="field">
      <label for="embed-endpoint" class="field-label">Embedding endpoint</label>
      <input
        id="embed-endpoint"
        type="url"
        class="field-input"
        bind:value={endpoint}
        placeholder="Inherits AI endpoint (http://localhost:11434)"
      />
      <span class="hint">Leave blank to reuse the AI provider endpoint above.</span>
    </div>

    <div class="field">
      <label for="embed-model" class="field-label">Embedding model</label>
      <input
        id="embed-model"
        type="text"
        class="field-input"
        bind:value={model}
        placeholder={DEFAULT_MODEL}
      />
      <span class="hint">Must be a model your Ollama has pulled (e.g. {DEFAULT_MODEL}).</span>
    </div>
  {/if}

  <div class="actions">
    <button class="btn-confirm" onclick={save} disabled={saving || !workspace}>
      {saving ? 'Saving…' : 'Save'}
    </button>
    {#if enabled}
      <button class="btn-cancel" onclick={reindex} disabled={reindexing || !workspace}>
        {reindexing ? 'Reindexing…' : 'Reindex now'}
      </button>
    {/if}
  </div>

  {#if enabled && status}
    <div class="status">
      <span>{status.indexed} chunks across {status.notes} notes</span>
      {#if status.model}<span>· model {status.model}</span>{/if}
      <span>· last reindex {formatWhen(status.last_reindex)}</span>
    </div>
  {/if}
</div>

<style>
  .embeddings-section {
    margin-top: 20px;
    padding-top: 16px;
    border-top: 1px solid var(--color-border-primary);
  }

  .sub-heading {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    font-weight: 600;
    margin: 0 0 6px;
    color: var(--color-text-primary);
  }

  .blurb {
    font-size: 12px;
    color: var(--color-text-tertiary);
    margin: 0 0 12px;
    line-height: 1.4;
  }

  .toggle-row {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    color: var(--color-text-primary);
    cursor: pointer;
    margin-bottom: 12px;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-bottom: 12px;
  }

  .field-label {
    font-size: 12px;
    font-weight: 500;
    color: var(--color-text-secondary);
  }

  .field-input {
    padding: 6px 10px;
    font-size: 13px;
    font-family: var(--font-sans);
    color: var(--color-text-primary);
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-sm);
  }

  .hint {
    font-size: 11px;
    color: var(--color-text-tertiary);
  }

  .actions {
    display: flex;
    gap: 8px;
    margin-top: 4px;
  }

  .status {
    margin-top: 10px;
    font-size: 11px;
    color: var(--color-text-tertiary);
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
</style>

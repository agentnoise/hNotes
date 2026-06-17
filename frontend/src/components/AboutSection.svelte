<script lang="ts">
  import { onMount } from 'svelte';
  import { getBackendVersion } from '@api/system';

  const frontendVersion = __APP_VERSION__;

  let backendVersion = $state<string | null>(null);
  let backendError = $state<string | null>(null);
  let loading = $state(true);

  async function loadBackendVersion(): Promise<void> {
    loading = true;
    backendError = null;
    try {
      const res = await getBackendVersion();
      backendVersion = res.version;
    } catch (err) {
      backendError = err instanceof Error ? err.message : String(err);
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void loadBackendVersion();
  });
</script>

<section class="about-section">
  <h2 class="section-title">About</h2>

  <dl class="version-list">
    <div class="version-row">
      <dt>Frontend</dt>
      <dd>v{frontendVersion}</dd>
    </div>
    <div class="version-row">
      <dt>Backend</dt>
      <dd>
        {#if loading}
          <span class="muted">Loading…</span>
        {:else if backendError}
          <span class="error">Unavailable</span>
          <button class="retry" onclick={loadBackendVersion}>Retry</button>
        {:else if backendVersion}
          v{backendVersion}
        {/if}
      </dd>
    </div>
  </dl>

  {#if backendError}
    <p class="error-detail">{backendError}</p>
  {/if}
</section>

<style>
  .about-section {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .section-title {
    font-size: 18px;
    font-weight: 600;
    margin: 0;
    color: var(--color-text-primary);
  }

  .version-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin: 0;
  }

  .version-row {
    display: grid;
    grid-template-columns: 140px 1fr;
    gap: 12px;
    padding: 10px 12px;
    background: var(--color-surface-secondary);
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-md);
    align-items: center;
  }

  .version-row dt {
    font-size: 13px;
    font-weight: 500;
    color: var(--color-text-secondary);
    margin: 0;
  }

  .version-row dd {
    margin: 0;
    font-family: var(--font-mono, ui-monospace, monospace);
    font-size: 13px;
    color: var(--color-text-primary);
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .muted {
    color: var(--color-text-tertiary);
    font-style: italic;
  }

  .error {
    color: var(--color-text-danger, #d9534f);
  }

  .retry {
    background: none;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-sm);
    padding: 2px 8px;
    font-size: 12px;
    color: var(--color-text-secondary);
    cursor: pointer;
  }

  .retry:hover {
    background: var(--color-surface-hover);
    color: var(--color-text-primary);
  }

  .error-detail {
    font-size: 12px;
    color: var(--color-text-tertiary);
    margin: 0;
  }
</style>

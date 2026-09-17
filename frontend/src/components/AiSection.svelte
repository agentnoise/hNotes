<script lang="ts">
  /**
   * AiSection — Settings modal section for AI provider configuration.
   *
   * Features:
   * - Provider selector (currently Ollama only, with "Coming soon" for others)
   * - Endpoint URL input (default http://localhost:11434)
   * - Model selector dropdown (populated from provider) and manual input
   * - Temperature slider (0.0–2.0, step 0.1)
   * - Context window number input (default 4096)
   * - "Test connection" button that validates endpoint and model availability
   * - "Save" button that persists config and refreshes model list
   * - Config status indicator: "AI is configured" or "AI is not configured"
   */
  import {
    getConfig,
    getAvailableModels,
    getIsLoading,
    getError,
    getIsConfigured,
    loadConfig,
    saveAndFetchModels,
    fetchModels,
    clearError,
  } from '@stores/aiConfig.svelte';
  import { showToast } from '@stores/toast.svelte';
  import { onMount } from 'svelte';
  import type { AiConfig } from '@app-types/index';
  import CheckCircle from 'lucide-svelte/icons/check-circle';
  import AlertTriangle from 'lucide-svelte/icons/alert-triangle';
  import XCircle from 'lucide-svelte/icons/x-circle';
  import X from 'lucide-svelte/icons/x';
  import EmbeddingsSection from '@components/EmbeddingsSection.svelte';

  // Reactive state from store
  const config = $derived(getConfig());
  const availableModels = $derived(getAvailableModels());
  const isLoading = $derived(getIsLoading());
  const storeError = $derived(getError());
  const isConfigured = $derived(getIsConfigured());

  // Local form state
  let provider = $state('ollama');
  let endpoint = $state('http://localhost:11434');
  let model = $state('');
  let apiKey = $state('');
  let temperature = $state(0.7);
  let contextWindow = $state(4096);
  let testResult = $state<'idle' | 'success' | 'error'>('idle');
  let testError = $state<string | null>(null);
  let saving = $state(false);

  const isAnthropic = $derived(provider === 'anthropic');

  // Populate form from config on mount
  onMount(() => {
    loadConfig();
  });

  // Sync form state when config loads
  $effect(() => {
    if (config) {
      provider = config.provider ?? 'ollama';
      endpoint = config.endpoint ?? 'http://localhost:11434';
      model = config.model ?? '';
      apiKey = config.api_key ?? '';
      if (config.options) {
        const opts = config.options as Record<string, number | string>;
        if (typeof opts.temperature === 'number') temperature = opts.temperature;
        if (typeof opts.num_ctx === 'number') contextWindow = opts.num_ctx;
      }
    }
  });

  /** Build config from form state */
  function buildConfig(): AiConfig {
    if (isAnthropic) {
      // Anthropic ignores endpoint; only model + api_key matter. Drop the
      // Ollama-specific num_ctx and temperature defaults — they'd just be
      // dead fields in the saved config.
      return {
        provider,
        endpoint: null,
        model: model || null,
        api_key: apiKey || null,
        options: null,
      };
    }
    return {
      provider,
      endpoint: endpoint || null,
      model: model || null,
      api_key: null,
      options: {
        temperature,
        num_ctx: contextWindow,
      },
    };
  }

  /** Save config and refresh models */
  async function handleSave(): Promise<void> {
    saving = true;
    testResult = 'idle';
    testError = null;
    try {
      const success = await saveAndFetchModels(buildConfig());
      if (success) {
        showToast('AI configuration saved');
        // If model is empty and we have models, select the first one
        if (!model && availableModels.length > 0) {
          model = availableModels[0].name;
          await saveAndFetchModels(buildConfig());
        }
      } else {
        showToast(storeError ?? 'Failed to save AI configuration');
      }
    } finally {
      saving = false;
    }
  }

  /** Test connection by fetching models */
  async function handleTestConnection(): Promise<void> {
    testResult = 'idle';
    testError = null;
    // Save first so the endpoint is current
    saving = true;
    try {
      const success = await saveAndFetchModels(buildConfig());
      if (!success) {
        testResult = 'error';
        testError = storeError ?? 'Connection failed';
        return;
      }
    } finally {
      saving = false;
    }

    const models = await fetchModels();
    if (models && models.length > 0) {
      testResult = 'success';
      testError = null;
    } else {
      testResult = 'error';
      testError = storeError ?? 'No models found. Make sure Ollama is running and has models installed.';
    }
  }

  function clearTestResult(): void {
    testResult = 'idle';
    testError = null;
  }
</script>

<div class="ai-section">
  <h2 class="section-heading">AI</h2>

  <!-- Configuration status -->
  <div class="config-status" class:configured={isConfigured} class:not-configured={!isConfigured}>
    {#if isConfigured}
      <CheckCircle size={14} strokeWidth={1.75} /> AI is configured — {provider}{isAnthropic ? '' : ` at ${endpoint}`}
    {:else}
      <AlertTriangle size={14} strokeWidth={1.75} /> AI is not configured — set up a provider below
    {/if}
  </div>

  <!-- Provider selector -->
  <div class="form-group">
    <label for="ai-provider" class="form-label">Provider</label>
    <select id="ai-provider" bind:value={provider} onchange={clearTestResult} class="form-input">
      <option value="ollama">Ollama</option>
      <option value="anthropic">Anthropic</option>
      <option value="openai" disabled>OpenAI (Coming soon)</option>
      <option value="gemini" disabled>Gemini (Coming soon)</option>
    </select>
  </div>

  {#if isAnthropic}
    <!-- API Key -->
    <div class="form-group">
      <label for="ai-api-key" class="form-label">API Key</label>
      <input
        id="ai-api-key"
        type="password"
        class="form-input"
        bind:value={apiKey}
        oninput={clearTestResult}
        placeholder="sk-ant-..."
        autocomplete="off"
      />
      <span class="form-hint">From console.anthropic.com. Stored plaintext on the server.</span>
    </div>
  {:else}
    <!-- Endpoint URL -->
    <div class="form-group">
      <label for="ai-endpoint" class="form-label">Endpoint URL</label>
      <input
        id="ai-endpoint"
        type="url"
        class="form-input"
        bind:value={endpoint}
        oninput={clearTestResult}
        placeholder="http://localhost:11434"
      />
      <span class="form-hint">The base URL of your Ollama instance</span>
    </div>
  {/if}

  <!-- Model selector -->
  <div class="form-group">
    <label for="ai-model" class="form-label">Model</label>
    {#if availableModels.length > 0}
      <select id="ai-model" bind:value={model} class="form-input">
        <option value="">Select a model...</option>
        {#each availableModels as m}
          <option value={m.name}>{m.name}{m.size ? ` (${(m.size / 1e9).toFixed(1)} GB)` : ''}</option>
        {/each}
      </select>
    {:else}
      <input
        id="ai-model"
        type="text"
        class="form-input"
        bind:value={model}
        placeholder="e.g., llama3.2"
      />
      <span class="form-hint">Enter model name or test connection to populate the list</span>
    {/if}
  </div>

  {#if !isAnthropic}
    <!-- Temperature slider (Ollama only — Anthropic Opus 4.7 doesn't accept it) -->
    <div class="form-group">
      <label for="ai-temperature" class="form-label">Temperature: {temperature.toFixed(1)}</label>
      <input
        id="ai-temperature"
        type="range"
        min="0"
        max="2"
        step="0.1"
        bind:value={temperature}
        class="temperature-slider"
      />
      <div class="range-labels">
        <span>Precise</span>
        <span>Creative</span>
      </div>
    </div>

    <!-- Context window (Ollama only) -->
    <div class="form-group">
      <label for="ai-context-window" class="form-label">Context Window</label>
      <input
        id="ai-context-window"
        type="number"
        class="form-input"
        bind:value={contextWindow}
        min="512"
        max="131072"
        step="512"
      />
      <span class="form-hint">Number of tokens (default: 4096)</span>
    </div>
  {/if}

  <!-- Action buttons -->
  <div class="form-actions">
    <button
      class="btn-test"
      onclick={handleTestConnection}
      disabled={isLoading || saving}
    >
      {isLoading ? 'Testing...' : 'Test Connection'}
    </button>
    <button
      class="btn-confirm"
      onclick={handleSave}
      disabled={isLoading || saving}
    >
      {saving ? 'Saving...' : 'Save'}
    </button>
  </div>

  <!-- Test result feedback -->
  {#if testResult === 'success'}
    <div class="test-result success">
      <CheckCircle size={14} strokeWidth={1.75} /> Connection successful — {availableModels.length} model{availableModels.length === 1 ? '' : 's'} available
    </div>
  {:else if testResult === 'error'}
    <div class="test-result error">
      <XCircle size={14} strokeWidth={1.75} /> {testError}
    </div>
  {/if}

  <!-- Store error -->
  {#if storeError}
    <div class="store-error" role="alert">
      {storeError}
      <button class="error-dismiss" onclick={clearError} aria-label="Dismiss error">
        <X size={13} strokeWidth={2} />
      </button>
    </div>
  {/if}

  <!-- §51 Semantic Search (per-workspace, opt-in) -->
  <EmbeddingsSection />
</div>

<style>
  .ai-section {
    padding: 8px 0;
  }

  .section-heading {
    font-size: 18px;
    font-weight: 600;
    color: var(--color-text-primary);
    margin: 0 0 16px 0;
  }

  .config-status {
    padding: 10px 12px;
    border-radius: var(--border-radius-md);
    margin-bottom: 16px;
    font-size: 13px;
    line-height: 1.4;
  }

  .config-status.configured {
    background: var(--color-surface-overview);
    border: 1px solid var(--color-border-focus);
    color: var(--color-text-primary);
  }

  .config-status.not-configured {
    background: var(--color-surface-overview);
    border: 1px solid var(--color-border-warning);
    color: var(--color-text-secondary);
  }

  .form-group {
    margin-bottom: 16px;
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
    transition: border-color 0.15s ease;
  }

  .form-input:focus {
    outline: none;
    border-color: var(--color-border-focus);
    box-shadow: 0 0 0 2px var(--color-border-focus-light);
  }

  .form-input:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  select.form-input {
    appearance: none;
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12'%3E%3Cpath fill='%236b7280' d='M6 8L1 3h10z'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: right 12px center;
    padding-right: 32px;
  }

  .form-hint {
    display: block;
    font-size: 12px;
    color: var(--color-text-tertiary);
    margin-top: 4px;
  }

  .temperature-slider {
    width: 100%;
    margin: 4px 0;
    accent-color: var(--color-primary);
  }

  .range-labels {
    display: flex;
    justify-content: space-between;
    font-size: 11px;
    color: var(--color-text-tertiary);
    margin-top: 2px;
  }

  .form-actions {
    display: flex;
    gap: 8px;
    margin-top: 20px;
  }

  .btn-test {
    padding: 8px 16px;
    font-size: 14px;
    font-weight: 500;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-md);
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .btn-test:hover:not(:disabled) {
    background: var(--color-surface-hover);
  }

  .btn-test:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .test-result {
    padding: 10px 12px;
    border-radius: var(--border-radius-md);
    font-size: 13px;
    margin-top: 12px;
  }

  .test-result.success {
    background: var(--color-surface-success);
    border: 1px solid var(--color-border-success);
    color: var(--color-text-primary);
  }

  .test-result.error {
    background: var(--color-surface-danger);
    border: 1px solid var(--color-border-danger);
    color: var(--color-text-primary);
  }

  .store-error {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 12px;
    border-radius: var(--border-radius-md);
    background: var(--color-surface-danger);
    border: 1px solid var(--color-border-danger);
    color: var(--color-text-primary);
    font-size: 13px;
    margin-top: 12px;
  }

  .error-dismiss {
    background: none;
    border: none;
    color: var(--color-text-tertiary);
    cursor: pointer;
    padding: 0 4px;
    font-size: 16px;
    line-height: 1;
  }

  .error-dismiss:hover {
    color: var(--color-text-primary);
  }
</style>
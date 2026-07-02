<script lang="ts">
  /**
   * §63 AI Actions — Settings section.
   *
   * Lists the built-in AI note actions with a per-action enable toggle and an
   * editable prompt (with reset-to-default). Prompts + enabled state persist to
   * localStorage via the aiActions store. When AI isn't configured, a hint
   * links to Settings → AI.
   */
  import { onMount } from 'svelte';
  import {
    getActions,
    setActionEnabled,
    setActionPrompt,
    resetActionPrompt,
    isPromptCustomized,
  } from '@stores/aiActions.svelte';
  import { getIsConfigured, getConfig, loadConfig } from '@stores/aiConfig.svelte';
  import { requestOpenSettings } from '@stores/settings.svelte';

  const actions = $derived(getActions());
  const configured = $derived(getIsConfigured());

  onMount(() => {
    if (getConfig() === null) void loadConfig();
  });

  const OUTPUT_LABEL: Record<string, string> = {
    tags: 'frontmatter tags',
    'summary-attr': 'summary attribute',
  };
</script>

<h2 class="modal-title">AI Actions</h2>
<p class="section-desc">
  One-shot actions that read the current note and propose a change for review —
  nothing is applied without your consent. Run them from the command palette
  (<kbd>Ctrl/⌘ + /</kbd>) under “AI: …”.
</p>

{#if !configured}
  <p class="form-hint aia-warn">
    AI isn’t configured yet.
    <button type="button" class="aia-link" onclick={() => requestOpenSettings('ai')}>
      Open Settings → AI
    </button>
    to set up a provider.
  </p>
{/if}

<div class="aia-list">
  {#each actions as action (action.id)}
    <div class="aia-action" class:aia-disabled={!action.enabled}>
      <div class="aia-head">
        <label class="aia-toggle">
          <input
            type="checkbox"
            checked={action.enabled}
            onchange={(e) => setActionEnabled(action.id, e.currentTarget.checked)}
          />
          <span class="aia-icon">{action.icon}</span>
          <span class="aia-label">{action.label}</span>
        </label>
        <span class="aia-output" title="Where the result is written">
          → {OUTPUT_LABEL[action.output] ?? action.output}
        </span>
      </div>
      <p class="aia-desc">{action.description}</p>

      <label class="form-label" for={`aia-prompt-${action.id}`}>Prompt</label>
      <textarea
        id={`aia-prompt-${action.id}`}
        class="form-input aia-prompt"
        rows="3"
        value={action.prompt}
        disabled={!action.enabled}
        onchange={(e) => setActionPrompt(action.id, e.currentTarget.value)}
      ></textarea>
      {#if isPromptCustomized(action.id)}
        <button type="button" class="aia-reset" onclick={() => resetActionPrompt(action.id)}>
          Reset to default
        </button>
      {/if}
    </div>
  {/each}
</div>

<style>
  .aia-warn { margin-bottom: 16px; }
  .aia-link {
    background: none;
    border: none;
    padding: 0;
    color: var(--color-interactive);
    text-decoration: underline;
    cursor: pointer;
    font: inherit;
  }
  .aia-list { display: flex; flex-direction: column; gap: 18px; }
  .aia-action {
    padding: 14px;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-sm, 6px);
    background: var(--color-surface-secondary);
  }
  .aia-disabled { opacity: 0.6; }
  .aia-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .aia-toggle {
    display: flex;
    align-items: center;
    gap: 8px;
    cursor: pointer;
    font-weight: 600;
  }
  .aia-icon { font-size: 15px; }
  .aia-output {
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--color-text-tertiary);
    white-space: nowrap;
  }
  .aia-desc {
    margin: 6px 0 10px;
    font-size: 13px;
    color: var(--color-text-secondary);
  }
  .aia-prompt {
    width: 100%;
    box-sizing: border-box;
    font-family: var(--font-mono);
    font-size: 12px;
    line-height: 1.5;
    resize: vertical;
  }
  .aia-reset {
    margin-top: 6px;
    background: none;
    border: none;
    padding: 0;
    color: var(--color-interactive);
    text-decoration: underline;
    cursor: pointer;
    font-size: 12px;
  }
</style>

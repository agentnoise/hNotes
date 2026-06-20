<script lang="ts">
  /**
   * DailyNotesSection — Settings section for the daily-note feature (§50).
   *
   * Three per-workspace fields:
   *  - Folder (relative to workspace root, default "Daily")
   *  - Date format (token-based, default "YYYY-MM-DD") with live preview
   *  - Template (dropdown of note templates + "None")
   *
   * Persistence goes through `saveDailyNoteSetting` in the dailyNote store,
   * which writes to `Workspace.settings` via the theme/sidebar pattern
   * (syncActiveWorkspaceSettings + fire-and-forget apiUpdateWorkspace).
   */
  import { onMount } from 'svelte';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { getNoteTemplates, fetchTemplates } from '@stores/templates.svelte';
  import {
    getDailyNoteConfig,
    saveDailyNoteSetting,
  } from '@stores/dailyNote.svelte';
  import { formatDailyNoteName } from '@utils/format';
  import type { TemplateEntry } from '@app-types/index';

  const ws = $derived(getActiveWorkspace());
  const templates = $derived(getNoteTemplates());

  // Local state mirrors the config; synced to the store on save.
  let folder = $state('');
  let format = $state('');
  let template = $state('');
  let loaded = $state(false);

  // Load current config from the active workspace on mount + whenever the
  // workspace id changes (switching workspaces should re-populate).
  function loadConfig(): void {
    const cfg = getDailyNoteConfig();
    folder = cfg.folder;
    format = cfg.format;
    template = cfg.template;
    loaded = true;
  }

  onMount(() => {
    fetchTemplates();
    loadConfig();
  });

  // Re-load when the workspace id changes (switching workspaces).
  let lastWsId = $state<string | null>(null);
  $effect(() => {
    const id = ws?.id ?? null;
    if (id !== lastWsId) {
      lastWsId = id;
      if (loaded || id !== null) loadConfig();
    }
  });

  // Live preview of today's date rendered with the current format string.
  const preview = $derived(loaded ? `${formatDailyNoteName(format)}.md` : '');

  // Validation: reject characters outside [A-Za-z0-9/_\-\.: ] in the format.
  const FORMAT_ALLOWED = /^[A-Za-z0-9/_\-\.: ]*$/;
  const formatError = $derived(
    format && !FORMAT_ALLOWED.test(format)
      ? 'Only letters, digits, / - _ : . and spaces are allowed.'
      : null,
  );
  const canSave = $derived(loaded && !formatError && ws !== null);

  function saveFolder(): void {
    if (!canSave) return;
    const trimmed = folder.replace(/^\/+|\/+$/g, '');
    folder = trimmed;
    saveDailyNoteSetting('folder', trimmed);
  }

  function saveFormat(): void {
    if (!canSave || formatError) return;
    saveDailyNoteSetting('format', format);
  }

  function saveTemplate(next: string): void {
    template = next;
    if (ws) saveDailyNoteSetting('template', next);
  }

  function handleTemplateClick(t: TemplateEntry | null): void {
    saveTemplate(t ? t.path : 'none');
  }
</script>

<h2 class="modal-title">Daily Notes</h2>
<p class="section-desc">
  One click on the calendar button in the file tree creates (or opens) today's note.
</p>

{#if !ws}
  <p class="form-hint">No active workspace — create one first.</p>
{:else}
  <div class="dn-field">
    <label class="form-label" for="dn-folder">Folder</label>
    <input
      id="dn-folder"
      class="form-input"
      type="text"
      bind:value={folder}
      onchange={saveFolder}
      placeholder="Daily"
    />
    <span class="form-hint">Where today's note will be created. Relative to the workspace root.</span>
  </div>

  <div class="dn-field">
    <label class="form-label" for="dn-format">Date format</label>
    <input
      id="dn-format"
      class="form-input"
      class:input-error={!!formatError}
      type="text"
      bind:value={format}
      onchange={saveFormat}
      placeholder="YYYY-MM-DD"
      aria-invalid={!!formatError}
      aria-describedby={formatError ? 'dn-format-error' : 'dn-format-hint'}
    />
    {#if formatError}
      <span id="dn-format-error" class="form-error">{formatError}</span>
    {:else}
      <span id="dn-format-hint" class="form-hint">
        Tokens: YYYY, MM, DD, HH, mm. Use <code>/</code> to nest folders (e.g. YYYY/MM/DD).
      </span>
    {/if}
    {#if preview}
      <span class="dn-preview">→ {preview}</span>
    {/if}
  </div>

  <div class="dn-field">
    <label class="form-label" for="dn-template">Template</label>
    <select
      id="dn-template"
      class="form-input"
      value={template}
      onchange={(e) => handleTemplateClick(
        e.currentTarget.value === 'none'
          ? null
          : templates.find((t) => t.path === e.currentTarget.value) ?? null,
      )}
    >
      <option value="none">None (blank note)</option>
      {#each templates as t (t.path)}
        <option value={t.path}>{t.name}</option>
      {/each}
    </select>
    <span class="form-hint">
      The template's content becomes the new daily note's body. Its frontmatter (if any) lands verbatim.
    </span>
  </div>
{/if}

<style>
  .modal-title {
    font-size: 18px;
    font-weight: 600;
    color: var(--color-text-primary);
    margin: 0 0 4px;
  }

  .section-desc {
    font-size: 13px;
    color: var(--color-text-secondary);
    margin: 0 0 20px;
  }

  .dn-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-bottom: 16px;
  }

  .form-label {
    font-size: 13px;
    font-weight: 500;
    color: var(--color-text-secondary);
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

  .form-input.input-error {
    border-color: var(--color-danger);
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
  }

  .form-hint code {
    font-family: var(--font-mono);
    background: var(--color-surface-secondary);
    padding: 1px 4px;
    border-radius: 3px;
  }

  .form-error {
    display: block;
    font-size: 12px;
    color: var(--color-danger);
  }

  .dn-preview {
    display: block;
    font-size: 12px;
    color: var(--color-text-secondary);
    font-family: var(--font-mono);
    margin-top: 4px;
  }
</style>
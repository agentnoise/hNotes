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
  import { getTidyPlan, applyTidy, type TidyPlan } from '@api/dailyNotes';
  import { refreshTree } from '@stores/fileTree.svelte';
  import { applyLinkUpdates } from '@stores/linkUpdates.svelte';
  import { showToast } from '@stores/toast.svelte';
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

  // ---- §75 tidy: rename old daily notes to the date format ----
  let plan = $state<TidyPlan | null>(null);
  let ticked = $state<Record<string, boolean>>({});
  let tidyBusy = $state(false);
  let tidyError = $state<string | null>(null);
  const tickedCount = $derived(plan ? plan.moves.filter((m) => ticked[m.from]).length : 0);

  async function checkNames(): Promise<void> {
    tidyBusy = true;
    tidyError = null;
    try {
      const p = await getTidyPlan(folder, format, ws?.root_path);
      // Flagged dates (a typo'd year, say) start unticked: the user decides.
      ticked = Object.fromEntries(p.moves.map((m) => [m.from, !m.flag]));
      plan = p;
    } catch (e) {
      plan = null;
      tidyError = e instanceof Error ? e.message : 'Could not check the names';
    } finally {
      tidyBusy = false;
    }
  }

  async function rename(): Promise<void> {
    if (!plan) return;
    tidyBusy = true;
    tidyError = null;
    try {
      const chosen = plan.moves.filter((m) => ticked[m.from]).map((m) => m.from);
      const r = await applyTidy(folder, format, chosen, ws?.root_path);
      applyLinkUpdates(r); // Its toast is replaced below
      await refreshTree();
      const links = r.links_updated.length ? `, links updated in ${r.links_updated.length} ${r.links_updated.length === 1 ? 'file' : 'files'}` : '';
      const broken = r.links_broken.length ? `; links in ${r.links_broken.length} couldn't be updated` : '';
      const failed = r.failed.length ? `; ${r.failed.length} couldn't be renamed` : '';
      showToast(`Renamed ${r.moved.length} daily ${r.moved.length === 1 ? 'note' : 'notes'}${links}${broken}${failed}`);
      await checkNames();
    } catch (e) {
      tidyError = e instanceof Error ? e.message : 'Could not rename';
    } finally {
      tidyBusy = false;
    }
  }

  const tail = (p: string): string => p.split('/').slice(-2).join('/');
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

  <div class="dn-field">
    <span class="form-label">Tidy names</span>
    <span class="form-hint">
      Rename the daily notes already in this folder (named 6-2-2025, 06-02-2025 and the like) to the date
      format. You see the list first; nothing changes until you press Rename. Links to them are updated.
    </span>
    <div class="dn-actions">
      <button class="btn-cancel" type="button" onclick={checkNames} disabled={tidyBusy || !!formatError}>
        {plan ? 'Check again' : 'Check names'}
      </button>
      {#if plan && plan.moves.length}
        <button class="btn-confirm" type="button" onclick={rename} disabled={tidyBusy || tickedCount === 0}>
          {tidyBusy ? 'Renaming…' : `Rename ${tickedCount}`}
        </button>
      {/if}
    </div>
    {#if tidyError}<span class="form-error">{tidyError}</span>{/if}
    {#if plan}
      <p class="form-hint">
        {plan.moves.length} to rename · {plan.tidy} already named this way{plan.skipped.length ? ` · ${plan.skipped.length} left alone` : ''}
      </p>
      {#if plan.moves.length}
        <ul class="dn-list" aria-label="Renames">
          {#each plan.moves as m (m.from)}
            <li>
              <label>
                <input type="checkbox" bind:checked={ticked[m.from]} />
                <span class="dn-from" title={m.from}>{tail(m.from)}</span>
                <span class="dn-arrow">→</span>
                <span title={m.to}>{tail(m.to)}</span>
              </label>
              {#if m.flag}<span class="dn-flag">{m.flag}</span>{/if}
            </li>
          {/each}
        </ul>
      {/if}
      {#if plan.skipped.length}
        <details class="dn-skipped">
          <summary>Left alone ({plan.skipped.length})</summary>
          <ul class="dn-list">
            {#each plan.skipped as s (s.path)}
              <li><span title={s.path}>{tail(s.path)}</span> <span class="dn-flag">{s.reason}</span></li>
            {/each}
          </ul>
        </details>
      {/if}
    {/if}
  </div>
{/if}

<style>
  .dn-actions {
    display: flex;
    gap: 8px;
    margin-top: 4px;
  }

  .dn-list {
    max-height: 280px;
    overflow-y: auto;
    margin: 4px 0 0;
    padding: 0;
    list-style: none;
    font-family: var(--font-mono);
    font-size: 12px;
  }

  .dn-list li {
    padding: 3px 0;
  }

  .dn-list label {
    display: flex;
    align-items: center;
    gap: 6px;
    cursor: pointer;
  }

  .dn-from {
    color: var(--color-text-secondary);
  }

  .dn-arrow {
    color: var(--color-text-tertiary);
  }

  .dn-flag {
    display: block;
    margin-left: 22px;
    font-family: var(--font-sans);
    color: var(--color-text-tertiary);
  }

  .dn-skipped summary {
    cursor: pointer;
    font-size: 13px;
    color: var(--color-text-secondary);
  }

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
    box-sizing: border-box;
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
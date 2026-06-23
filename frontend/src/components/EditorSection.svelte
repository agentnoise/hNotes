<script lang="ts">
  /**
   * EditorSection — Settings section for global editor preferences.
   *
   * Holds global `editorPrefs` toggles:
   *  - "Freeze masthead" — pins the masthead while the body scrolls (also
   *    mirrored by the pin button in the masthead byline).
   *  - "Drop cap" — large accent leader letter on a note's first paragraph.
   *  - "Auto attributes" (§58) — seed new markdown notes with default
   *    frontmatter key/value pairs (with `{{token}}` values).
   */
  import {
    isMastheadFrozen,
    setMastheadFrozen,
    isDropCapEnabled,
    setDropCapEnabled,
    isAutoAttributesEnabled,
    setAutoAttributesEnabled,
    getAutoAttributes,
    setAutoAttributes,
  } from '@stores/editorPrefs.svelte';
  import { RESERVED_AUTO_ATTRIBUTE_KEYS } from '@utils/autoAttributes';

  const frozen = $derived(isMastheadFrozen());
  const dropCap = $derived(isDropCapEnabled());
  const autoAttrsOn = $derived(isAutoAttributesEnabled());

  const FREEZE_OPTIONS: { value: boolean; label: string; hint: string }[] = [
    { value: false, label: 'Off', hint: 'Masthead scrolls with the note' },
    { value: true, label: 'On', hint: 'Masthead stays pinned while scrolling' },
  ];

  const DROP_CAP_OPTIONS: { value: boolean; label: string; hint: string }[] = [
    { value: false, label: 'Off', hint: 'Plain first paragraph' },
    { value: true, label: 'On', hint: 'Accent leader letter on the first paragraph' },
  ];

  const AUTO_ATTRS_OPTIONS: { value: boolean; label: string; hint: string }[] = [
    { value: false, label: 'Off', hint: 'New notes start blank' },
    { value: true, label: 'On', hint: 'Seed new markdown notes with these attributes' },
  ];

  // Local editable row list, seeded from the store; persisted (cleaned) on edit.
  let nextRowId = 0;
  let rows = $state(
    getAutoAttributes().map((a) => ({ id: nextRowId++, key: a.key, value: a.value })),
  );

  function persistRows(): void {
    setAutoAttributes(
      rows
        .map((r) => ({ key: r.key.trim(), value: r.value }))
        .filter((r) => r.key.length > 0 && !RESERVED_AUTO_ATTRIBUTE_KEYS.has(r.key)),
    );
  }

  function addRow(): void {
    rows = [...rows, { id: nextRowId++, key: '', value: '' }];
  }

  function removeRow(id: number): void {
    rows = rows.filter((r) => r.id !== id);
    persistRows();
  }

  function updateRow(id: number, field: 'key' | 'value', value: string): void {
    rows = rows.map((r) => (r.id === id ? { ...r, [field]: value } : r));
    persistRows();
  }

  /** A key that's reserved (managed elsewhere) and may not be auto-set. */
  function isReservedKey(key: string): boolean {
    return RESERVED_AUTO_ATTRIBUTE_KEYS.has(key.trim());
  }
</script>

<div class="editor-section">
  <h3 class="section-heading">Editor</h3>

  <div class="pref-row">
    <span class="pref-label" id="masthead-freeze-label">Freeze masthead</span>
    <div class="seg" role="group" aria-labelledby="masthead-freeze-label">
      {#each FREEZE_OPTIONS as opt (opt.value)}
        <button
          type="button"
          class="seg-option"
          class:active={frozen === opt.value}
          aria-pressed={frozen === opt.value}
          onclick={() => setMastheadFrozen(opt.value)}
        >
          <span class="seg-option-label">{opt.label}</span>
          <span class="seg-option-hint">{opt.hint}</span>
        </button>
      {/each}
    </div>
  </div>

  <div class="pref-row">
    <span class="pref-label" id="drop-cap-label">Drop cap</span>
    <div class="seg" role="group" aria-labelledby="drop-cap-label">
      {#each DROP_CAP_OPTIONS as opt (opt.value)}
        <button
          type="button"
          class="seg-option"
          class:active={dropCap === opt.value}
          aria-pressed={dropCap === opt.value}
          onclick={() => setDropCapEnabled(opt.value)}
        >
          <span class="seg-option-label">{opt.label}</span>
          <span class="seg-option-hint">{opt.hint}</span>
        </button>
      {/each}
    </div>
  </div>

  <div class="pref-row">
    <span class="pref-label" id="auto-attrs-label">Auto attributes</span>
    <div class="seg" role="group" aria-labelledby="auto-attrs-label">
      {#each AUTO_ATTRS_OPTIONS as opt (opt.value)}
        <button
          type="button"
          class="seg-option"
          class:active={autoAttrsOn === opt.value}
          aria-pressed={autoAttrsOn === opt.value}
          onclick={() => setAutoAttributesEnabled(opt.value)}
        >
          <span class="seg-option-label">{opt.label}</span>
          <span class="seg-option-hint">{opt.hint}</span>
        </button>
      {/each}
    </div>
  </div>

  {#if autoAttrsOn}
    <div class="attrs-editor">
      {#each rows as row (row.id)}
        {@const reserved = isReservedKey(row.key)}
        <div class="attr-entry">
          <div class="attr-row">
            <input
              class="attr-input attr-key"
              class:invalid={reserved}
              type="text"
              placeholder="key"
              value={row.key}
              aria-label="Attribute key"
              aria-invalid={reserved}
              oninput={(e) => updateRow(row.id, 'key', (e.target as HTMLInputElement).value)}
            />
            <input
              class="attr-input attr-value"
              type="text"
              placeholder="value"
              value={row.value}
              aria-label="Attribute value"
              disabled={reserved}
              oninput={(e) => updateRow(row.id, 'value', (e.target as HTMLInputElement).value)}
            />
            <button
              type="button"
              class="attr-remove"
              onclick={() => removeRow(row.id)}
              aria-label="Remove attribute"
              title="Remove"
            >×</button>
          </div>
          {#if reserved}
            <p class="attr-error" role="alert">
              “{row.key.trim()}” is managed elsewhere (banner picker / tag pills)
              and can't be auto-set — this row won't be saved.
            </p>
          {/if}
        </div>
      {/each}
      <button type="button" class="attr-add" onclick={addRow}>+ Add attribute</button>
      <p class="attrs-help">
        Added to new markdown notes (existing notes and template values are never
        overwritten). Tokens: <code>{'{{date}}'}</code>, <code>{'{{datetime}}'}</code>,
        <code>{'{{title}}'}</code>, <code>{'{{workspace}}'}</code>. <code>banner</code>
        and <code>tags</code> are managed elsewhere and ignored here.
      </p>
    </div>
  {/if}

  <p class="pref-helper">
    Applies to the note editor. You can also toggle Freeze from the pin button
    in a note's masthead.
  </p>
</div>

<style>
  .section-heading {
    font-family: var(--font-disp);
    font-size: 22px;
    font-weight: 600;
    color: var(--color-text-heading);
    margin: 0 0 18px;
  }

  .pref-row {
    display: flex;
    align-items: flex-start;
    gap: 16px;
    margin-bottom: 8px;
  }

  .pref-label {
    flex-shrink: 0;
    width: 130px;
    padding-top: 8px;
    font-size: 13px;
    font-weight: 600;
    color: var(--color-text-primary);
  }

  .seg {
    display: flex;
    gap: 8px;
    flex: 1;
  }

  .seg-option {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    flex: 1;
    padding: 8px 12px;
    border: 1px solid var(--color-border-primary);
    border-radius: 0;
    background: var(--color-surface-primary);
    cursor: pointer;
    text-align: left;
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }

  .seg-option:hover {
    border-color: var(--color-interactive);
  }

  .seg-option.active {
    border-color: var(--color-interactive);
    background: var(--color-surface-active);
  }

  .seg-option-label {
    font-size: 13px;
    font-weight: 600;
    color: var(--color-text-primary);
  }

  .seg-option.active .seg-option-label {
    color: var(--color-interactive);
  }

  .seg-option-hint {
    font-size: 11px;
    color: var(--color-text-secondary);
  }

  .pref-helper {
    margin: 8px 0 0;
    font-size: 12px;
    line-height: 1.4;
    color: var(--color-text-tertiary);
  }

  /* Auto-attributes key/value list editor. */
  .attrs-editor {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin: 4px 0 8px;
    padding: 12px;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-md);
    background: var(--color-surface-secondary);
  }

  .attr-entry {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .attr-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .attr-input.invalid {
    border-color: var(--color-danger);
  }

  .attr-input:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .attr-error {
    margin: 0 0 0 2px;
    font-size: 11px;
    line-height: 1.4;
    color: var(--color-danger);
  }

  .attr-input {
    padding: 5px 8px;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-sm);
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    font-size: 13px;
    outline: none;
  }

  .attr-input:focus {
    border-color: var(--color-border-focus);
  }

  .attr-key {
    width: 130px;
    flex-shrink: 0;
    font-family: var(--font-mono);
  }

  .attr-value {
    flex: 1;
    min-width: 0;
  }

  .attr-remove {
    flex-shrink: 0;
    width: 24px;
    height: 24px;
    padding: 0;
    border: none;
    border-radius: var(--border-radius-sm);
    background: transparent;
    color: var(--color-text-tertiary);
    font-size: 16px;
    line-height: 1;
    cursor: pointer;
  }

  .attr-remove:hover {
    color: var(--color-danger);
  }

  .attr-add {
    align-self: flex-start;
    margin-top: 2px;
    padding: 4px 10px;
    border: 1px dashed var(--color-border-secondary);
    border-radius: var(--border-radius-sm);
    background: transparent;
    color: var(--color-text-secondary);
    font-size: 12px;
    cursor: pointer;
  }

  .attr-add:hover {
    color: var(--color-interactive);
    border-color: var(--color-interactive);
  }

  .attrs-help {
    margin: 4px 0 0;
    font-size: 11px;
    line-height: 1.5;
    color: var(--color-text-tertiary);
  }

  .attrs-help code {
    font-family: var(--font-mono);
    font-size: 10.5px;
    color: var(--color-text-secondary);
  }
</style>

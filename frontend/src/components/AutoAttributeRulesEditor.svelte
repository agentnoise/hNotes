<script lang="ts">
  /**
   * §58 (expansion) — editor for conditional auto-attribute rules. Each rule
   * matches new notes by parent-folder + name glob and seeds both frontmatter
   * attributes and tags. Reads/writes the global `editorPrefs` rule list,
   * persisting a cleaned copy on every edit (mirrors the old flat editor).
   */
  import {
    getAutoAttributeRules,
    setAutoAttributeRules,
  } from '@stores/editorPrefs.svelte';
  import { runAutoAttributesNow } from '@stores/autoAttributesSeed';
  import { getCurrentRootPath } from '@stores/fileTree.svelte';
  import { showToast } from '@stores/toast.svelte';
  import { isReservedAutoAttributeKey, type AutoAttrRule } from '@utils/autoAttributes';

  interface AttrRow {
    rid: number;
    key: string;
    value: string;
  }
  interface FolderRow {
    rid: number;
    value: string;
  }
  interface EditRule {
    id: string;
    folders: FolderRow[];
    name: string;
    attrs: AttrRow[];
    tagsText: string;
  }

  let nextId = 0;
  function newId(): string {
    try {
      return crypto.randomUUID();
    } catch {
      return `rule-${Date.now()}-${nextId++}`;
    }
  }

  // Seed local editable state from the store.
  let rules = $state<EditRule[]>(
    getAutoAttributeRules().map((r) => ({
      id: r.id,
      folders: r.folders.map((f) => ({ rid: nextId++, value: f })),
      name: r.name,
      attrs: r.attributes.map((a) => ({ rid: nextId++, key: a.key, value: a.value })),
      tagsText: r.tags.join(', '),
    })),
  );

  function parseTags(text: string): string[] {
    return text
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t.length > 0);
  }

  function persist(): void {
    const cleaned: AutoAttrRule[] = rules.map((r) => ({
      id: r.id,
      folders: r.folders.map((f) => f.value.trim()).filter((f) => f.length > 0),
      name: r.name.trim(),
      attributes: r.attrs
        .map((a) => ({ key: a.key.trim(), value: a.value }))
        .filter((a) => a.key.length > 0 && !isReservedAutoAttributeKey(a.key)),
      tags: parseTags(r.tagsText),
    }));
    setAutoAttributeRules(cleaned);
  }

  function addRule(): void {
    // Start with one empty folder input to type into; blank = any folder.
    rules = [...rules, { id: newId(), folders: [{ rid: nextId++, value: '' }], name: '', attrs: [], tagsText: '' }];
    // Don't persist an empty rule until it has content.
  }
  function removeRule(id: string): void {
    rules = rules.filter((r) => r.id !== id);
    persist();
  }
  function updateRuleField(id: string, field: 'name' | 'tagsText', value: string): void {
    rules = rules.map((r) => (r.id === id ? { ...r, [field]: value } : r));
    persist();
  }
  function addFolder(id: string): void {
    rules = rules.map((r) =>
      r.id === id ? { ...r, folders: [...r.folders, { rid: nextId++, value: '' }] } : r,
    );
  }
  function removeFolder(id: string, rid: number): void {
    rules = rules.map((r) =>
      r.id === id ? { ...r, folders: r.folders.filter((f) => f.rid !== rid) } : r,
    );
    persist();
  }
  function updateFolder(id: string, rid: number, value: string): void {
    rules = rules.map((r) =>
      r.id === id
        ? { ...r, folders: r.folders.map((f) => (f.rid === rid ? { ...f, value } : f)) }
        : r,
    );
    persist();
  }
  function addAttr(id: string): void {
    rules = rules.map((r) =>
      r.id === id ? { ...r, attrs: [...r.attrs, { rid: nextId++, key: '', value: '' }] } : r,
    );
  }
  function removeAttr(id: string, rid: number): void {
    rules = rules.map((r) =>
      r.id === id ? { ...r, attrs: r.attrs.filter((a) => a.rid !== rid) } : r,
    );
    persist();
  }
  function updateAttr(id: string, rid: number, field: 'key' | 'value', value: string): void {
    rules = rules.map((r) =>
      r.id === id
        ? { ...r, attrs: r.attrs.map((a) => (a.rid === rid ? { ...a, [field]: value } : a)) }
        : r,
    );
    persist();
  }

  // §58 "Run now" — apply the current rules to every existing note.
  let running = $state(false);
  const hasRules = $derived(rules.length > 0);

  async function runNow(): Promise<void> {
    persist(); // make sure any in-flight edits are saved before running
    running = true;
    try {
      const res = await runAutoAttributesNow(getCurrentRootPath() || undefined);
      const parts = [`Updated ${res.updated} of ${res.scanned} note${res.scanned === 1 ? '' : 's'}`];
      if (res.failed > 0) parts.push(`${res.failed} failed`);
      showToast(parts.join(' · '));
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Run failed');
    } finally {
      running = false;
    }
  }
</script>

<div class="rules-editor">
  {#each rules as rule (rule.id)}
    <div class="rule-card">
      <div class="rule-head">
        <div class="match-fields">
          <div class="match-field">
            <span>Folders <span class="field-hint">— matches any of these; blank = any folder</span></span>
            {#each rule.folders as f (f.rid)}
              <div class="folder-row">
                <input
                  class="folder-input"
                  type="text"
                  placeholder="any folder — e.g. projects/**"
                  value={f.value}
                  aria-label="Folder glob"
                  oninput={(e) => updateFolder(rule.id, f.rid, (e.target as HTMLInputElement).value)}
                />
                <button
                  type="button"
                  class="attr-remove"
                  onclick={() => removeFolder(rule.id, f.rid)}
                  aria-label="Remove folder"
                  title="Remove folder"
                >×</button>
              </div>
            {/each}
            <button type="button" class="ghost-add" onclick={() => addFolder(rule.id)}>+ folder</button>
          </div>
          <label class="match-field">
            <span>Name</span>
            <input
              type="text"
              placeholder="any name — e.g. *meeting*"
              value={rule.name}
              oninput={(e) => updateRuleField(rule.id, 'name', (e.target as HTMLInputElement).value)}
            />
          </label>
        </div>
        <button
          type="button"
          class="rule-remove"
          onclick={() => removeRule(rule.id)}
          aria-label="Remove rule"
          title="Remove rule"
        >×</button>
      </div>

      <div class="rule-body">
        <div class="field-group">
          <span class="field-legend">Attributes</span>
          {#each rule.attrs as a (a.rid)}
            {@const reserved = isReservedAutoAttributeKey(a.key)}
            <div class="attr-row">
              <input
                class="attr-input"
                class:invalid={reserved}
                type="text"
                placeholder="key"
                value={a.key}
                aria-label="Attribute key"
                aria-invalid={reserved}
                oninput={(e) => updateAttr(rule.id, a.rid, 'key', (e.target as HTMLInputElement).value)}
              />
              <input
                class="attr-input"
                type="text"
                placeholder="value"
                value={a.value}
                aria-label="Attribute value"
                disabled={reserved}
                oninput={(e) => updateAttr(rule.id, a.rid, 'value', (e.target as HTMLInputElement).value)}
              />
              <button
                type="button"
                class="attr-remove"
                onclick={() => removeAttr(rule.id, a.rid)}
                aria-label="Remove attribute"
                title="Remove"
              >×</button>
            </div>
            {#if reserved}
              <p class="field-error" role="alert">
                “{a.key.trim()}” is managed elsewhere — use the Tags field below for tags. This row won't be saved.
              </p>
            {/if}
          {/each}
          <button type="button" class="ghost-add" onclick={() => addAttr(rule.id)}>+ attribute</button>
        </div>

        <label class="field-group tags-field">
          <span class="field-legend">Tags</span>
          <input
            type="text"
            placeholder="comma-separated — e.g. work, {'{{folder}}'}"
            value={rule.tagsText}
            aria-label="Tags"
            oninput={(e) => updateRuleField(rule.id, 'tagsText', (e.target as HTMLInputElement).value)}
          />
        </label>
      </div>
    </div>
  {/each}

  <div class="rules-actions">
    <button type="button" class="rule-add" onclick={addRule}>+ Add rule</button>
    <button
      type="button"
      class="btn-confirm run-now"
      onclick={runNow}
      disabled={running || !hasRules}
      title="Apply these rules to every existing note now (adds only missing tags/attributes)"
    >{running ? 'Running…' : 'Run now'}</button>
  </div>

  <p class="rules-help">
    Rules seed new markdown notes on create (existing notes and template values
    are never overwritten). A rule applies when <strong>any</strong> of its
    <strong>Folders</strong> match (or it lists none) <em>and</em> its
    <strong>Name</strong> glob matches — leave a field blank to match any.
    Globs: <code>*</code> within a folder, <code>**</code> across subfolders,
    <code>?</code> one character (e.g. <code>projects/**</code>,
    <code>*meeting*</code>, <code>20??-??-??</code>). Tokens in values/tags:
    <code>{'{{date}}'}</code>, <code>{'{{title}}'}</code>,
    <code>{'{{folder}}'}</code>, <code>{'{{workspace}}'}</code>.
    <strong>Run now</strong> applies the current rules to every existing note —
    it only adds missing tags/attributes, never overwrites, so it's safe to
    re-run.
  </p>
</div>

<style>
  .rules-editor {
    display: flex;
    flex-direction: column;
    gap: 12px;
    margin-top: 8px;
  }

  .rule-card {
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-md);
    padding: 10px 12px;
    background: var(--color-surface-secondary);
  }

  .rule-head {
    display: flex;
    align-items: flex-start;
    gap: 8px;
  }

  .match-fields {
    display: flex;
    flex-direction: column;
    gap: 10px;
    flex: 1;
    min-width: 0;
  }

  .folder-row {
    display: flex;
    gap: 6px;
  }

  .folder-row .folder-input {
    flex: 1;
  }

  .field-hint {
    font-weight: 400;
    text-transform: none;
    letter-spacing: 0;
  }

  .match-field {
    display: flex;
    flex-direction: column;
    gap: 3px;
    flex: 1;
    min-width: 0;
    font-size: 11px;
    color: var(--color-text-tertiary);
  }

  .match-field input,
  .attr-input,
  .folder-input,
  .tags-field input {
    padding: 5px 8px;
    font-size: 13px;
    font-family: var(--font-mono, monospace);
    color: var(--color-text-primary);
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-sm);
    min-width: 0;
  }

  .attr-input.invalid {
    border-color: var(--color-danger);
  }

  .rule-body {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-top: 10px;
  }

  .field-group {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .field-legend {
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--color-text-tertiary);
  }

  .attr-row {
    display: flex;
    gap: 6px;
  }

  .attr-row .attr-input {
    flex: 1;
  }

  .attr-remove,
  .rule-remove {
    flex-shrink: 0;
    width: 26px;
    border: 1px solid var(--color-border-primary);
    border-radius: var(--border-radius-sm);
    background: var(--color-surface-primary);
    color: var(--color-text-tertiary);
    cursor: pointer;
    font-size: 16px;
    line-height: 1;
  }

  .attr-remove:hover,
  .rule-remove:hover {
    color: var(--color-danger);
    border-color: var(--color-danger);
  }

  .ghost-add,
  .rule-add {
    align-self: flex-start;
    padding: 4px 10px;
    font-size: 12px;
    background: none;
    border: 1px dashed var(--color-border-primary);
    border-radius: var(--border-radius-sm);
    color: var(--color-text-secondary);
    cursor: pointer;
  }

  .ghost-add:hover,
  .rule-add:hover {
    color: var(--color-interactive);
    border-color: var(--color-interactive);
  }

  .rules-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  /* Reuse the global .btn-confirm colors; just size it to the settings row. */
  .run-now {
    padding: 5px 12px;
    font-size: 12px;
    border-radius: var(--border-radius-sm);
  }

  .run-now:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .field-error {
    margin: 0;
    font-size: 11px;
    color: var(--color-danger);
  }

  .rules-help {
    margin: 4px 0 0;
    font-size: 11px;
    line-height: 1.5;
    color: var(--color-text-tertiary);
  }

  .rules-help code {
    font-family: var(--font-mono, monospace);
    font-size: 10px;
    background: var(--color-surface-secondary);
    padding: 1px 4px;
    border-radius: 3px;
  }
</style>

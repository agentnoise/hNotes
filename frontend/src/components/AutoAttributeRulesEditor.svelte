<script lang="ts">
  /**
   * §58 (expansion) — editor for conditional auto-attribute rules. A rule's
   * Name glob applies to all of its folders; each folder carries its OWN
   * attributes + tags, so one rule can seed different tags/attributes for
   * different folders. Persists a cleaned copy to `editorPrefs` on every edit.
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
  interface FolderScope {
    fid: number;
    folder: string;
    attrs: AttrRow[];
    tagsText: string;
  }
  interface EditRule {
    id: string;
    name: string;
    folders: FolderScope[];
  }

  let nextId = 0;
  function newId(): string {
    try {
      return crypto.randomUUID();
    } catch {
      return `rule-${Date.now()}-${nextId++}`;
    }
  }

  function emptyScope(): FolderScope {
    return { fid: nextId++, folder: '', attrs: [], tagsText: '' };
  }

  // Seed local editable state from the store.
  let rules = $state<EditRule[]>(
    getAutoAttributeRules().map((r) => ({
      id: r.id,
      name: r.name,
      folders: r.folders.map((f) => ({
        fid: nextId++,
        folder: f.folder,
        attrs: f.attributes.map((a) => ({ rid: nextId++, key: a.key, value: a.value })),
        tagsText: f.tags.join(', '),
      })),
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
      name: r.name.trim(),
      folders: r.folders.map((f) => ({
        folder: f.folder.trim(),
        attributes: f.attrs
          .map((a) => ({ key: a.key.trim(), value: a.value }))
          .filter((a) => a.key.length > 0 && !isReservedAutoAttributeKey(a.key)),
        tags: parseTags(f.tagsText),
      })),
    }));
    setAutoAttributeRules(cleaned);
  }

  function patchRule(id: string, fn: (r: EditRule) => EditRule): void {
    rules = rules.map((r) => (r.id === id ? fn(r) : r));
  }
  function patchFolder(ruleId: string, fid: number, fn: (f: FolderScope) => FolderScope): void {
    patchRule(ruleId, (r) => ({
      ...r,
      folders: r.folders.map((f) => (f.fid === fid ? fn(f) : f)),
    }));
  }

  function addRule(): void {
    rules = [...rules, { id: newId(), name: '', folders: [emptyScope()] }];
    // Don't persist an empty rule until it has content.
  }
  function removeRule(id: string): void {
    rules = rules.filter((r) => r.id !== id);
    persist();
  }
  function updateRuleName(id: string, value: string): void {
    patchRule(id, (r) => ({ ...r, name: value }));
    persist();
  }

  function addFolder(ruleId: string): void {
    patchRule(ruleId, (r) => ({ ...r, folders: [...r.folders, emptyScope()] }));
  }
  function removeFolder(ruleId: string, fid: number): void {
    patchRule(ruleId, (r) => ({ ...r, folders: r.folders.filter((f) => f.fid !== fid) }));
    persist();
  }
  function updateFolderGlob(ruleId: string, fid: number, value: string): void {
    patchFolder(ruleId, fid, (f) => ({ ...f, folder: value }));
    persist();
  }
  function updateFolderTags(ruleId: string, fid: number, value: string): void {
    patchFolder(ruleId, fid, (f) => ({ ...f, tagsText: value }));
    persist();
  }

  function addAttr(ruleId: string, fid: number): void {
    patchFolder(ruleId, fid, (f) => ({
      ...f,
      attrs: [...f.attrs, { rid: nextId++, key: '', value: '' }],
    }));
  }
  function removeAttr(ruleId: string, fid: number, rid: number): void {
    patchFolder(ruleId, fid, (f) => ({ ...f, attrs: f.attrs.filter((a) => a.rid !== rid) }));
    persist();
  }
  function updateAttr(
    ruleId: string,
    fid: number,
    rid: number,
    field: 'key' | 'value',
    value: string,
  ): void {
    patchFolder(ruleId, fid, (f) => ({
      ...f,
      attrs: f.attrs.map((a) => (a.rid === rid ? { ...a, [field]: value } : a)),
    }));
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
        <label class="match-field">
          <span>Name <span class="field-hint">— applies to every folder below; blank = any name</span></span>
          <input
            type="text"
            placeholder="any name — e.g. *meeting*"
            value={rule.name}
            oninput={(e) => updateRuleName(rule.id, (e.target as HTMLInputElement).value)}
          />
        </label>
        <button
          type="button"
          class="rule-remove"
          onclick={() => removeRule(rule.id)}
          aria-label="Remove rule"
          title="Remove rule"
        >×</button>
      </div>

      <div class="folders">
        {#each rule.folders as f (f.fid)}
          <div class="folder-card">
            <div class="folder-head">
              <input
                class="folder-input"
                type="text"
                placeholder="any folder — e.g. projects/**"
                value={f.folder}
                aria-label="Folder glob"
                oninput={(e) => updateFolderGlob(rule.id, f.fid, (e.target as HTMLInputElement).value)}
              />
              <button
                type="button"
                class="attr-remove"
                onclick={() => removeFolder(rule.id, f.fid)}
                aria-label="Remove folder"
                title="Remove folder"
              >×</button>
            </div>

            <div class="field-group">
              <span class="field-legend">Attributes</span>
              {#each f.attrs as a (a.rid)}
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
                    oninput={(e) => updateAttr(rule.id, f.fid, a.rid, 'key', (e.target as HTMLInputElement).value)}
                  />
                  <input
                    class="attr-input"
                    type="text"
                    placeholder="value"
                    value={a.value}
                    aria-label="Attribute value"
                    disabled={reserved}
                    oninput={(e) => updateAttr(rule.id, f.fid, a.rid, 'value', (e.target as HTMLInputElement).value)}
                  />
                  <button
                    type="button"
                    class="attr-remove"
                    onclick={() => removeAttr(rule.id, f.fid, a.rid)}
                    aria-label="Remove attribute"
                    title="Remove"
                  >×</button>
                </div>
                {#if reserved}
                  <p class="field-error" role="alert">
                    “{a.key.trim()}” is managed elsewhere — use the Tags field for tags. This row won't be saved.
                  </p>
                {/if}
              {/each}
              <button type="button" class="ghost-add" onclick={() => addAttr(rule.id, f.fid)}>+ attribute</button>
            </div>

            <label class="field-group tags-field">
              <span class="field-legend">Tags</span>
              <input
                type="text"
                placeholder="comma-separated — e.g. work, {'{{folder}}'}"
                value={f.tagsText}
                aria-label="Tags"
                oninput={(e) => updateFolderTags(rule.id, f.fid, (e.target as HTMLInputElement).value)}
              />
            </label>
          </div>
        {/each}
        <button type="button" class="ghost-add" onclick={() => addFolder(rule.id)}>+ folder</button>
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
    are never overwritten). A rule's <strong>Name</strong> glob applies to all
    of its folders; each <strong>folder</strong> then seeds its own
    attributes + tags — so one rule can give different folders different tags.
    Leave a field blank to match any. Globs: <code>*</code> within a folder,
    <code>**</code> across subfolders, <code>?</code> one character (e.g.
    <code>projects/**</code>, <code>*meeting*</code>, <code>20??-??-??</code>).
    Tokens in values/tags: <code>{'{{date}}'}</code>, <code>{'{{title}}'}</code>,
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
    align-items: flex-end;
    gap: 8px;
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

  /* Per-folder scope: its own attributes + tags. */
  .folders {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-top: 10px;
  }

  .folder-card {
    display: flex;
    flex-direction: column;
    gap: 10px;
    border: 1px solid var(--color-border-primary);
    border-left: 3px solid var(--color-interactive);
    border-radius: var(--border-radius-sm);
    padding: 8px 10px;
    background: var(--color-surface-primary);
  }

  .folder-head {
    display: flex;
    gap: 6px;
  }

  .folder-head .folder-input {
    flex: 1;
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

<script lang="ts">
  /**
   * PluginListSetting (§81) — edits a plugin's `list` setting: a card per
   * item with the list's fields, plus Add / Remove.
   *
   * The list's value is a JSON array of items (each with an `id`). A secret
   * field of an item is a separate form value under `<list>.<field>:<id>`,
   * kept on the server like any other secret: the input starts empty and
   * says "Saved" when one is set. Removing an item drops its secret values
   * from the form; the server forgets the item's saved secrets on save.
   */
  import type { PluginSettingDef } from '@app-types/index';
  import { parseListItems, newListItem, listSecretKey, type ListItem } from '@utils/pluginSettings';

  interface Props {
    def: PluginSettingDef;
    values: Record<string, string>;
    secretsSet: string[];
    /** Set a form value; `undefined` removes it. */
    onset: (key: string, value: string | undefined) => void;
  }

  const { def, values, secretsSet, onset }: Props = $props();

  const items = $derived(parseListItems(values[def.key]));
  const fields = $derived(def.fields ?? []);

  function write(next: ListItem[]): void {
    onset(def.key, JSON.stringify(next));
  }

  function setField(index: number, key: string, value: string): void {
    write(items.map((item, i) => (i === index ? { ...item, [key]: value } : item)));
  }

  function add(): void {
    write([...items, newListItem(def)]);
  }

  function remove(index: number): void {
    const gone = items[index];
    for (const f of fields.filter((x) => x.secret)) {
      onset(listSecretKey(def.key, f.key, gone.id), undefined);
    }
    write(items.filter((_, i) => i !== index));
  }
</script>

<fieldset class="list-setting">
  <legend class="list-setting__legend">{def.label}</legend>
  {#if items.length === 0}
    <p class="list-setting__empty">None yet.</p>
  {/if}
  {#each items as item, index (item.id)}
    <div class="list-setting__item" role="group" aria-label="{def.label} {index + 1}">
      {#each fields as f (f.key)}
        <label class="list-setting__field">
          <span class="list-setting__label">
            {f.label}
            {#if f.required}<span class="required" title="Required">*</span>{/if}
          </span>
          {#if f.secret}
            {@const key = listSecretKey(def.key, f.key, item.id)}
            <input
              type="password"
              autocomplete="off"
              placeholder={secretsSet.includes(key) ? 'Saved (type to replace)' : 'Not set'}
              value={values[key] ?? ''}
              oninput={(e) => onset(key, (e.currentTarget as HTMLInputElement).value)}
            />
          {:else if f.type === 'boolean'}
            <input
              type="checkbox"
              checked={item[f.key] === 'true'}
              onchange={(e) => setField(index, f.key, (e.currentTarget as HTMLInputElement).checked ? 'true' : 'false')}
            />
          {:else if f.type === 'select'}
            <select
              value={item[f.key] ?? ''}
              onchange={(e) => setField(index, f.key, (e.currentTarget as HTMLSelectElement).value)}
            >
              {#if !f.required}<option value="">—</option>{/if}
              {#each f.options ?? [] as opt (opt)}
                <option value={opt}>{opt}</option>
              {/each}
            </select>
          {:else}
            <input
              type={f.type === 'number' ? 'number' : 'text'}
              value={item[f.key] ?? ''}
              oninput={(e) => setField(index, f.key, (e.currentTarget as HTMLInputElement).value)}
            />
          {/if}
        </label>
      {/each}
      <div class="list-setting__item-actions">
        <button type="button" class="btn-sm btn-danger" onclick={() => remove(index)}>Remove</button>
      </div>
    </div>
  {/each}
  <button type="button" class="btn-sm list-setting__add" onclick={add}>+ Add</button>
  {#if fields.some((f) => f.secret)}
    <span class="list-setting__hint">Secret fields are kept on the server, never in the workspace or git.</span>
  {/if}
</fieldset>

<style>
  .list-setting {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    margin: 0;
    padding: 0.75rem;
    border: 1px solid var(--color-border-primary);
    border-radius: 6px;
  }

  .list-setting__legend {
    padding: 0 0.25rem;
    font-size: 0.8125rem;
    font-weight: 500;
    color: var(--color-text-primary);
  }

  .list-setting__empty,
  .list-setting__hint {
    margin: 0;
    font-size: 0.75rem;
    color: var(--color-text-secondary);
  }

  .list-setting__item {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding: 0.625rem;
    border: 1px solid var(--color-border-secondary);
    border-radius: 6px;
    background: var(--color-surface-secondary);
  }

  .list-setting__field {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }

  .list-setting__label {
    font-size: 0.75rem;
    color: var(--color-text-secondary);
  }

  .list-setting__field input[type='text'],
  .list-setting__field input[type='number'],
  .list-setting__field input[type='password'],
  .list-setting__field select {
    padding: 0.375rem 0.5rem;
    border: 1px solid var(--color-border-primary);
    border-radius: 6px;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    font-size: 0.8125rem;
  }

  .list-setting__item-actions {
    display: flex;
    justify-content: flex-end;
  }

  .list-setting__add {
    align-self: flex-start;
  }

  .required {
    color: var(--color-danger);
  }
</style>

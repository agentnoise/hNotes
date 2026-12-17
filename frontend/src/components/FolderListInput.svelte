<script lang="ts">
  /**
   * FolderListInput — edit a list of workspace folders: each folder is a chip
   * with ×, and a text field (suggesting the workspace's folders) adds more.
   * Enter or the Add button adds; a folder already listed is not repeated.
   */
  import { getTree } from '@stores/fileTree.svelte';
  import type { FileNode } from '@app-types/index';

  interface Props {
    folders: string[];
    onChange: (folders: string[]) => void;
    /** Accessible name for the text field. */
    label: string;
    placeholder?: string;
  }
  let { folders, onChange, label, placeholder = 'Folder path' }: Props = $props();

  let draft = $state('');
  const listId = `folder-options-${Math.random().toString(36).slice(2, 8)}`;

  /** Every visible folder in the workspace, by path. */
  const allFolders = $derived.by(() => {
    const out: string[] = [];
    const walk = (nodes: FileNode[] | null | undefined) => {
      for (const n of nodes ?? []) {
        if (!n.is_dir || n.name.startsWith('.')) continue;
        out.push(n.path);
        walk(n.children);
      }
    };
    walk(getTree());
    return out.sort((a, b) => a.localeCompare(b));
  });

  function add(): void {
    const f = draft.trim().replace(/^\/+|\/+$/g, '');
    draft = '';
    if (!f || folders.includes(f)) return;
    onChange([...folders, f]);
  }

  function remove(f: string): void {
    onChange(folders.filter((x) => x !== f));
  }
</script>

<div class="folder-list">
  {#if folders.length}
    <ul class="folder-list__chips">
      {#each folders as f (f)}
        <li class="folder-list__chip">
          <span>{f}</span>
          <button type="button" onclick={() => remove(f)} aria-label="Remove {f}" title="Remove">×</button>
        </li>
      {/each}
    </ul>
  {/if}
  <div class="folder-list__add">
    <input
      class="form-input"
      list={listId}
      aria-label={label}
      {placeholder}
      bind:value={draft}
      onkeydown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          add();
        }
      }}
    />
    <button type="button" class="btn-cancel" onclick={add} disabled={!draft.trim()}>Add</button>
  </div>
  <datalist id={listId}>
    {#each allFolders as f (f)}
      <option value={f}></option>
    {/each}
  </datalist>
</div>

<style>
  .folder-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .folder-list__chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .folder-list__chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 4px 2px 8px;
    border: 1px solid var(--color-border-primary);
    border-radius: 4px;
    font-family: var(--font-mono);
    font-size: 12px;
    color: var(--color-text-primary);
  }

  .folder-list__chip button {
    padding: 0 4px;
    border: none;
    border-radius: 4px;
    background: none;
    color: var(--color-text-tertiary);
    font-size: 14px;
    line-height: 1;
    cursor: pointer;
  }
  .folder-list__chip button:hover {
    background: var(--color-surface-hover);
    color: var(--color-text-primary);
  }

  .folder-list__add {
    display: flex;
    gap: 6px;
  }
  .folder-list__add input {
    flex: 1;
  }
</style>

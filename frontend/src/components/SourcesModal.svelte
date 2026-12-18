<script lang="ts">
  /** §77 — add a source (a note from the Source template plus a row in the
   *  Sources database), or add existing reading notes to the database. */
  import Modal from '@components/Modal.svelte';
  import { SOURCE_STATUSES, SOURCE_TYPES, type SourceCandidate } from '@api/sources';
  import {
    getSourcesDialog,
    closeSourcesDialog,
    openAddExistingSources,
    sourcesFolder,
    sourceNotesFolder,
    submitNewSource,
    loadSourceCandidates,
    submitExistingSources,
  } from '@stores/sources.svelte';

  let title = $state('');
  let type = $state('Book');
  let author = $state('');
  let link = $state('');
  let status = $state('Reading');
  let notesFolder = $state('');
  let error = $state<string | null>(null);
  let busy = $state(false);
  let titleEl: HTMLInputElement | null = $state(null);

  interface Row extends SourceCandidate {
    picked: boolean;
  }
  let rows = $state<Row[]>([]);
  let loading = $state(false);

  const mode = $derived(getSourcesDialog());

  $effect(() => {
    const m = mode;
    if (m === null) return;
    error = null;
    busy = false;
    notesFolder = sourceNotesFolder();
    if (m === 'new') {
      title = '';
      author = '';
      link = '';
      type = 'Book';
      status = 'Reading';
      requestAnimationFrame(() => titleEl?.focus());
    } else {
      void loadRows();
    }
  });

  async function loadRows(): Promise<void> {
    loading = true;
    try {
      rows = (await loadSourceCandidates(notesFolder)).map((c) => ({ ...c, picked: true }));
      error = null;
    } catch (e) {
      rows = [];
      error = e instanceof Error ? e.message : 'Could not list the notes';
    }
    loading = false;
  }

  async function submitNew(): Promise<void> {
    if (busy) return;
    busy = true;
    error = await submitNewSource({ title, type, author, link, status }, notesFolder);
    busy = false;
  }

  async function submitExisting(): Promise<void> {
    if (busy) return;
    busy = true;
    error = await submitExistingSources(rows.filter((r) => r.picked).map((r) => ({ path: r.path, status: r.status })));
    busy = false;
  }

  const picked = $derived(rows.filter((r) => r.picked).length);
  const short = (path: string): string => {
    const prefix = `${notesFolder.replace(/\/+$/, '')}/`;
    return path.startsWith(prefix) ? path.slice(prefix.length) : path;
  };
</script>

<Modal isOpen={mode !== null} onClose={closeSourcesDialog} titleId="sources-title">
  {#if mode === 'new'}
    <h3 id="sources-title" class="modal-title">New source</h3>
    <p class="src-where">A note for your reading notes, and a row in {sourcesFolder()}/Sources.</p>
    <form class="src-form" onsubmit={(e) => { e.preventDefault(); void submitNew(); }}>
      <label class="src-field src-wide">
        <span>Title</span>
        <input bind:this={titleEl} type="text" bind:value={title} placeholder="Debt: The First 5,000 Years" />
      </label>
      <label class="src-field">
        <span>Type</span>
        <select bind:value={type}>
          {#each SOURCE_TYPES as t (t)}<option value={t}>{t}</option>{/each}
        </select>
      </label>
      <label class="src-field">
        <span>Status</span>
        <select bind:value={status}>
          {#each SOURCE_STATUSES as s (s)}<option value={s}>{s}</option>{/each}
        </select>
      </label>
      <label class="src-field src-wide">
        <span>Author</span>
        <input type="text" bind:value={author} placeholder="Optional" />
      </label>
      <label class="src-field src-wide">
        <span>Link</span>
        <input type="url" bind:value={link} placeholder="Optional" />
      </label>
      <label class="src-field src-wide">
        <span>Note goes in</span>
        <input type="text" bind:value={notesFolder} />
      </label>
      {#if error}<p class="src-error src-wide" role="alert">{error}</p>{/if}
      <div class="src-actions src-wide">
        <button class="src-link" type="button" onclick={openAddExistingSources}>Add existing notes…</button>
        <span class="src-spacer"></span>
        <button class="btn-cancel" type="button" onclick={closeSourcesDialog}>Cancel</button>
        <button class="btn-confirm" type="submit" disabled={busy || !title.trim()}>{busy ? 'Adding…' : 'Add'}</button>
      </div>
    </form>
  {:else if mode === 'existing'}
    <h3 id="sources-title" class="modal-title">Add existing notes to Sources</h3>
    <p class="src-where">
      Notes in
      <input class="src-inline" type="text" bind:value={notesFolder} aria-label="Folder to look in" onchange={loadRows} />
      that aren't in {sourcesFolder()}/Sources yet. Nothing moves; each ticked note gets a row.
    </p>
    {#if loading}
      <p class="src-where">Looking…</p>
    {:else if rows.length}
      <ul class="src-list">
        {#each rows as r (r.path)}
          <li>
            <label class="src-check">
              <input type="checkbox" bind:checked={r.picked} />
              <span class="src-title" title={r.path}>{short(r.path)}</span>
            </label>
            <select bind:value={r.status} aria-label="Status of {r.title}">
              {#each SOURCE_STATUSES as s (s)}<option value={s}>{s}</option>{/each}
            </select>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="src-where">No notes to add there.</p>
    {/if}
    {#if error}<p class="src-error" role="alert">{error}</p>{/if}
    <div class="src-actions">
      <span class="src-spacer"></span>
      <button class="btn-cancel" type="button" onclick={closeSourcesDialog}>Cancel</button>
      <button class="btn-confirm" type="button" onclick={submitExisting} disabled={busy || picked === 0}>
        {busy ? 'Adding…' : `Add ${picked}`}
      </button>
    </div>
  {/if}
</Modal>

<style>
  .src-where {
    margin: 0 0 12px;
    font-size: 13px;
    color: var(--color-text-secondary);
  }

  .src-form {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px 12px;
  }

  .src-wide {
    grid-column: 1 / -1;
  }

  .src-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
    color: var(--color-text-secondary);
  }

  .src-field input,
  .src-field select,
  .src-inline,
  .src-list select {
    box-sizing: border-box;
    padding: 7px 10px;
    border: 1px solid var(--color-border-primary);
    border-radius: 6px;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    font: inherit;
    font-size: 14px;
  }

  .src-field input,
  .src-field select {
    width: 100%;
  }

  .src-inline {
    padding: 2px 6px;
    font-size: 13px;
  }

  .src-list {
    list-style: none;
    margin: 0;
    padding: 0;
    max-height: 300px;
    overflow-y: auto;
  }

  .src-list li {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 0;
  }

  .src-list select {
    padding: 3px 6px;
    font-size: 13px;
  }

  .src-check {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: 1;
    min-width: 0;
    font-size: 14px;
    color: var(--color-text-primary);
  }

  .src-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .src-error {
    margin: 4px 0 0;
    font-size: 13px;
    color: var(--color-danger);
  }

  .src-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 12px;
  }

  .src-spacer {
    flex: 1;
  }

  .src-link {
    border: none;
    background: none;
    padding: 0;
    color: var(--color-interactive);
    font: inherit;
    font-size: 13px;
    cursor: pointer;
  }
</style>

<script lang="ts">
  /**
   * FindBar — "Find, open or ask". Before anything is typed it lists the
   * pages used last (Notebook has no tab bar). Enter opens the best match by
   * name; when no name matches it asks the chat, or, without an AI set up,
   * searches inside the notes. Both are always in the list as well, and so is
   * making a note with that name, which comes first when there is none like it
   * and it isn't a question.
   */
  import { getActiveTab, getOpenTabs, openTab } from '@stores/tabs.svelte';
  import { filterNotes } from '@stores/quickSwitcher.svelte';
  import { askChat } from '@stores/aiChatPanel.svelte';
  import { getIsConfigured } from '@stores/aiConfig.svelte';
  import { openSearch, setQuery } from '@stores/search.svelte';
  import { isOverviewNotePath } from '@utils/overviewNote';
  import { getUsedPages } from '@stores/notebook.svelte';
  import { pathExists } from '@stores/fileTree.svelte';
  import { createFromFind, inboxFolder } from '@stores/capture.svelte';
  import { isQuestion, noteName } from '@utils/capture';
  import { folderOfTab, pageName, recentPages } from '@utils/notebookPages';

  interface Props {
    /** Called after something was chosen or the field was left with Escape. */
    onDone?: () => void;
    autofocus?: boolean;
    /** The folder on the left page, where a note can be made. */
    here?: string;
  }
  let { onDone, autofocus = false, here = '' }: Props = $props();

  const MAX_ROWS = 7;

  interface Row {
    key: string;
    label: string;
    about: string;
    run: () => void;
  }

  let input: HTMLInputElement | null = $state(null);
  let query = $state('');
  let open = $state(false);
  let index = $state(0);

  $effect(() => {
    if (autofocus) input?.focus();
  });

  const text = $derived(query.trim());

  /** Where a page is; for a folder's own page, the folder around it. */
  function whereIs(path: string): string {
    const parts = folderOfTab(path).split('/');
    return (isOverviewNotePath(path) ? parts.slice(0, -1) : parts).join(', ');
  }

  function pageRow(path: string): Row {
    return {
      key: path,
      label: pageName(path),
      about: whereIs(path),
      run: () => openTab(path, { preview: true }),
    };
  }

  const rows = $derived.by((): Row[] => {
    if (!text) {
      return recentPages(getUsedPages(), getOpenTabs(), getActiveTab(), pathExists).slice(0, MAX_ROWS).map(pageRow);
    }
    const pages = filterNotes(text).slice(0, MAX_ROWS).map((n) => pageRow(n.path));
    const ask: Row = { key: ':ask', label: `Ask: ${text}`, about: '', run: () => askChat(text) };
    const search: Row = {
      key: ':search',
      label: `Search inside notes: ${text}`,
      about: '',
      run: () => {
        openSearch();
        setQuery(text);
      },
    };
    const others = getIsConfigured() ? [ask, search] : [search];
    const name = noteName(text);
    const taken = pages.some((p) => p.label.toLowerCase() === name.toLowerCase());
    if (!name || taken) return [...pages, ...others];
    const create = [...new Set([inboxFolder(), here])].filter(Boolean).map(
      (folder): Row => ({
        key: `:create ${folder}`,
        label: `Create: ${name}`,
        about: `in ${folder.split('/').pop()}`,
        run: () => void createFromFind(folder, name),
      }),
    );
    return pages.length || isQuestion(text) ? [...pages, ...others, ...create] : [...create, ...others];
  });

  const shown = $derived(open && rows.length > 0);

  function choose(row: Row | undefined): void {
    if (!row) return;
    // Read before clearing: the rows are derived from the query.
    const run = row.run;
    run();
    query = '';
    open = false;
    input?.blur();
    onDone?.();
  }

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      open = true;
      const step = e.key === 'ArrowDown' ? 1 : -1;
      if (rows.length) index = (index + step + rows.length) % rows.length;
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (text || open) choose(rows[index]);
    } else if (e.key === 'Escape') {
      // Handled here, so it doesn't fold a leaf away as well.
      e.preventDefault();
      query = '';
      open = false;
      input?.blur();
      onDone?.();
    }
  }
</script>

<div class="find">
  <label class="find__label" for="nb-find">Find, open or ask</label>
  <div class="find__box">
    <input
      id="nb-find"
      bind:this={input}
      class="find__input"
      type="text"
      autocomplete="off"
      role="combobox"
      aria-expanded={shown}
      aria-controls="nb-find-list"
      aria-activedescendant={shown ? `nb-find-${index}` : undefined}
      bind:value={query}
      oninput={() => {
        open = true;
        index = 0;
      }}
      onfocus={() => {
        open = true;
        index = 0;
      }}
      onblur={() => (open = false)}
      onkeydown={onKeydown}
    />
    {#if shown}
      <ul class="find__list" id="nb-find-list" role="listbox" aria-label={text ? 'Matches' : 'Pages used last'}>
        {#if !text}<li class="find__heading" role="presentation">Used last</li>{/if}
        {#each rows as row, i (row.key)}
          <!-- mousedown, not click: the field keeps the focus until the row has run -->
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <li
            id="nb-find-{i}"
            class="find__row"
            class:find__row--on={i === index}
            role="option"
            aria-selected={i === index}
            onmousedown={(e) => e.preventDefault()}
            onclick={() => choose(row)}
            onmouseenter={() => (index = i)}
          >
            <span class="find__name">{row.label}</span>
            {#if row.about}<span class="find__about">{row.about}</span>{/if}
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</div>

<style>
  .find {
    display: flex;
    align-items: center;
    gap: 12px;
    flex: 1;
    min-width: 0;
    max-width: 640px;
  }

  .find__label {
    color: var(--nb-on-cover);
    white-space: nowrap;
  }

  .find__box {
    position: relative;
    flex: 1;
    min-width: 0;
  }

  .find__input {
    box-sizing: border-box;
    width: 100%;
    height: 42px;
    padding: 0 14px;
    border: none;
    border-radius: 6px;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    font-size: 17px;
  }

  .find__list {
    position: absolute;
    left: 0;
    right: 0;
    bottom: calc(100% + 8px);
    z-index: var(--z-index-dropdown);
    margin: 0;
    padding: 6px;
    list-style: none;
    max-height: min(440px, 60vh);
    overflow: auto;
    background: var(--color-surface-primary);
    border: 1px solid var(--color-border-secondary);
    border-radius: 8px;
    box-shadow: var(--shadow-dropdown);
  }

  .find__heading {
    padding: 4px 10px 6px;
    font-size: 14.5px;
    color: var(--color-text-secondary);
  }

  .find__row {
    display: flex;
    align-items: baseline;
    gap: 12px;
    padding: 9px 10px;
    border-radius: 6px;
    color: var(--color-text-primary);
    cursor: pointer;
  }

  .find__row--on {
    background: var(--color-surface-active);
  }

  .find__name {
    flex: 1;
    min-width: 0;
    font-weight: 700;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .find__about {
    max-width: 45%;
    font-size: 14.5px;
    color: var(--color-text-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>

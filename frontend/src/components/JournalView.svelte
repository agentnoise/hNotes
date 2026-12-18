<script lang="ts">
  /**
   * JournalView — §75 the daily notes as one page, newest first: a heading
   * per day (click to open the note) with that day's text under it, month
   * headings, and a jump-to-month. Days come from `GET /daily-notes`, which
   * reads a date out of every naming style, so it works before a tidy too.
   * Text loads a batch at a time as the page scrolls.
   */
  import { listDailyNotes, type DailyNoteEntry, type DailyNotesList } from '@api/dailyNotes';
  import { getNote } from '@api/notes';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { getDailyNoteConfig } from '@stores/dailyNote.svelte';
  import { requestOpenSettings } from '@stores/settings.svelte';
  import { openTab } from '@stores/tabs.svelte';
  import { resolveWikilinkClick } from '@stores/wikilinkCreate.svelte';
  import { renderMarkdown } from '@utils/markdown';
  import { journalMonths, dayHeading, monthHeading } from '@utils/journal';

  const BATCH = 10;

  const root = getActiveWorkspace()?.root_path;
  const folder = getDailyNoteConfig().folder.replace(/^\/+|\/+$/g, '');

  let list = $state<DailyNotesList | null>(null);
  let failed = $state<string | null>(null);
  let shown = $state(BATCH);
  /** Rendered text by note path; undefined = not loaded yet. */
  let bodies = $state<Record<string, string>>({});
  let sentinel: HTMLElement | null = $state(null);

  $effect(() => {
    listDailyNotes(folder, root)
      .then((l) => (list = l))
      .catch((e) => (failed = e instanceof Error ? e.message : 'Could not list daily notes'));
  });

  const visible = $derived(list ? list.notes.slice(0, shown) : []);
  const months = $derived(list ? journalMonths(list.notes) : []);

  // Load the text of each visible day not loaded yet.
  $effect(() => {
    for (const day of visible) {
      if (bodies[day.path] !== undefined) continue;
      bodies[day.path] = '';
      getNote(day.path, root)
        .then((n) => (bodies[day.path] = renderMarkdown(n.content, root)))
        .catch(() => (bodies[day.path] = '<p><em>Could not load this note.</em></p>'));
    }
  });

  // Show the next batch when the end of the page scrolls into view.
  $effect(() => {
    if (!sentinel) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting) && list && shown < list.notes.length) shown += BATCH;
    });
    io.observe(sentinel);
    return () => io.disconnect();
  });

  /** Show everything down to `month` (`YYYY-MM`), then scroll to it. */
  function jumpTo(month: string): void {
    if (!list || !month) return;
    const last = list.notes.findLastIndex((n) => n.date.startsWith(month));
    if (last >= shown) shown = last + 1;
    requestAnimationFrame(() => document.getElementById(`journal-${month}`)?.scrollIntoView({ block: 'start' }));
  }

  /** Is this day the first of its month in the list (so it gets a heading)? */
  function startsMonth(i: number): boolean {
    return i === 0 || visible[i - 1].date.slice(0, 7) !== visible[i].date.slice(0, 7);
  }

  function onBodyClick(e: MouseEvent): void {
    const link = (e.target as HTMLElement).closest('[data-wikilink]');
    if (link) {
      e.preventDefault();
      resolveWikilinkClick(link.getAttribute('data-wikilink') ?? '');
    }
  }

  function open(day: DailyNoteEntry): void {
    openTab(day.path, { preview: true });
  }
</script>

<div class="journal">
  <header class="journal__head">
    <h1 class="journal__title">Journal</h1>
    {#if list}
      <p class="journal__meta">
        {list.notes.length} {list.notes.length === 1 ? 'day' : 'days'} in {folder || 'the workspace'}
        {#if list.unreadable.length}
          · {list.unreadable.length} with a name that isn't a date
        {/if}
        · <button class="journal__link" type="button" onclick={() => requestOpenSettings('daily-notes')}>Daily note settings and tidy</button>
      </p>
      {#if months.length > 1}
        <label class="journal__jump">
          <span>Jump to</span>
          <select onchange={(e) => jumpTo(e.currentTarget.value)}>
            <option value="">Month…</option>
            {#each months as m (m)}
              <option value={m}>{monthHeading(m)}</option>
            {/each}
          </select>
        </label>
      {/if}
    {/if}
  </header>

  {#if failed}
    <p class="journal__hint">{failed}</p>
  {:else if list && list.notes.length === 0}
    <p class="journal__hint">
      No daily notes in {folder || 'the workspace'} yet.
      <button class="journal__link" type="button" onclick={() => requestOpenSettings('daily-notes')}>Choose the daily-note folder</button>.
    </p>
  {:else if list}
    {#each visible as day, i (day.path)}
      {#if startsMonth(i)}
        <h2 class="journal__month" id={`journal-${day.date.slice(0, 7)}`}>{monthHeading(day.date.slice(0, 7))}</h2>
      {/if}
      <article class="journal__day">
        <button class="journal__day-head" type="button" onclick={() => open(day)} title={day.path}>
          {dayHeading(day.date)}
        </button>
        {#if day.flag}<p class="journal__flag">{day.flag}</p>{/if}
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
        <div class="journal__body prose" onclick={onBodyClick}>
          {#if bodies[day.path]}{@html bodies[day.path]}{:else}<p class="journal__empty">…</p>{/if}
        </div>
      </article>
    {/each}
    {#if shown < list.notes.length}
      <div bind:this={sentinel} class="journal__more">
        <button class="journal__link" type="button" onclick={() => (shown += BATCH)}>Show more</button>
      </div>
    {/if}
  {/if}
</div>

<style>
  .journal {
    max-width: 720px;
    margin: 0 auto;
    padding: 48px 24px 96px;
    overflow-y: auto;
    height: 100%;
    box-sizing: border-box;
  }

  .journal__title {
    margin: 0;
    font-family: var(--font-disp);
    font-size: 40px;
    color: var(--color-text-primary);
  }

  .journal__meta,
  .journal__hint {
    margin: 8px 0 0;
    font-size: 13px;
    color: var(--color-text-secondary);
  }

  .journal__jump {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    margin-top: 12px;
    font-size: 13px;
    color: var(--color-text-secondary);
  }

  .journal__jump select {
    padding: 4px 8px;
    border: 1px solid var(--color-border-primary);
    border-radius: 6px;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    font: inherit;
  }

  .journal__link {
    padding: 0;
    border: none;
    background: none;
    color: var(--color-interactive);
    font: inherit;
    cursor: pointer;
  }

  .journal__link:hover {
    text-decoration: underline;
  }

  .journal__month {
    margin: 40px 0 0;
    padding-bottom: 6px;
    border-bottom: 1px solid var(--color-border-strong);
    font-family: var(--font-ui);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--color-text-tertiary);
  }

  .journal__day {
    margin-top: 24px;
  }

  .journal__day-head {
    padding: 0;
    border: none;
    background: none;
    font-family: var(--font-disp);
    font-size: 20px;
    font-weight: 600;
    color: var(--color-text-primary);
    cursor: pointer;
    text-align: left;
  }

  .journal__day-head:hover {
    color: var(--color-interactive);
  }

  .journal__flag {
    margin: 2px 0 0;
    font-size: 12px;
    color: var(--color-text-tertiary);
  }

  .journal__body {
    margin-top: 6px;
  }

  .journal__empty {
    color: var(--color-text-tertiary);
  }

  .journal__more {
    margin-top: 32px;
    text-align: center;
  }
</style>

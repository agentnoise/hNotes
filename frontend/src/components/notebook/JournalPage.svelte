<script lang="ts">
  /**
   * JournalPage — the left page for the daily notes: a month at a time, as a
   * calendar and as a list of its days. Days with a note can be opened; today
   * can be started. What else is in the journal folder is listed after them.
   */
  import { tick, untrack } from 'svelte';
  import { getTree } from '@stores/fileTree.svelte';
  import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { getJournalDays, getJournalFolder, getJournalHome, journalDaysFailed, takeMonth } from '@stores/journalDays.svelte';
  import { openOrCreateDailyNote } from '@stores/dailyNote.svelte';
  import { TAB_JOURNAL } from '@stores/tabs.svelte';
  import type { FileNode } from '@app-types/index';
  import FolderPictureBand from '@components/notebook/FolderPictureBand.svelte';
  import FolderTitle from '@components/notebook/FolderTitle.svelte';
  import FolderTools from '@components/notebook/FolderTools.svelte';
  import FolderEntries from '@components/notebook/FolderEntries.svelte';
  import { folderColor, folderContents, pageName } from '@utils/notebookPages';
  import { besideDays } from '@utils/contents';
  import { onCalendarKeydown, onFolderKeydown, type FolderKeys } from '@utils/listKeys';
  import { dateKey, dayHeading, dayInMonth, firstWeekday, monthHeading, monthWeeks, stepMonth, weekdayNames } from '@utils/journal';
  import ChevronLeft from 'lucide-svelte/icons/chevron-left';
  import ChevronRight from 'lucide-svelte/icons/chevron-right';

  interface Props {
    active: string | null;
    onOpenFolder: (folder: FileNode) => void;
    onOpenPage: (path: string) => void;
    onGo: () => void;
    keys: FolderKeys;
  }
  let { active, onOpenFolder, onOpenPage, onGo, keys }: Props = $props();

  const today = dateKey(new Date());
  const firstDay = firstWeekday();
  const shortNames = weekdayNames(firstDay, 'short');
  const longNames = weekdayNames(firstDay, 'long');

  const folder = $derived(getJournalHome());
  const name = $derived(folder ? pageName(`${folder}.md`) : 'Journal');
  const color = $derived(folderColor(getTree(), folder));
  const days = $derived(getJournalDays() ?? []);
  const byDate = $derived(new Map([...days].reverse().map((d) => [d.date, d])));
  const activeDate = $derived(days.find((d) => d.path === active)?.date ?? null);

  const asked = takeMonth();
  let month = $state(asked ?? today.slice(0, 7));
  // Show the month of the day that is open, unless Contents asked for another
  // while that day was open already.
  let passOver = asked ? untrack(() => active) : null;
  $effect(() => {
    const date = activeDate;
    const path = active;
    if (path === passOver) return;
    passOver = null;
    if (date) untrack(() => (month = date.slice(0, 7)));
  });

  const oldest = $derived(days.at(-1)?.date.slice(0, 7) ?? month);
  const newest = $derived([days[0]?.date.slice(0, 7) ?? '', today.slice(0, 7)].sort()[1]);
  const inMonth = $derived(days.filter((d) => d.date.startsWith(month)));
  /** The rest of the folder: not the days, nor the folders they are kept in. */
  const others = $derived(folder ? besideDays(folderContents(getTree(), folder), getJournalFolder(), days) : []);

  async function openToday(): Promise<void> {
    if (await openOrCreateDailyNote()) onGo();
  }

  async function turnMonth(by: -1 | 1): Promise<boolean> {
    if (by === -1 ? month <= oldest : month >= newest) return false;
    month = stepMonth(month, by);
    await tick();
    return true;
  }

  function onKeydown(e: KeyboardEvent): void {
    const on = document.activeElement as HTMLElement;
    if (on.matches('button.day') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.key === 'Enter' || (e.key === ' ' && on.dataset.file)) {
        e.preventDefault();
        if (e.key === ' ') keys.onLook(on);
        else if (on.dataset.file) keys.onEnter(on);
        else void openToday();
      }
      return;
    }
    // Up from the first day in the list: the calendar.
    if (e.key === 'ArrowUp' && on === scroller?.querySelector('.days__item, .entry')) {
      e.preventDefault();
      [...(scroller?.querySelectorAll<HTMLElement>('button.day') ?? [])].at(-1)?.focus();
    } else onFolderKeydown(e, keys);
  }
  let scroller: HTMLElement | null = $state(null);
</script>

<div class="journal-page" style:--folder-color="var(--nb-tab-{color})">
  <FolderPictureBand {folder} {color} />
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="journal-page__scroll" bind:this={scroller} onkeydown={onKeydown}>
    <FolderTitle {folder} {name} />

    <div class="month">
      <button type="button" class="month__turn" disabled={month <= oldest} onclick={() => (month = stepMonth(month, -1))} aria-label="Month before">
        <ChevronLeft size={18} strokeWidth={2} />
      </button>
      <h3 class="month__name" aria-live="polite">{monthHeading(month)}</h3>
      <button type="button" class="month__turn" disabled={month >= newest} onclick={() => (month = stepMonth(month, 1))} aria-label="Month after">
        <ChevronRight size={18} strokeWidth={2} />
      </button>
    </div>

    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <table class="calendar" onkeydown={(e) => void onCalendarKeydown(e, turnMonth)}>
      <thead>
        <tr>
          {#each shortNames as name, i (name)}<th scope="col"><abbr title={longNames[i]}>{name}</abbr></th>{/each}
        </tr>
      </thead>
      <tbody>
        {#each monthWeeks(month, firstDay) as week, w (w)}
          <tr>
            {#each week as date, i (i)}
              {@const day = date ? byDate.get(date) : undefined}
              <td>
                {#if date && (day || date === today)}
                  <button
                    type="button"
                    class="day"
                    data-file={day?.path}
                    data-kind="page"
                    class:day--written={day}
                    class:day--today={date === today}
                    class:day--on={date === activeDate}
                    aria-current={date === activeDate ? 'page' : undefined}
                    aria-label={day ? dayHeading(date) : `Start today, ${dayHeading(date)}`}
                    onclick={() => (day ? onOpenPage(day.path) : void openToday())}>{Number(date.slice(8))}</button
                  >
                {:else if date}
                  <span class="day">{Number(date.slice(8))}</span>
                {/if}
              </td>
            {/each}
          </tr>
        {/each}
      </tbody>
    </table>

    {#if inMonth.length}
      <ul class="days">
        {#each inMonth as day (day.path)}
          <li>
            <button
              type="button"
              class="days__item"
              data-file={day.path}
              data-kind="page"
              class:days__item--on={day.path === active}
              title={day.path}
              onclick={() => onOpenPage(day.path)}
            >
              <span class="days__name">{dayInMonth(day.date)}</span>
              {#if day.flag}<span class="days__flag">{day.flag}</span>{/if}
            </button>
          </li>
        {/each}
      </ul>
    {:else if journalDaysFailed()}
      <p class="journal-page__note">The days couldn't be loaded.</p>
    {:else if getJournalDays()}
      <p class="journal-page__note">Nothing written in {monthHeading(month)}.</p>
    {/if}

    <div class="journal-page__more">
      {#if !byDate.has(today)}
        <button type="button" onclick={openToday} disabled={!getActiveWorkspace()}>Start today</button>
      {/if}
      {#if active !== TAB_JOURNAL}
        <button type="button" onclick={() => onOpenPage(TAB_JOURNAL)}>Read all days</button>
      {/if}
    </div>

    {#if others.length}
      <h3 class="journal-page__others">Also in here</h3>
      <FolderEntries nodes={others} {active} {onOpenFolder} {onOpenPage} {onGo} />
    {/if}
    <FolderTools {folder} {name} />
  </div>
</div>

<style>
  .journal-page {
    height: 100%;
    display: flex;
    flex-direction: column;
  }

  .journal-page__scroll {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 16px 28px 0;
  }

  .month {
    display: flex;
    align-items: center;
    gap: 4px;
    margin: 14px -8px 4px;
  }

  .month__name {
    flex: 1;
    margin: 0;
    text-align: center;
    font-size: 18px;
    font-weight: 700;
    color: var(--color-text-primary);
  }

  .month__turn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 40px;
    height: 40px;
    padding: 0;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-secondary);
    cursor: pointer;
  }

  .month__turn:hover:enabled {
    background: var(--color-surface-hover);
  }

  .month__turn:disabled {
    opacity: 0.3;
    cursor: default;
  }

  .calendar {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
  }

  .calendar th {
    padding: 4px 0;
    font-size: 14px;
    font-weight: 500;
    color: var(--color-text-secondary);
  }

  .calendar abbr {
    text-decoration: none;
  }

  .calendar td {
    padding: 2px;
    text-align: center;
  }

  .day {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    max-width: 46px;
    height: 36px;
    padding: 0;
    border: 2px solid transparent;
    border-radius: 6px;
    background: none;
    color: var(--color-text-secondary);
    font-size: 16px;
    font-variant-numeric: tabular-nums;
  }

  button.day {
    cursor: pointer;
  }

  .day--written {
    background: var(--folder-color);
    color: var(--nb-on-tab);
    font-weight: 700;
  }

  .day--today {
    border-color: var(--color-text-primary);
    font-weight: 700;
  }

  .day--today:not(.day--written) {
    color: var(--color-text-primary);
  }

  .day--on {
    box-shadow:
      0 0 0 2px var(--color-surface-primary),
      0 0 0 4px var(--folder-color);
  }

  .days {
    list-style: none;
    margin: 14px -10px 0;
    padding: 0;
  }

  .days__item {
    display: block;
    width: 100%;
    padding: 7px 10px;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    text-align: left;
    cursor: pointer;
  }

  .days__item:hover {
    background: var(--color-surface-hover);
  }

  .days__item--on {
    background: var(--color-surface-active);
    box-shadow: inset 3px 0 0 var(--folder-color);
  }

  .days__name {
    font-size: 17px;
    font-weight: 700;
  }

  .days__flag {
    display: block;
    font-size: 14.5px;
    color: var(--color-text-secondary);
  }

  .journal-page__note {
    margin: 14px 0 0;
    color: var(--color-text-secondary);
  }

  .journal-page__more {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 16px;
  }

  .journal-page__more button {
    padding: 7px 13px;
    border: 1px solid var(--color-border-secondary);
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    font-size: 15px;
    font-weight: 700;
    cursor: pointer;
  }

  .journal-page__more button:hover {
    background: var(--color-surface-hover);
  }

  .journal-page__others {
    margin: 24px 0 4px;
    font-size: 16px;
    font-weight: 700;
    color: var(--color-text-secondary);
  }
</style>

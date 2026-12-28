<script lang="ts">
  /**
   * ContentsPage — Contents on the left page, beside the page that is open: a
   * line for each top-level folder, which unfolds in place, and at the back
   * what has no tab of its own. Lines are dragged into another order, and their
   * menu has the rest. "All files" is every file in a tree, to move them.
   */
  import { tick } from 'svelte';
  import type { FileNode } from '@app-types/index';
  import DropToUpload from '@components/notebook/DropToUpload.svelte';
  import FileTree from '@components/FileTree.svelte';
  import FolderGlyph from '@components/notebook/FolderGlyph.svelte';
  import FileMenu from '@components/notebook/FileMenu.svelte';
  import { openFileMenu } from '@utils/fileMenu';
  import { folderDrag } from '@utils/folderDrag';
  import { getFolderOrder, resetFolderOrder } from '@stores/folderSettings.svelte';
  import FolderEntries from '@components/notebook/FolderEntries.svelte';
  import PageMenu, { type PageMenuItem } from '@components/notebook/PageMenu.svelte';
  import { getIsConfigured } from '@stores/aiConfig.svelte';
  import { openCreateItemModal } from '@stores/createItemModal.svelte';
  import { expandPath, getTree, isLoading } from '@stores/fileTree.svelte';
  import { openGraph } from '@stores/globalGraph.svelte';
  import { getJournalDays, getJournalFolder, getJournalHome, journalDaysFailed, turnToMonth } from '@stores/journalDays.svelte';
  import { getContents, getOpenChapter, isOnePage, isWholeChapter, openContents, showWholeChapter, toggleChapter } from '@stores/notebook.svelte';
  import { hasSideTabs } from '@stores/layout.svelte';
  import { requestOpenSettings } from '@stores/settings.svelte';
  import { TAB_TRASH } from '@stores/tabs.svelte';
  import { getActiveWorkspace, getActiveWorkspaceId, getWorkspaces, setActiveWorkspace } from '@stores/workspaceStore.svelte';
  import { besideDays, chaptersOf, countPages, firstLines, journalLines, type Chapter, type JournalLine } from '@utils/contents';
  import { monthHeading } from '@utils/journal';
  import { createNameJump, foldLine, folds, isLetter } from '@utils/listKeys';
  import { folderInk, folderOfTab } from '@utils/notebookPages';
  import ArrowRight from 'lucide-svelte/icons/arrow-right';
  import FileText from 'lucide-svelte/icons/file-text';
  import ChevronLeft from 'lucide-svelte/icons/chevron-left';
  import Plus from 'lucide-svelte/icons/plus';

  interface Props {
    /** The page that was open, marked in the lists. */
    active: string | null;
    onOpen: (node: FileNode) => void;
    onOpenPage: (tab: string) => void;
    onConversations: () => void;
    /** With Enter: to the folder's page, and its list. */
    onEnterFolder: (path: string) => void;
  }
  let { active, onOpen, onOpenPage, onConversations, onEnterFolder }: Props = $props();

  const view = $derived(getContents() ?? 'list');
  const onePage = $derived(isOnePage());
  const ready = $derived(getWorkspaces().length > 0);
  const here = $derived(folderOfTab(active));

  interface Part extends Chapter {
    months: JournalLine[];
    first: FileNode[];
  }
  const parts = $derived(
    chaptersOf(getTree()).map((chapter): Part => {
      const days = getJournalDays();
      if (!chapter.path || chapter.path !== getJournalHome() || journalDaysFailed()) {
        return { ...chapter, months: [], first: firstLines(chapter.nodes) };
      }
      const nodes = days ? besideDays(chapter.nodes, getJournalFolder(), days) : [];
      return { ...chapter, nodes, months: journalLines(days ?? []), first: firstLines(nodes) };
    }),
  );
  const pages = $derived(countPages(getTree()));

  const pageCount = (n: number): string => (n === 1 ? '1 page' : `${n} pages`);
  const workspaces = $derived<PageMenuItem[]>([
    ...getWorkspaces().map((w) => ({ label: w.name, on: w.id === getActiveWorkspaceId(), run: () => setActiveWorkspace(w.id) })),
    { label: 'New workspace', run: () => requestOpenSettings('workspaces', true), apart: true },
    { label: 'Manage workspaces', run: () => requestOpenSettings('workspaces', false) },
  ]);

  function openMonth(folder: FileNode, month: string): void {
    turnToMonth(month);
    onOpen(folder);
  }

  const jump = createNameJump();

  /** Up and down go from line to line. Right unfolds a folder or a note's
   *  headings and then goes into it, left folds it or goes to the one around. Enter goes to a
   *  folder's page, and a letter to the next main folder with it. */
  function onKeydown(e: KeyboardEvent): void {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const list = e.currentTarget as HTMLElement;
    const on = document.activeElement as HTMLElement;
    const lines = [...list.querySelectorAll<HTMLElement>('.chapter__line, .chapter__inside :is(.line, .entry, .outline__item, .chapter__more), .contents__add:enabled, .contents__links button:enabled')];
    const at = lines.indexOf(on);
    if (e.key === 'ArrowDown') lines[Math.min(at + 1, lines.length - 1)]?.focus();
    else if (e.key === 'ArrowUp' && at > 0) lines[at - 1].focus();
    else if (e.key === 'Home') lines[0]?.focus();
    else if (e.key === 'End') lines.at(-1)?.focus();
    else if (e.key === 'Enter' && on.matches('.chapter__line, .entry--folder')) {
      const folder = on.closest<HTMLElement>('[data-file]')?.dataset.file;
      if (!folder) return;
      onEnterFolder(folder);
    } else if (isLetter(e)) {
      const folders = lines.filter((line) => line.matches('.chapter__line'));
      const from = on.closest('.chapters > li')?.querySelector<HTMLElement>('.chapter__line');
      const names = folders.map((line) => line.querySelector('.chapter__name')?.textContent ?? '');
      folders[jump(e.key, names, from ? folders.indexOf(from) : -1)]?.focus();
    } else if (e.key === 'ArrowRight' && on.ariaExpanded === 'false' && on.closest('.chapters')) foldLine(on);
    else if (e.key === 'ArrowRight' && on.ariaExpanded === 'true' && on.closest('.chapters')) lines[at + 1]?.focus();
    else if (e.key === 'ArrowLeft' && on.closest('.chapters')) {
      if (folds(on)) foldLine(on);
      else {
        const around = on.closest('.inside')?.closest('li')?.querySelector<HTMLElement>('.entry');
        (around ?? on.closest('.chapters > li')?.querySelector<HTMLElement>('.chapter__line'))?.focus();
      }
    } else return;
    e.preventDefault();
  }

  function showWhere(tree: HTMLElement): void {
    const steps = here.split('/');
    if (here) steps.forEach((_, i) => expandPath(steps.slice(0, i + 1).join('/')));
    void tick().then(() => tree.querySelector('.tree-content .selected')?.scrollIntoView({ block: 'nearest' }));
  }
</script>

{#if view === 'files'}
  <section class="insert contents contents--files" aria-label="All files">
    <button type="button" class="insert__back" onclick={() => openContents()}>
      <ChevronLeft size={18} strokeWidth={2.4} aria-hidden="true" /> Contents
    </button>
    <h1 class="insert__title" tabindex="-1">All files</h1>
    <p class="insert__lead">{onePage ? 'Every file, in a tree.' : 'Drag to move, right-click for more.'}</p>
    <div class="all-files" use:showWhere><FileTree showSearch={false} {onOpen} /></div>
  </section>
{:else}
  <DropToUpload folder="" name="the top level">
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <section class="insert contents" aria-label="Contents" onkeydown={onKeydown}>
      <h1 class="insert__title contents__title" tabindex="-1">Contents</h1>
      <p class="insert__lead contents__lead">
        {getActiveWorkspace()?.name ?? 'No workspace yet'}, {pageCount(pages)}.
        <PageMenu label="Change workspace" buttonClass="nb-link" items={workspaces}>Change workspace</PageMenu>
      </p>

      <ul class="chapters">
        {#each parts as part (part.path)}
          {@const open = getOpenChapter() === part.path}
          <li style:--folder-color={part.folder ? folderInk(getTree(), part.path) : 'var(--color-text-heading)'}>
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div class="chapter__row" data-file={part.folder?.path} data-kind="folder" use:folderDrag={part.folder?.path ?? null} oncontextmenu={openFileMenu}>
              <button type="button" class="chapter__line" data-here={here !== '' && part.path === here.split('/')[0] ? '' : undefined} aria-expanded={open} onclick={() => toggleChapter(part.path)}>
                {#if part.folder}<FolderGlyph folder={part.path} size={20} />{:else}<FileText size={20} strokeWidth={2} aria-hidden="true" />{/if}
                <span class="chapter__name">{part.name}</span>
                <i class="chapter__dots" aria-hidden="true"></i>
                <span class="chapter__pages" title={pageCount(part.pages)}>{part.pages}</span>
              </button>
              {#if open && part.folder}
                {@const folder = part.folder}
                <button type="button" class="chapter__open" aria-label="Turn to {part.name}" title="Turn to {part.name}" onclick={() => onOpen(folder)}>
                  <ArrowRight size={18} strokeWidth={2} aria-hidden="true" />
                </button>
              {/if}
              {#if part.folder}<FileMenu path={part.path} folder name={part.name} />{:else}<span class="chapter__no-menu"></span>{/if}
            </div>
            {#if open}
              <div class="chapter__inside">
                {#if part.folder && part.months.length}
                  {@const folder = part.folder}
                  <ul class="months">
                    {#each part.months as line (line.month)}
                      <li>
                        <button type="button" class="line" onclick={() => openMonth(folder, line.month)}>
                          <span>{line.name === 'month' ? monthHeading(line.month) : 'Earlier'}</span>
                          <i class="line__dots" aria-hidden="true"></i>
                          <span class="line__about">{line.days === 1 ? '1 day' : `${line.days} days`}</span>
                        </button>
                      </li>
                    {/each}
                  </ul>
                {/if}
                <FolderEntries dotted nodes={isWholeChapter() ? part.nodes : part.first} {active} onOpenFolder={onOpen} {onOpenPage} />
                {#if !isWholeChapter() && part.nodes.length > part.first.length}
                  <button type="button" class="nb-link chapter__more" onclick={showWholeChapter}>{part.nodes.length - part.first.length} more</button>
                {:else if !part.nodes.length && !part.months.length}
                  <p class="insert__lead">Nothing in here yet.</p>
                {/if}
              </div>
            {/if}
          </li>
        {/each}
      </ul>

      {#if !parts.length && !isLoading()}
        <p class="insert__lead">Nothing in here yet.</p>
      {/if}

      <!-- Otherwise these are on the edge of the book, or under it. -->
      {#if onePage || !hasSideTabs()}
        <button type="button" class="contents__add" disabled={!ready} onclick={() => openCreateItemModal('folder', null)}>
          <Plus size={18} strokeWidth={2.2} aria-hidden="true" /> New folder
        </button>
      {/if}
      <h2 class="contents__back">At the back</h2>
      <div class="contents__links">
        {#if getIsConfigured()}<button type="button" class="nb-link" disabled={!ready} onclick={onConversations}>Conversations</button>{/if}
        <button type="button" class="nb-link" disabled={!ready} onclick={() => onOpenPage(TAB_TRASH)}>Trash</button>
        <button type="button" class="nb-link" disabled={!ready} onclick={() => openContents('files')}>All files</button>
        {#if Object.keys(getFolderOrder()).length}<button type="button" class="nb-link" onclick={resetFolderOrder}>Sort folders A to Z</button>{/if}
        {#if onePage}
          <button type="button" class="nb-link" disabled={!ready} onclick={openGraph}>Index</button>
          <button type="button" class="nb-link" onclick={() => requestOpenSettings()}>Settings</button>
        {/if}
      </div>
    </section>
  </DropToUpload>
{/if}

<style>
  .contents {
    padding-top: 30px;
  }

  .contents--files {
    display: flex;
    flex-direction: column;
    padding-bottom: 0;
  }

  .contents .contents__title {
    font-size: 42px;
    line-height: 1;
  }

  .contents__lead {
    margin: 6px 0 16px;
  }
  .contents__lead :global(.nb-link) {
    vertical-align: bottom;
    color: var(--color-text-primary);
  }

  .all-files {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    margin: 8px -12px 0;
  }

  .chapters {
    list-style: none;
    margin: 0 -10px 18px;
    padding: 0;
  }

  .chapter__row {
    position: relative;
    display: flex;
    align-items: center;
    gap: 2px;
  }

  .chapter__line {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 38px;
    padding: 3px 10px;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--folder-color);
    font: inherit;
    font-size: 21px;
    text-align: left;
    cursor: pointer;
  }
  .chapter__line:hover {
    background: var(--color-surface-hover);
  }
  .chapter__line[aria-expanded='true'] {
    background: var(--color-surface-active);
  }

  .chapter__name {
    min-width: 0;
    font-weight: 800;
    line-height: 1.2;
    overflow-wrap: anywhere;
  }
  .chapter__dots {
    flex: 1;
    align-self: flex-end;
    min-width: 16px;
    margin-bottom: 10px;
    border-bottom: 2px dotted var(--color-border-secondary);
  }
  .chapter__pages {
    flex: none;
    font-size: 15px;
    color: var(--color-text-secondary);
  }

  .chapter__open {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 38px;
    height: 38px;
    padding: 0;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-secondary);
    cursor: pointer;
  }
  .chapter__open:hover {
    background: var(--color-surface-hover);
  }

  /* As wide as the menu the other lines have. */
  .chapter__no-menu {
    flex: none;
    width: 26px;
  }

  .chapter__inside {
    margin: 4px 10px 12px 42px;
  }

  .contents :global(.nb-link.chapter__more) {
    min-height: 32px;
    font-size: 15.5px;
    color: var(--color-text-secondary);
  }

  .months {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  /* The same line as in FolderEntries. */
  .line {
    display: flex;
    align-items: baseline;
    gap: 8px;
    width: 100%;
    min-height: 34px;
    padding: 4px 0;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    font: inherit;
    font-size: 17px;
    font-weight: 500;
    text-align: left;
    cursor: pointer;
  }
  .line:hover {
    background: var(--color-surface-hover);
  }
  .line__dots {
    flex: 1;
    min-width: 16px;
    border-bottom: 2px dotted var(--color-border-secondary);
  }
  .line__about {
    font-size: 14.5px;
    font-weight: 400;
    color: var(--color-text-secondary);
  }

  .contents__add {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 46px;
    margin-bottom: 26px;
    padding: 0 14px;
    border: 1.5px dashed var(--nb-dash);
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    font: inherit;
    font-size: 17px;
    cursor: pointer;
  }
  .contents__add:hover:enabled {
    background: var(--color-surface-hover);
  }

  .contents__back {
    margin: 0 0 6px;
    font-family: var(--font-disp);
    font-size: 20px;
    font-weight: 800;
    color: var(--color-text-heading);
  }

  .contents__links {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 26px;
    font-size: 17.5px;
  }
  .contents__links :global(.nb-link) {
    min-height: 32px;
  }

  @media (pointer: coarse) {
    .line,
    .chapter__line,
    .contents__links :global(.nb-link),
    .contents :global(.nb-link.chapter__more) {
      min-height: 44px;
    }
    .line {
      align-items: center;
    }
    .chapter__no-menu {
      width: 40px;
    }
    .chapter__open {
      width: 44px;
      height: 44px;
    }
    .chapter__dots {
      margin-bottom: 14px;
    }
  }
</style>

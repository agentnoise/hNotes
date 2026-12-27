<script lang="ts">
  /**
   * NotebookShell — the frame of the Notebook layout: an open book with tabs
   * down its edge. The left page is the folder, the right page is whatever
   * AppRouter shows. Contents and conversations take the left page; the
   * Index and Settings take both. The
   * Index and Settings take both pages, over the open page. A
   * narrow window shows one page at a time, without tabs and with a bar at
   * the bottom. The counterpart of AppShell (Classic).
   */
  import { flushSync, onMount, tick, untrack, type Snippet } from 'svelte';
  import AppRouter from '@components/AppRouter.svelte';
  import BookLeaf from '@components/notebook/BookLeaf.svelte';
  import ContentsPage from '@components/notebook/ContentsPage.svelte';
  import DropToUpload from '@components/notebook/DropToUpload.svelte';
  import FolderGlyph from '@components/notebook/FolderGlyph.svelte';
  import FolderPage from '@components/notebook/FolderPage.svelte';
  import FigureSpread from '@components/notebook/FigureSpread.svelte';
  import FolderTrail from '@components/notebook/FolderTrail.svelte';
  import JournalPage from '@components/notebook/JournalPage.svelte';
  import MapPage from '@components/notebook/MapPage.svelte';
  import MarksPage from '@components/notebook/MarksPage.svelte';
  import NoteOutline from '@components/notebook/NoteOutline.svelte';
  import Ellipsis from 'lucide-svelte/icons/ellipsis';
  import { folderDrag } from '@utils/folderDrag';
  import FileActions from '@components/notebook/FileActions.svelte';
  import { hasSideTabs } from '@stores/layout.svelte';
  import RowPage from '@components/notebook/RowPage.svelte';
  import TalkPage from '@components/notebook/TalkPage.svelte';
  import SettingsPages from '@components/notebook/SettingsPages.svelte';
  import TagsPage from '@components/notebook/TagsPage.svelte';
  import FindBar from '@components/notebook/FindBar.svelte';
  import KeyboardHelp from '@components/notebook/KeyboardHelp.svelte';
  import CaptureSlip from '@components/notebook/CaptureSlip.svelte';
  import { openSlip } from '@stores/capture.svelte';
  import PageFoot from '@components/notebook/PageFoot.svelte';
  import PageMenu, { type PageMenuItem } from '@components/notebook/PageMenu.svelte';
  import PageSlips from '@components/notebook/PageSlips.svelte';
  import {
    getLeaf,
    closeLeaf,
    getContents,
    openContents,
    closeContents,
    usesBothPages,
    setBothPages,
    isOnePage,
    getPage,
    turnTo,
    getUnfolded,
    rememberPage,
    getHeldFolder,
    holdFolder,
    getBeside,
    openBeside,
    closeBeside,
    getBannerAction,
    setBookOpen,
    stayInList,
    getOpenChapter,
    toggleChapter,
    watchWindowSize,
  } from '@stores/notebook.svelte';
  import { getActiveTab, getLastOpened, isVirtualTab, openTab, tabKind, TAB_JOURNAL, TAB_TODAY } from '@stores/tabs.svelte';
  import { askTrash, closeFolderPopup, getFolderPopup, openFolderPopup } from '@stores/fileActions.svelte';
  import { getTree, refreshTree, ensureOverviewNote, pathExists } from '@stores/fileTree.svelte';
  import { visitSlip } from '@stores/slips.svelte';
  import { getFolderTabs } from '@stores/folderSettings.svelte';
  import { closeFigure, getFigure } from '@stores/figure.svelte';
  import { focusNote, getHeadings } from '@stores/noteOutline.svelte';
  import { getJournalDays, getJournalFolder, getJournalHome, loadJournalDays } from '@stores/journalDays.svelte';
  import { isPinned, togglePin } from '@stores/pins.svelte';
  import { openGitHistory } from '@stores/gitHistoryModal.svelte';
  import { openCreateItemModal } from '@stores/createItemModal.svelte';
  import { openLogToProject } from '@stores/logToProject.svelte';
  import { getCurrentBanner, getSaveStatus, type SaveStatus } from '@stores/noteEditor.svelte';
  import { isMastheadFrozen, toggleMastheadFrozen } from '@stores/editorPrefs.svelte';
  import { getActiveWorkspaceId, getWorkspaces } from '@stores/workspaceStore.svelte';
  import { loadConfig } from '@stores/aiConfig.svelte';
  import { closeGraph, isOpen as isIndexOpen, openGraph } from '@stores/globalGraph.svelte';
  import { closeSettings, getOpenSettingsRequest, requestOpenSettings } from '@stores/settings.svelte';
  import { isFocusMode, exitFocusMode } from '@stores/focusMode.svelte';
  import { toggleCommandPalette } from '@stores/commands.svelte';
  import { toggleSwitcher } from '@stores/quickSwitcher.svelte';
  import { getIsOpen as isSearchOpen, openSearch, closeSearch } from '@stores/search.svelte';
  import { installKeyboardShortcuts } from '@hooks/useKeyboardShortcuts';
  import { isOverviewNotePath } from '@utils/overviewNote';
  import { createNameJump, type FolderKeys } from '@utils/listKeys';
  import {
    findFolder,
    folderColor,
    folderInk,
    folderOfTab,
    holdsAny,
    isWithin,
    leftFolder,
    opensAcross,
    pageName,
    tabFolders,
    tabOf,
  } from '@utils/notebookPages';
  import type { FileNode } from '@app-types/index';
  import { openConversations } from '@stores/talk.svelte';
  import { colorLinks } from '@utils/linkColors';
  import { resolveWikilink } from '@utils/wikilinkResolver';
  import Trash2 from 'lucide-svelte/icons/trash-2';
  import Bookmark from 'lucide-svelte/icons/bookmark';
  import ChevronLeft from 'lucide-svelte/icons/chevron-left';
  import Hash from 'lucide-svelte/icons/hash';
  import List from 'lucide-svelte/icons/list';
  import Plus from 'lucide-svelte/icons/plus';
  import Settings from 'lucide-svelte/icons/settings';
  import Sun from 'lucide-svelte/icons/sun';
  import Search from 'lucide-svelte/icons/search';

  /** More tabs than this don't fit the edge; the rest are in Contents. */
  const MAX_FOLDER_TABS = 14;
  /** How far a finger has to travel sideways to turn the page. */
  const SWIPE_DISTANCE = 70;

  const active = $derived(getActiveTab());
  const kind = $derived(active ? tabKind(active) : null);
  /** The folder the open page is in. */
  const folder = $derived(active === TAB_JOURNAL ? getJournalHome() : folderOfTab(active));
  /** The folder on the left page: the same, or one it is unfolded under. */
  const shownFolder = $derived(leftFolder(folder, getHeldFolder(), getUnfolded()));
  const inJournal = $derived(
    active === TAB_JOURNAL ||
      (getJournalFolder() !== '' && (shownFolder === getJournalHome() || isWithin(shownFolder, getJournalFolder()))),
  );
  /** Whether the left page is the journal's: for its folder, and the folders
   *  that days are kept in. */
  const journalShown = $derived.by(() => {
    if (!inJournal) return false;
    const days = getJournalDays();
    if (days === null || shownFolder === getJournalHome() || shownFolder === getJournalFolder()) return true;
    const node = findFolder(getTree(), shownFolder);
    return node !== null && holdsAny(node, new Set(days.map((d) => d.path)));
  });
  /** Where files dropped on the left page go. */
  const addingTo = $derived(journalShown ? getJournalHome() : shownFolder);
  const leaf = $derived(getLeaf());
  const onePage = $derived(isOnePage());
  const across = $derived(opensAcross(active));
  const beside = $derived(across ? getBeside() : null);
  /** The Index, Settings or Contents, over the open page. */
  const insert = $derived(
    isIndexOpen() ? 'index' : getOpenSettingsRequest() ? 'settings' : getContents() ? 'contents' : null,
  );
  /** Whether it covers the open page. Contents is beside it. */
  const covered = $derived(insert === 'index' || insert === 'settings');
  /** Without them, what is on the edge moves under the book. A one-page window
   *  has no room for them. */
  const sideTabs = $derived(hasSideTabs() && !onePage);
  const ready = $derived(getWorkspaces().length > 0);
  const folders = $derived(tabFolders(getTree(), getFolderTabs()).slice(0, MAX_FOLDER_TABS));
  const tab = $derived(tabOf(folders, folder));
  const color = $derived(folderColor(getTree(), folder));
  const figure = $derived(getFigure());

  /** Links to other notes are underlined in the color of the note's folder. */
  let sheet: HTMLElement | null = $state(null);
  $effect(() => {
    const tree = getTree();
    if (!sheet) return;
    return colorLinks(sheet, (target) => {
      const note = resolveWikilink(target, tree);
      if (!note?.exists) return null;
      const from = folderOfTab(note.path);
      return from ? folderInk(tree, from) : 'var(--color-text-primary)';
    });
  });

  /** Whether the folder is on the left page: not while a page uses both, and
   *  on a one-page window only when turned to. */
  const folderShown = $derived(
    !insert && (onePage ? getPage() === 'left' : across ? beside?.show === 'folder' : !usesBothPages()),
  );
  /** A row or the marks of a PDF, on the left page. */
  const detail = $derived(insert || folderShown || beside?.show === 'folder' ? null : beside);
  const insertLeft = $derived(insert !== null && (!onePage || getPage() === 'left'));
  const leftShown = $derived(folderShown || insertLeft || detail !== null || leaf !== null);
  /** Whether the open page has the whole book. */
  const spread = $derived(across ? beside === null : usesBothPages());

  let findOpen = $state(false);

  /** Now, not in a moment: a phone shows its keyboard only for the tap. */
  function writeDown(): void {
    findOpen = false;
    openSlip();
    flushSync();
  }

  onMount(() => {
    setBookOpen(true);
    return () => setBookOpen(false);
  });

  onMount(() => {
    void refreshTree();
    void loadConfig();
    return watchWindowSize();
  });

  // The days of the journal, again whenever its files change.
  $effect(() => {
    if (!inJournal && insert !== 'contents') return;
    getTree();
    void getActiveWorkspaceId();
    void getJournalFolder();
    untrack(() => void loadJournalDays());
  });

  // A figure belongs to the page it was opened from.
  $effect(() => {
    void active;
    untrack(closeFigure);
  });

  // A phone's keyboard covers the page. Shrink the book to what is left, so
  // the foot of the page sits on the keyboard.
  let keyboard = $state(0);
  onMount(() => {
    const view = window.visualViewport;
    if (!view) return;
    const measure = (): void => {
      const covered = view.scale > 1.05 ? 0 : window.innerHeight - view.height;
      keyboard = isOnePage() && covered > 120 ? covered : 0;
      if (keyboard) window.scrollTo(0, 0);
    };
    view.addEventListener('resize', measure);
    return () => view.removeEventListener('resize', measure);
  });

  onMount(() =>
    installKeyboardShortcuts({
      isSearchOpen,
      openSearch,
      closeSearch,
      toggleSidebar: contentsByKey,
      toggleList,
      toggleCommandPalette,
      toggleQuickSwitcher: toggleSwitcher,
    }),
  );

  // Focus mode is Classic's; here the same command gives the note both pages.
  $effect(() => {
    if (!isFocusMode()) return;
    untrack(() => {
      exitFocusMode();
      useSpread(!spread);
    });
  });

  /** Give the open page both pages, or show what is on the left again. */
  function useSpread(both: boolean): void {
    if (insert) closeInsert();
    if (!across) setBothPages(both);
    else if (both) closeBeside();
    else openBeside({ show: 'folder' });
  }

  // What is beside a view belongs to it. The folder stays for the next view
  // in the same folder.
  let besideFolder = '';
  $effect(() => {
    void active;
    untrack(() => {
      const own = shownFolder;
      if (getBeside()?.show !== 'folder' || own !== besideFolder) closeBeside();
      besideFolder = own;
    });
  });

  const SAVE_STATUS: Partial<Record<SaveStatus, string>> = { unsaved: 'Not saved yet', saving: 'Saving', saved: 'Saved' };

  function noteMenu(note: string): PageMenuItem[] {
    return [
      {
        label: getCurrentBanner() ? 'Change the picture at the top' : 'Picture at the top',
        disabled: !getBannerAction(),
        run: () => getBannerAction()?.(),
      },
      { label: 'Keep the title in view', on: isMastheadFrozen(), run: toggleMastheadFrozen },
      { label: 'Log to project', run: openLogToProject },
      { label: 'Earlier versions', run: () => openGitHistory(note) },
      { label: 'Move to trash', apart: true, disabled: !pathExists(note), run: () => askTrash(note, false) },
    ];
  }

  // Something was opened. A one-page window turns to it, except for a
  // folder's own page: a folder is chosen to see what's in it.
  $effect(() => {
    const tab = active;
    untrack(() => {
      if (tab) rememberPage(tab);
      // Today, the Trash and folders have places of their own to click.
      if (tab && !isVirtualTab(tab) && !isOverviewNotePath(tab)) {
        visitSlip(tab, (path) => getTree().length === 0 || pathExists(path));
      }
      if (!isOnePage() || !tab || isOverviewNotePath(tab)) return;
      closeLeaf();
      turnTo('right');
    });
  });

  // --- The Index, Settings and Contents ---

  /** The page a one-page window was at before. */
  let pageBefore: 'left' | 'right' = 'right';
  let returnTo: HTMLElement | null = null;
  let byKey = false;
  /** On to the open note in Contents, not only its folder. */
  let atNote = false;

  /** Each of them starts at its title. */
  function focusInsert(): void {
    const lines = byKey && insert === 'contents';
    // The open note or its folder, or the first line when it is in neither.
    const starts = lines ? ['.contents [data-here]', '.contents .chapter__line'] : [];
    if (lines && atNote) starts.unshift('.contents .entry--on');
    byKey = false;
    atNote = false;
    void tick().then(() => {
      for (const sel of [...starts, '.nb-insert .insert__title']) {
        const el = document.querySelector<HTMLElement>(sel);
        if (el) return el.focus({ preventScroll: !lines });
      }
    });
  }

  // Only one of them at a time.
  $effect(() => {
    if (isIndexOpen()) untrack(() => (closeSettings(), closeContents()));
  });
  $effect(() => {
    if (getOpenSettingsRequest()) untrack(() => (closeGraph(), closeContents()));
  });
  $effect(() => {
    if (getContents()) untrack(() => (closeGraph(), closeSettings()));
  });
  // Its views are pages of their own.
  $effect(() => {
    if (getContents()) untrack(() => shownInsert === 'contents' && focusInsert());
  });

  // They are pages, so the browser's Back leaves them, and comes back to them
  // from a page that was opened there.
  let shownInsert: typeof insert = null;
  $effect(() => {
    const now = insert;
    const atSection = getOpenSettingsRequest()?.atSection === true;
    untrack(() => {
      if (now && !shownInsert) {
        pageBefore = getPage();
        returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      }
      if (now) {
        if (history.state?.insert) history.replaceState({ insert: now }, '');
        else history.pushState({ insert: now }, '');
        closeLeaf();
        turnTo(atSection ? 'right' : 'left');
        focusInsert();
      }
      shownInsert = now;
    });
  });

  function hideInsert(): void {
    closeGraph();
    closeSettings();
    closeContents();
  }

  /** Back to the page under it. */
  function closeInsert(): void {
    if (!insert) return;
    hideInsert();
    turnTo(pageBefore);
    if (history.state?.insert) history.back();
    const target = returnTo;
    void tick().then(() => {
      if (target?.isConnected) target.focus({ preventScroll: true });
    });
  }

  function toggleIndex(): void {
    if (insert === 'index') closeInsert();
    else openGraph();
  }

  function toggleSettings(): void {
    if (insert === 'settings') closeInsert();
    else requestOpenSettings();
  }

  // A page was opened: it takes their place, also when it was open already.
  let opened = getLastOpened();
  $effect(() => {
    const last = getLastOpened();
    untrack(() => {
      if (last === opened) return;
      opened = last;
      if (onePage && last && isOverviewNotePath(last.path)) turnTo('left');
      if (!insert) return;
      hideInsert();
      if (last && !isOverviewNotePath(last.path)) turnTo('right');
    });
  });

  // The Index is about one workspace's notes.
  let indexOf = getActiveWorkspaceId();
  $effect(() => {
    const id = getActiveWorkspaceId();
    untrack(() => {
      if (id !== indexOf && insert === 'index') closeInsert();
      indexOf = id;
    });
  });

  onMount(() => {
    // Left over from before a reload.
    if (history.state?.insert && !insert) history.replaceState({}, '');
    function onPopstate(e: PopStateEvent): void {
      const wanted: unknown = e.state?.insert;
      // After App has opened the page of that address.
      void tick().then(() => {
        if (wanted === 'index' && insert !== 'index') openGraph();
        else if (wanted === 'settings' && insert !== 'settings') requestOpenSettings();
        else if (wanted === 'contents' && insert !== 'contents') openContents();
        else if (!wanted && insert) {
          hideInsert();
          turnTo(pageBefore);
        }
      });
    }
    window.addEventListener('popstate', onPopstate);
    return () => window.removeEventListener('popstate', onPopstate);
  });

  let rightPage: HTMLElement | null = $state(null);

  /** Past everything on the left, to the page that is open. */
  function skipToPage(): void {
    if (onePage) closeLeaf();
    turnTo('right');
    void tick().then(() => rightPage?.focus({ preventScroll: true }));
  }

  /** Today is a page like any other; what is folded out beside it stays. */
  function showToday(): void {
    openTab(TAB_TODAY);
    if (onePage) closeLeaf();
    turnTo('right');
  }

  function openFolder(node: FileNode): void {
    closeLeaf();
    hideInsert();
    holdFolder(null);
    turnTo('left');
    void ensureOverviewNote(node, { preview: true });
  }

  /** Before the open page (or a folder around it) goes to the trash: to the
   *  folder on the left page, or the one around what goes. */
  async function leavePage(gone: string, inList: boolean): Promise<void> {
    const stays = !isWithin(shownFolder, gone);
    const node = findFolder(getTree(), stays ? shownFolder : gone.split('/').slice(0, -1).join('/'));
    if (!node) return;
    turnTo('left');
    if (inList) stayInList(overviewOf(node));
    await ensureOverviewNote(node, { preview: true });
  }

  // --- The keyboard on the folder's page ---

  const overviewOf = (folder: FileNode): string => folder.overview_path ?? `${folder.path}/.${folder.name}.md`;
  const inFolderList = (): boolean => folderShown && !leaf && !!document.activeElement?.closest('.folder-page, .journal-page');

  /** To the page, where the cursor was. */
  async function focusPage(): Promise<void> {
    turnTo('right');
    await tick();
    if (!focusNote()) (rightPage?.querySelector<HTMLElement>('.nb-page .ProseMirror') ?? rightPage)?.focus({ preventScroll: true });
  }

  /** To the folder's list, on the line of `path` or else of the open page. */
  function focusList(path?: string): void {
    const list = document.querySelector('.nb-left :is(.folder-page, .journal-page)');
    const line = path ? list?.querySelector<HTMLElement>(`[data-file="${CSS.escape(path)}"] .entry`) : null;
    const find = (sel: string): HTMLElement | null | undefined => list?.querySelector<HTMLElement>(sel);
    (line ?? find('.entry[aria-current], button.day[aria-current]') ?? find('button.day--today') ?? find('.entry, .days__item') ?? find('.folder-tools__note'))?.focus();
  }

  async function toggleList(): Promise<void> {
    if (document.querySelector('.modal-overlay, [role="dialog"], .cp-overlay')) return;
    if (inFolderList()) return focusPage();
    // Not while a page has the whole book: showing the list would change it.
    if (!onePage && (across ? beside?.show !== 'folder' : usesBothPages())) {
      if (insert === 'contents') return closeInsert();
      const top = folder.split('/')[0];
      openContents();
      if (top && getOpenChapter() !== top) toggleChapter(top);
      byKey = atNote = true;
      return;
    }
    if (insert) {
      closeInsert();
      await tick(); // it gives the focus back first
    }
    closeLeaf();
    if (onePage) turnTo('left');
    await tick();
    focusList();
  }

  /** Turn to a folder's page with the keyboard, on to its list. */
  async function enterFolder(path: string, from?: string): Promise<void> {
    const node = findFolder(getTree(), path);
    if (!node) return;
    const listed = onePage || !usesBothPages();
    const overview = overviewOf(node);
    if (listed && overview !== active) stayInList(overview);
    closeLeaf();
    hideInsert();
    holdFolder(null);
    turnTo('left');
    await ensureOverviewNote(node, { preview: true });
    await tick();
    if (listed) focusList(from);
  }

  const lineFile = (line: HTMLElement): string => line.closest<HTMLElement>('[data-file]')?.dataset.file ?? '';

  const folderKeys: FolderKeys = {
    jump: createNameJump(),
    onEnter(line) {
      const path = lineFile(line);
      // A note's editor takes the focus by itself when it is new.
      const byItself = path !== '' && path !== active && tabKind(path) === 'note';
      line.click();
      if (!byItself) void focusPage();
    },
    onLook(line) {
      if (onePage) return folderKeys.onEnter(line);
      const path = lineFile(line);
      if (path && path !== active) stayInList(path);
      line.click();
    },
    onFolder: (path) => void enterFolder(path),
    onOut() {
      const here = journalShown ? getJournalHome() : shownFolder;
      if (here.includes('/')) void enterFolder(here.slice(0, here.lastIndexOf('/')), here);
      else contentsByKey();
    },
  };

  function openPage(tab: string): void {
    openTab(tab, { preview: true });
    // Chosen again while it was already open: the effect above won't run.
    if (onePage) {
      closeLeaf();
      turnTo('right');
    }
  }

  /** Something picked in Contents opens as it does from its folder's tab:
   *  the folder on the left page, the note on the right. */
  function openFromContents(node: FileNode): void {
    if (node.is_dir) {
      openFolder(node);
      return;
    }
    holdFolder(null);
    openPage(node.path);
  }

  function showOrLeaveContents(): void {
    if (insert === 'contents') closeInsert();
    else openContents();
  }

  /** From the keyboard: on to the folder you are in, for the arrow keys. */
  function contentsByKey(): void {
    byKey = insert !== 'contents';
    showOrLeaveContents();
  }

  /** The conversations, beside the page that was open. */
  function talkFromContents(): void {
    returnTo = null;
    closeInsert();
    openConversations();
  }

  /** A page picked on the left: what is on the left stays where it is. */
  function openFromLeft(path: string): void {
    holdFolder(shownFolder);
    openTab(path, { preview: true });
    turnTo('right');
  }

  onMount(() => {
    function onKeydown(e: KeyboardEvent): void {
      const listed = inFolderList();
      if (e.key !== 'Escape' || e.defaultPrevented || !(listed || (getLeaf() ?? insert ?? detail))) return;
      if (document.querySelector('.modal-overlay, .context-menu-overlay, .click-overlay, [role="dialog"]')) return;
      if (listed) void focusPage();
      else if (getLeaf()) closeLeaf();
      else if (insert) closeInsert();
      else closeBeside();
    }
    window.addEventListener('keydown', onKeydown);
    return () => window.removeEventListener('keydown', onKeydown);
  });

  // --- Turning the page with a finger (one-page windows) ---

  let touch: { x: number; y: number } | null = null;

  /** Whether the touch belongs to something that scrolls or draws sideways. */
  function ownsSideways(target: EventTarget | null): boolean {
    for (let el = target instanceof Element ? target : null; el; el = el.parentElement) {
      if (el.classList.contains('nb-book')) return false;
      if (el.matches('canvas, input, textarea, select, iframe')) return true;
      if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
    }
    return false;
  }

  function onTouchStart(e: TouchEvent): void {
    const single = onePage && e.touches.length === 1 && !(across && !leftShown && !insert);
    touch = single && !ownsSideways(e.target) ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
  }

  function onTouchEnd(e: TouchEvent): void {
    const from = touch;
    touch = null;
    if (!from || e.changedTouches.length !== 1) return;
    if (window.getSelection()?.isCollapsed === false) return;
    const dx = e.changedTouches[0].clientX - from.x;
    const dy = e.changedTouches[0].clientY - from.y;
    if (Math.abs(dx) < SWIPE_DISTANCE || Math.abs(dx) < Math.abs(dy) * 2) return;
    if (detail && leaf === null) {
      if (dx < 0) closeBeside();
    } else if (dx > 0 && leaf === null) turnTo('left');
    else if (dx < 0 && leaf !== null) closeLeaf();
    else if (dx < 0 && insert === 'contents') closeInsert();
    else if (dx < 0) turnTo('right');
  }
</script>

{#snippet sunIcon()}<Sun size={19} strokeWidth={2} aria-hidden="true" />{/snippet}
{#snippet listIcon()}<List size={19} strokeWidth={2} aria-hidden="true" />{/snippet}
{#snippet tagsIcon()}<Hash size={19} strokeWidth={2} aria-hidden="true" />{/snippet}
{#snippet settingsIcon()}<Settings size={19} strokeWidth={2} aria-hidden="true" />{/snippet}


{#snippet placeButton(label: string, on: boolean, onclick: () => void, icon: Snippet)}
  <button type="button" class="place" title={label === 'Contents' ? 'Contents (Ctrl+\\)' : undefined} aria-pressed={on} disabled={!ready && label !== 'Settings'} {onclick}>
    {@render icon()} {label}
  </button>
{/snippet}

{#snippet edgeTab(label: string, background: string, on: boolean, onclick: () => void, extra: string, icon: Snippet, title = label)}
  <button
    type="button"
    class="tab {extra}"
    class:tab--on={on}
    style:--tab-bg={background}
    aria-pressed={on}
    {title}
    disabled={!ready && extra !== 'tab--settings'}
    {onclick}
  >
    {@render icon()}
    <span class="tab__label">{label}</span>
  </button>
{/snippet}

<div class="nb" class:nb--one={onePage} class:nb--bare={!sideTabs} style:--keyboard="{keyboard}px">
  <button type="button" class="nb-skip" onclick={skipToPage}>Skip to the page</button>
  <div class="nb-slips"><PageSlips active={covered || figure || (onePage && leftShown) ? null : active} onOpen={openPage} /></div>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="nb-book" ontouchstart={onTouchStart} ontouchend={onTouchEnd} ontouchcancel={() => (touch = null)}>
    <!-- Always there, so a leaf can fold in and out of it. -->
    <div class="nb-left" class:nb-left--shown={leftShown}>
      {#if folderShown}
        <div class="nb-under" inert={leaf !== null}>
          <DropToUpload folder={addingTo} name={addingTo ? pageName(`${addingTo}.md`) : 'the top level'}>
            {#if journalShown}
              <JournalPage {active} onOpenFolder={openFolder} onOpenPage={openFromLeft} onGo={() => turnTo('right')} keys={folderKeys} />
            {:else}
              <FolderPage
                folder={shownFolder}
                {active}
                onOpenFolder={openFolder}
                onOpenPage={openFromLeft}
                onGo={() => turnTo('right')}
                keys={folderKeys}
              />
            {/if}
          </DropToUpload>
        </div>
      {/if}
      {#if insertLeft}
        <div class="nb-under nb-insert" inert={leaf !== null}>
          {#if insert === 'index'}
            <TagsPage onClose={closeInsert} />
          {:else if insert === 'contents'}
            <ContentsPage {active} onOpen={openFromContents} onOpenPage={(path) => (holdFolder(null), openPage(path))} onConversations={talkFromContents} onEnterFolder={(path) => void enterFolder(path)} />
          {:else}
            <SettingsPages side="left" onClose={closeInsert} />
          {/if}
        </div>
      {/if}
      {#if detail && active}
        <div class="nb-under" inert={leaf !== null}>
          {#if detail.show === 'row'}
            <RowPage id={detail.id} />
          {:else if detail.show === 'marks'}
            <MarksPage pdf={active} />
          {/if}
        </div>
      {/if}
      {#if leaf === 'chat'}
        <BookLeaf label="Conversation" bare>
          <TalkPage />
        </BookLeaf>
      {/if}
    </div>

    <div class="nb-right" bind:this={rightPage} tabindex="-1" class:nb-right--seam={leftShown && !onePage} inert={onePage && leftShown}>
      {#if covered}
        <div class="nb-under nb-insert">
          {#if insert === 'index'}
            <MapPage onClose={closeInsert} />
          {:else}
            <SettingsPages side="right" onClose={closeInsert} />
          {/if}
        </div>
      {/if}
      <!-- What is open stays as it is under the Index and Settings. -->
      <div class="nb-open" class:nb-open--covered={covered} inert={covered}>
        <div class="nb-head">
          {#if onePage}
            <button type="button" class="nb-back" onclick={() => turnTo('left')}>
              <ChevronLeft size={18} strokeWidth={2.4} aria-hidden="true" />
              <span class="nb-chip" style:background="var(--nb-tab-{color})"></span>
              <span class="nb-back__name">{folder ? pageName(`${folder}.md`) : 'Folders'}</span>
            </button>
          {:else}
            {#if folder}
              <FolderTrail {folder} onOpen={openFolder} />
            {:else}
              <button type="button" class="nb-link" onclick={() => openContents()}>Contents</button>
            {/if}
          {/if}
          {#if across && active && kind !== 'database'}
            <h1 class="nb-name">{pageName(active)}</h1>
          {/if}
          <div class="nb-actions">
            {#if kind === 'note' && active}
              {@const pinned = isPinned(active)}
              {#if !onePage}<span class="nb-status" aria-live="polite">{SAVE_STATUS[getSaveStatus()] ?? ''}</span>{/if}
              <button
                type="button"
                class="nb-icon"
                class:nb-icon--on={pinned}
                aria-pressed={pinned}
                aria-label="Pin to Today"
                title={pinned ? 'Unpin from Today' : 'Pin to Today'}
                onclick={() => togglePin(active)}
              >
                <Bookmark size={18} strokeWidth={2} fill={pinned ? 'currentColor' : 'none'} />
              </button>
              <PageMenu label="More" buttonClass="nb-link" items={noteMenu(active)}>More</PageMenu>
            {:else if active && pathExists(active)}
              <button type="button" class="nb-icon" aria-label="Move to trash" title="Move to trash" onclick={() => askTrash(active, false)}>
                <Trash2 size={18} strokeWidth={2} />
              </button>
            {/if}
            {#if !onePage}
              <button type="button" class="nb-link" aria-pressed={spread} onclick={() => useSpread(!spread)}>
                {across && spread ? 'Show the left page' : spread ? 'Use one page' : 'Use both pages'}
              </button>
            {/if}
          </div>
        </div>
        <div class="nb-sheet">
          {#if kind === 'note' && active && !onePage && usesBothPages() && getHeadings(active).length > 1}
            <aside class="nb-outline">
              <h2>On this page</h2>
              <NoteOutline note={active} />
            </aside>
          {/if}
          <main bind:this={sheet} class="app-content nb-page" style:--page-color={folder ? folderInk(getTree(), folder) : undefined}>
            <AppRouter />
          </main>
        </div>
        {#if active && (kind === 'note' || (kind === 'database' && !onePage))}<PageFoot path={active} note={kind === 'note'} />{/if}
      </div>
    </div>
    {#if figure}<FigureSpread {figure} />{/if}
  </div>

  <div class="nb-edges" aria-hidden="true"></div>
  {#if sideTabs}
  <nav class="nb-tabs" aria-label="Notebook tabs">
      <div class="tab-slot tab-slot--low" style:--under="2">{@render edgeTab('Today', 'var(--nb-today)', active === TAB_TODAY && !covered, showToday, 'tab--today', sunIcon)}</div>
      <div class="tab-slot tab-slot--low" style:--under="1">{@render edgeTab('Contents', 'var(--nb-tab-plain)', insert === 'contents', showOrLeaveContents, 'tab--plain', listIcon, 'Contents (Ctrl+\\)')}</div>
      <span class="nb-gap"></span>
    {#each folders as f, i (f.path)}
      {#snippet glyph()}<FolderGlyph folder={f.path} size={19} />{/snippet}
      {@const color = `var(--nb-tab-${folderColor(getTree(), f.path)})`}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="tab-slot"
        data-file={f.path}
        data-kind="folder"
        style:--tab-bg={color}
        style:--under={folders.length - i}
        use:folderDrag={f.path}
        oncontextmenu={(e) => {
          e.preventDefault();
          openFolderPopup('menu', f.path, e.currentTarget.querySelector('.tab'));
        }}
      >
        {@render edgeTab(f.name, color, tab === f.path && !insert, () => openFolder(f), 'tab--folder', glyph)}
          <button
            type="button"
            class="tab-more"
            aria-label="More for {f.name}"
            aria-haspopup="menu"
            title="Color, icon, order and more"
            onclick={(e) => (getFolderPopup()?.anchor === e.currentTarget ? closeFolderPopup() : openFolderPopup('menu', f.path, e.currentTarget))}
          >
            <Ellipsis size={17} strokeWidth={2.4} aria-hidden="true" />
          </button>
      </div>
    {/each}
    <button
      type="button"
      class="tab-new"
      disabled={!ready}
      onclick={() => openCreateItemModal('folder', null)}
    >
      New folder
    </button>
      <span class="nb-fill"></span>
      <div class="tab-slot tab-slot--low" style:--under="2">{@render edgeTab('Index', 'var(--nb-tab-plain)', insert === 'index', toggleIndex, 'tab--plain', tagsIcon)}</div>
      <div class="tab-slot tab-slot--low" style:--under="1">{@render edgeTab('Settings', 'var(--nb-tab-plain)', insert === 'settings', toggleSettings, 'tab--plain tab--settings', settingsIcon)}</div>
  </nav>
  {/if}

  {#if onePage}
    {#if findOpen}
      <div class="nb-findsheet"><FindBar autofocus here={addingTo} onDone={() => (findOpen = false)} /></div>
    {/if}
    <nav class="nb-bar" class:nb-bar--away={keyboard > 0} aria-label="Notebook">
      <button type="button" aria-pressed={insert === 'contents'} onclick={showOrLeaveContents}>
        <List size={20} strokeWidth={2} aria-hidden="true" /> Contents
      </button>
      <button type="button" aria-pressed={active === TAB_TODAY && !insert && !leftShown} onclick={showToday} disabled={!ready}>
        <Sun size={20} strokeWidth={2} aria-hidden="true" /> Today
      </button>
      <button type="button" aria-pressed={findOpen} onclick={() => (findOpen = !findOpen)} disabled={!ready}>
        <Search size={20} strokeWidth={2} aria-hidden="true" /> Find or ask
      </button>
      <button type="button" class="nb-bar__new" disabled={!ready} onclick={writeDown}>
        <Plus size={20} strokeWidth={2.4} aria-hidden="true" /> New
      </button>
    </nav>
  {:else}
    <div class="nb-bottom">
      {#if !sideTabs}
        <nav class="nb-places" aria-label="Notebook">
          {@render placeButton('Contents', insert === 'contents', showOrLeaveContents, listIcon)}
          {@render placeButton('Today', active === TAB_TODAY && !covered, showToday, sunIcon)}
        </nav>
      {/if}
      <button type="button" class="nb-new" disabled={!ready} onclick={writeDown}>
        <Plus size={19} strokeWidth={2.4} aria-hidden="true" /> New
      </button>
      <FindBar here={addingTo} />
      {#if !sideTabs}
        <nav class="nb-places" aria-label="Index and Settings">
          {@render placeButton('Index', insert === 'index', toggleIndex, tagsIcon)}
          {@render placeButton('Settings', insert === 'settings', toggleSettings, settingsIcon)}
        </nav>
      {/if}
    </div>
  {/if}
</div>
<CaptureSlip here={addingTo} {keyboard} />
<KeyboardHelp />
<FileActions note={kind === 'note' && !covered ? active : null} onLeave={leavePage} tabs={folders.map((f) => f.path)} />

<style>
  .nb {
    box-sizing: border-box;
    display: grid;
    --edges: 6px;
    grid-template: auto minmax(0, 1fr) auto / minmax(0, 1fr) 144px;
    height: 100vh;
    height: calc(100dvh - var(--keyboard));
    padding: 8px 0 0 24px;
    overflow: hidden;
    background: var(--nb-cover);
    color: var(--color-text-primary);
    font-family: var(--font-ui);
    font-size: 16px;
    line-height: 1.4;
  }

  /* Only there for the Tab key. */
  .nb-skip {
    position: absolute;
    top: 0;
    left: 24px;
    z-index: 5;
    padding: 8px 14px;
    border: none;
    border-radius: 0 0 6px 6px;
    background: var(--color-surface-primary);
    color: var(--color-text-primary);
    font: inherit;
    font-weight: 700;
  }
  .nb-skip:not(:focus) {
    clip-path: inset(50%);
    width: 1px;
    height: 1px;
    padding: 0;
    overflow: hidden;
  }

  .nb :global(:focus-visible) {
    outline: 3px solid var(--nb-focus);
    outline-offset: 2px;
  }
  .nb :global(.ProseMirror:focus-visible),
  .nb :global(.leaf:focus-visible),
  .nb-right:focus-visible {
    outline: none;
  }

  /* --- The book --- */

  /* Over the right page, which is where they open. */
  .nb-slips {
    grid-area: 1 / 1;
    min-width: 0;
    padding: 0 8px 0 calc(min(42%, 560px) + 8px);
  }

  .nb-book {
    grid-area: 2 / 1;
    position: relative;
    display: flex;
    min-width: 0;
    border-radius: 6px 2px 2px 6px;
    background: var(--color-surface-primary);
    overflow: hidden;
  }

  .nb-left {
    position: relative;
    flex: 0 0 42%;
    max-width: 560px;
    min-width: 0;
    background: var(--color-surface-primary);
    overflow: hidden;
  }

  .nb-left:not(.nb-left--shown) {
    display: none;
  }

  .nb-under {
    position: absolute;
    inset: 0;
    background: var(--color-surface-primary);
  }

  .nb-right {
    position: relative;
    flex: 1;
    min-width: 0;
  }

  .nb-open {
    height: 100%;
    display: flex;
    flex-direction: column;
  }

  .nb-open--covered {
    visibility: hidden;
  }

  /* The fold between the pages. */
  .nb-right--seam::after {
    content: '';
    position: absolute;
    inset: 0;
    z-index: 1;
    pointer-events: none;
    box-shadow:
      inset 1px 0 0 var(--color-border-primary),
      inset 24px 0 24px -24px var(--nb-seam);
  }

  .nb-sheet {
    flex: 1;
    min-height: 0;
    display: flex;
  }

  .nb-page {
    background: none;
  }

  /* The headings beside a note that uses both pages. */
  .nb-outline {
    flex: 0 0 230px;
    min-width: 0;
    overflow: auto;
    padding: 24px 0 24px 28px;
  }

  .nb-outline h2 {
    margin: 0 0 6px 12px;
    font-size: 16px;
    font-weight: 700;
  }

  .nb-head :global(.trail) {
    margin: 0;
  }

  /* The name of a view that has no heading of its own. */
  .nb-name {
    flex: 0 1 auto;
    min-width: 0;
    margin: 0;
    font-size: 17px;
    font-weight: 700;
    color: var(--color-text-heading);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .nb-actions {
    flex: none;
    display: flex;
    align-items: center;
    gap: 2px;
    margin-left: auto;
  }

  .nb-actions :global(.nb-link.nb-link) {
    margin-left: 12px;
  }
  .nb--one .nb-actions :global(.nb-link.nb-link) {
    min-height: 44px;
    margin: 0 10px 0 8px;
    color: var(--color-text-primary);
    font-size: 17px;
    font-weight: 700;
  }

  .nb-status {
    margin-right: 10px;
    white-space: nowrap;
  }

  /* Small buttons on the page and in its tools (WritingTools). */
  .nb :global(.nb-icon) {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 34px;
    height: 34px;
    padding: 0;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--color-text-primary);
    cursor: pointer;
  }

  .nb :global(.nb-icon:hover) {
    background: var(--color-surface-hover);
  }

  .nb :global(.nb-icon--on) {
    background: var(--color-surface-active);
  }

  .nb--one :global(.nb-icon) {
    width: 40px;
    height: 40px;
  }

  .nb-head {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    min-height: 34px;
    padding: 14px 28px 6px;
    color: var(--color-text-secondary);
    font-size: 15px;
  }

  .nb :global(.nb-link) {
    min-width: 0;
    padding: 0;
    border: none;
    background: none;
    color: inherit;
    font-size: inherit;
    text-decoration: underline;
    text-underline-offset: 3px;
    cursor: pointer;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .nb :global(.nb-link:hover:not(:disabled)) {
    color: var(--color-text-primary);
  }

  .nb :global(.nb-link:disabled) {
    visibility: hidden;
  }

  /* --- Tabs down the edge --- */

  .nb-tabs {
    grid-area: 2 / 2;
    display: flex;
    flex-direction: column;
    padding: 14px 0;
    min-height: 0;
    /* No tab throws its shadow on the open page. */
    clip-path: inset(-20px -20px -20px 0);
  }

  /* The pages under the open one, and the shadow of the book. */
  .nb-edges {
    grid-area: 2 / 2;
    justify-self: start;
    z-index: 41;
    width: var(--edges);
    margin: 3px 0;
    border-radius: 0 2px 2px 0;
    background: repeating-linear-gradient(90deg, var(--nb-page-edge) 0 2px, var(--nb-page-line) 2px 3px);
    box-shadow: 7px 1px 9px -1px var(--nb-tab-shadow);
    clip-path: inset(-4px -20px -10px 0);
    pointer-events: none;
  }

  /* A tab is a ribbon like the bookmarks along the top, fastened further on in
   * the book. Each lies over the start of the next. The open one is on top. */
  .tab-slot {
    --lap: 9px;
    position: relative;
    z-index: min(40, var(--under));
    flex: 0 1 55px;
    min-height: 37px;
    display: flex;
    filter: drop-shadow(0 2px 1.5px var(--nb-tab-shadow));
  }
  .tab-slot + .tab-slot {
    margin-top: calc(-1 * var(--lap));
  }
  .tab-slot--low {
    flex-basis: 50px;
  }
  .tab-slot:has(.tab--on),
  .tab-slot:global([data-drop]) {
    z-index: 42;
  }

  .tab {
    container-type: size;
    position: relative;
    flex: none;
    display: flex;
    align-items: center;
    gap: 7px;
    width: 134px;
    padding: 0 13px 0 calc(var(--edges) + 9px);
    border: none;
    background: var(--tab-bg);
    clip-path: polygon(0 0, 100% 0, calc(100% - 8px) 50%, 100% 100%, 0 100%);
    color: var(--nb-on-tab);
    font-size: 16px;
    font-weight: 700;
    text-align: left;
    cursor: pointer;
    transition: width 0.15s ease;
  }
  /* The middle of what can be seen, under the tab above. */
  .tab-slot + .tab-slot .tab {
    padding-top: var(--lap);
  }
  /* The stitched lines. */
  .tab::after {
    content: '';
    position: absolute;
    inset: 4px 0;
    border: solid var(--tab-stitch, var(--nb-stitch));
    border-width: 1px 0;
    pointer-events: none;
  }

  .tab:hover:not(:disabled) {
    width: 139px;
  }

  /* Its top edge stays where it was, so it doesn't cover the tab above. */
  .tab--on,
  .tab--on:hover:not(:disabled) {
    width: 144px;
  }
  .tab-slot + .tab-slot .tab--on {
    --top: calc(var(--lap) - 3px);
    padding-top: var(--top);
    clip-path: polygon(0 var(--top), 100% var(--top), calc(100% - 8px) calc(50% + var(--top) / 2), 100% 100%, 0 100%);
  }
  .tab-slot + .tab-slot .tab--on::after {
    top: calc(var(--lap) + 1px);
  }

  .tab:focus-visible {
    outline-offset: -5px;
  }

  .tab :global(svg) {
    flex: none;
  }

  .tab--today {
    --tab-stitch: var(--nb-stitch-dark);
    color: var(--nb-on-today);
    font-weight: 800;
  }

  .tab--plain {
    --tab-stitch: var(--nb-stitch-plain);
    color: var(--color-text-primary);
  }

  .tab:disabled {
    opacity: 0.6;
    cursor: default;
  }

  /* A folder's menu, over the end of its tab. */
  .tab-more {
    position: absolute;
    top: calc(var(--lap) + 2px);
    bottom: 6px;
    left: 102px;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 25px;
    padding: 0;
    border: none;
    border-radius: 0;
    background: var(--tab-bg);
    color: var(--nb-on-tab);
    cursor: pointer;
  }
  .tab--on + .tab-more {
    left: 111px;
  }
  .tab-more:focus-visible {
    outline-offset: -3px;
  }
  @media (hover: hover) {
    .tab-slot:not(:hover, :focus-within) .tab-more {
      opacity: 0;
    }
  }
  /* Without a pointer to show it, only the open folder's tab has it. */
  @media (hover: none) {
    .tab-slot:not(:has(.tab--on)) .tab-more {
      display: none;
    }
  }

  /* After the folder tabs: one more. */
  .tab-new {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    width: 126px;
    margin-top: 7px;
    height: 42px;
    padding: 0 13px 0 calc(var(--edges) + 9px);
    border: 1.5px dashed var(--nb-dash-cover);
    border-left: none;
    background: none;
    color: var(--nb-on-cover);
    font-size: 16px;
    cursor: pointer;
  }

  .tab-new:hover:not(:disabled) {
    background: var(--nb-cover-hover);
  }

  .tab__label {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    min-width: 0;
    overflow: hidden;
    overflow-wrap: anywhere;
    line-height: 1.15;
  }

  /* Many folders: the tabs get lower, with room for one line. */
  @container (max-height: 48px) {
    .tab__label {
      display: block;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }

  .nb-gap {
    flex: 0 1 10px;
  }

  .nb-fill {
    flex: 1 1 0;
  }

  /* --- Without side tabs --- */

  .nb--bare {
    grid-template-columns: minmax(0, 1fr) 24px;
  }
  .nb-places {
    flex: none;
    display: flex;
    gap: 4px;
  }

  .nb-new {
    flex: none;
    display: flex;
    align-items: center;
    gap: 8px;
    height: 42px;
    padding: 0 17px 0 13px;
    border: none;
    border-radius: 6px;
    background: var(--nb-tab-plain);
    color: var(--color-text-primary);
    font-size: 17px;
    font-weight: 700;
    cursor: pointer;
  }

  .place {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 42px;
    padding: 0 12px;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--nb-on-cover);
    font-size: 16px;
    font-weight: 700;
    cursor: pointer;
  }
  .place:hover:enabled,
  .place[aria-pressed='true'] {
    background: var(--nb-cover-hover);
  }

  /* --- Under the book --- */

  .nb-bottom {
    grid-area: 3 / 1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 12px;
    padding: 14px 0 16px;
  }

  /* --- One page at a time --- */

  .nb--one {
    grid-template: auto minmax(0, 1fr) auto auto / minmax(0, 1fr);
    padding: 4px 0 0;
  }

  .nb--one .nb-slips {
    grid-column: 1 / -1;
    padding: 0;
  }

  .nb--one .nb-book {
    border-radius: 0;
  }
  .nb--one .nb-edges {
    display: none;
  }

  .nb--one .nb-left {
    position: absolute;
    inset: 0;
    z-index: 2;
    max-width: none;
    background: none;
  }

  /* What stays in view on the page (its title, the head of a table) has
     layers of its own. Keep them under whatever covers the page. */
  .nb--one .nb-right {
    isolation: isolate;
  }

  /* Kept while a leaf slides out of the way, letting touches through. */
  .nb--one .nb-left:not(.nb-left--shown) {
    display: block;
    pointer-events: none;
  }

  .nb--one .nb-head {
    gap: 4px;
    padding: 8px 8px 0;
  }

  .nb-back > :global(svg) {
    flex: none;
  }
  .nb-back__name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .nb-back {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 46px;
    min-width: 0;
    padding: 0 8px;
    border: none;
    background: none;
    color: var(--color-text-primary);
    font-size: 17px;
    font-weight: 700;
    cursor: pointer;
  }

  .nb-chip {
    flex: none;
    width: 13px;
    height: 13px;
    border-radius: 3px;
  }

  .nb-bar {
    grid-area: 4 / 1 / auto / -1;
    display: flex;
    padding: 4px 8px max(6px, env(safe-area-inset-bottom));
  }

  .nb-bar--away {
    display: none;
  }

  .nb-bar button {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    min-height: 52px;
    border: none;
    border-radius: 8px;
    background: none;
    color: var(--nb-on-cover);
    font-size: 14.5px;
    font-weight: 700;
    cursor: pointer;
  }

  .nb-bar .nb-bar__new {
    background: var(--nb-tab-plain);
    color: var(--color-text-primary);
  }

  .nb-bar button[aria-pressed='true'] {
    background: var(--nb-cover-hover);
  }

  .nb-findsheet {
    grid-area: 3 / 1 / auto / -1;
    padding: 12px 16px 6px;
  }

  .nb-findsheet :global(.find) {
    max-width: none;
  }

  .nb-findsheet :global(.find__label) {
    position: absolute;
    width: 1px;
    height: 1px;
    clip-path: inset(50%);
  }

  @media (prefers-reduced-motion: reduce) {
    .tab {
      transition: none;
    }
  }
</style>

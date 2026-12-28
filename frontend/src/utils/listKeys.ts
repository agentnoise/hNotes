/** The keyboard in lists: the folder's page of the Notebook layout
 *  (`onFolderKeydown`), and jumping to a name by its first letters, which the
 *  file tree has too. */

/** Typing on within this time makes the name longer; later starts anew. */
const PAUSE = 1000;

const fold = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Whether the key types a character, for jumping to a name. */
export function isLetter(e: KeyboardEvent): boolean {
  return e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey;
}

/** Returns a function that takes each typed character and gives the place of
 *  the name it leads to, or -1. The same letter again goes to the next one. */
export function createNameJump(now: () => number = Date.now): (key: string, names: string[], at: number) => number {
  let typed = '';
  let last = -Infinity;
  return (key, names, at) => {
    const time = now();
    typed = time - last > PAUSE ? fold(key) : typed + fold(key);
    last = time;
    const same = [...typed].every((c) => c === typed[0]);
    const wanted = same ? typed[0] : typed;
    // A longer name can still be the one it is at.
    const from = same ? at + 1 : Math.max(at, 0);
    for (let i = 0; i < names.length; i++) {
      const place = (from + i) % names.length;
      if (fold(names[place].trim()).startsWith(wanted)) return place;
    }
    return -1;
  };
}

export interface FolderKeys {
  jump: (key: string, names: string[], at: number) => number;
  /** Open what the line stands for and go to it. */
  onEnter: (line: HTMLElement) => void;
  /** Open it, but stay in the list. */
  onLook: (line: HTMLElement) => void;
  /** Turn to a subfolder's own page. */
  onFolder: (path: string) => void;
  /** Out of this folder, to the one around it. */
  onOut: () => void;
}

/** Unfold or fold what is under a line: a folder, or a note's headings. */
export function foldLine(line: HTMLElement): void {
  (line.parentElement?.querySelector<HTMLElement>(':scope > .entry-fold') ?? line).click();
}

/** Whether Left folds this line. Not the open note: its headings are there by
 *  themselves, so Left goes up from it at once. */
export function folds(line: HTMLElement): boolean {
  return line.ariaExpanded === 'true' && !line.parentElement?.querySelector(':scope > .entry-fold[data-own]');
}

/** The keys of a folder's list: lines are `.entry`, the days of the journal
 *  `.days__item`, and headings under a note `.outline__item`. New note,
 *  where an empty folder starts, only has the ways out. */
export function onFolderKeydown(e: KeyboardEvent, keys: FolderKeys): void {
  const arrow = e.key === 'ArrowDown' || e.key === 'ArrowUp';
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || (e.shiftKey && !arrow)) return;
  const list = e.currentTarget as HTMLElement;
  const on = document.activeElement as HTMLElement | null;
  const lines = [...list.querySelectorAll<HTMLElement>('.days__item, .entry')];
  if (on?.matches('.folder-tools__note') && !e.shiftKey) {
    if (e.key === 'ArrowLeft') keys.onOut();
    else if (e.key === 'ArrowUp') lines.at(-1)?.focus();
    else return;
    return e.preventDefault();
  }
  if (!on?.matches('.entry, .days__item, .outline__item')) return;
  const heading = on.matches('.outline__item');
  const folder = on.matches('.entry--folder') ? on.closest<HTMLElement>('[data-file]')?.dataset.file : undefined;
  const go = (to: HTMLElement | null | undefined): void => to?.focus();
  /** The line that `el` is folded out under. */
  const above = (el: HTMLElement): HTMLElement | null =>
    el.closest('.inside')?.closest('li')?.querySelector<HTMLElement>('.entry') ?? null;

  if (arrow) {
    // Through unfolded headings, or past them with Shift.
    const all = [...list.querySelectorAll<HTMLElement>('.days__item, .entry, .outline__item')]
      .filter((l) => l === on || !e.shiftKey || !l.matches('.outline__item'));
    const next = all[all.indexOf(on) + (e.key === 'ArrowDown' ? 1 : -1)];
    if (!next) return;
    go(next);
  } else if (e.key === 'Home') go(lines[0]);
  else if (e.key === 'End') go(lines.at(-1));
  else if (e.key === 'ArrowRight') {
    if (on.ariaExpanded === 'false') foldLine(on);
    else if (!heading) go(on.closest('li')?.querySelector<HTMLElement>('.inside :is(.entry, .outline__item)'));
  } else if (e.key === 'ArrowLeft') {
    if (folds(on)) foldLine(on);
    else if (above(on)) go(above(on));
    else keys.onOut();
  } else if (e.key === 'Enter') {
    if (folder !== undefined) keys.onFolder(folder);
    else keys.onEnter(on);
  } else if (e.key === ' ') {
    if (folder !== undefined) on.click();
    else keys.onLook(on);
  } else if (isLetter(e)) {
    const names = lines.map((l) => l.querySelector('.entry__name, .days__name')?.textContent ?? '');
    go(lines[keys.jump(e.key, names, lines.indexOf(heading ? (above(on) ?? on) : on))]);
  } else return;
  e.preventDefault();
}

/** The keys of the journal's calendar. Days without a note are passed by;
 *  `turn` shows the month before or after, and says whether there is one. */
export async function onCalendarKeydown(e: KeyboardEvent, turn: (by: -1 | 1) => Promise<boolean>): Promise<void> {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
  const calendar = e.currentTarget as HTMLElement;
  const on = document.activeElement as HTMLElement;
  if (!on.matches('button.day')) return;
  const days = (): HTMLElement[] => [...calendar.querySelectorAll<HTMLElement>('button.day')];
  const by = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
  if (by) {
    e.preventDefault();
    const next = days()[days().indexOf(on) + by];
    if (next) next.focus();
    else {
      // Months without a note have no day to stop at.
      while (await turn(by)) {
        const there = days().at(by === 1 ? 0 : -1);
        if (there) return there.focus();
      }
    }
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const cell = on.closest('td')!;
    const down = e.key === 'ArrowDown';
    let row = cell.parentElement;
    while ((row = (down ? row?.nextElementSibling : row?.previousElementSibling) as HTMLElement | null)) {
      const day = row.children[cell.cellIndex]?.querySelector<HTMLElement>('button.day');
      if (day) return day.focus();
    }
    if (down) calendar.parentElement?.querySelector<HTMLElement>('.days__item, .entry')?.focus();
  }
}

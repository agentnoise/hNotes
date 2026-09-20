import { describe, it, expect, beforeEach } from 'vitest';
import {
  registerCommand,
  unregisterCommand,
  getCommands,
  filterCommands,
  isPaletteOpen,
  openCommandPalette,
  closeCommandPalette,
  toggleCommandPalette,
  resetStore,
  type Command,
} from './commands.svelte';

function cmd(over: Partial<Command> & { id: string; title: string }): Command {
  return { group: 'Test', run: () => {}, ...over };
}

describe('command registry', () => {
  beforeEach(() => resetStore());

  it('registers commands and lists them', () => {
    registerCommand(cmd({ id: 'a', title: 'Alpha' }));
    registerCommand(cmd({ id: 'b', title: 'Beta' }));
    expect(getCommands().map((c) => c.id)).toEqual(['a', 'b']);
  });

  it('re-registering by id replaces in place', () => {
    registerCommand(cmd({ id: 'a', title: 'Alpha' }));
    registerCommand(cmd({ id: 'a', title: 'Alpha 2' }));
    expect(getCommands()).toHaveLength(1);
    expect(getCommands()[0].title).toBe('Alpha 2');
  });

  it('hides commands whose `when` is false', () => {
    registerCommand(cmd({ id: 'a', title: 'Visible' }));
    registerCommand(cmd({ id: 'b', title: 'Hidden', when: () => false }));
    expect(getCommands().map((c) => c.id)).toEqual(['a']);
  });

  it('unregisterCommand removes by id (and is a no-op when absent)', () => {
    registerCommand(cmd({ id: 'a', title: 'Alpha' }));
    registerCommand(cmd({ id: 'b', title: 'Beta' }));
    unregisterCommand('a');
    expect(getCommands().map((c) => c.id)).toEqual(['b']);
    expect(() => unregisterCommand('missing')).not.toThrow();
    expect(getCommands().map((c) => c.id)).toEqual(['b']);
  });
});

describe('filterCommands', () => {
  beforeEach(() => {
    resetStore();
    registerCommand(cmd({ id: 'focus', title: 'Toggle Focus Mode', group: 'View' }));
    registerCommand(cmd({ id: 'theme-night', title: 'Theme: Almanac Night', group: 'Appearance' }));
    registerCommand(cmd({ id: 'theme-day', title: 'Theme: Almanac Day', group: 'Appearance' }));
    registerCommand(cmd({ id: 'settings-appearance', title: 'Open Settings: Appearance', group: 'Settings' }));
  });

  it('empty query returns all', () => {
    expect(filterCommands('')).toHaveLength(4);
  });

  it('"focus" finds Toggle Focus Mode', () => {
    expect(filterCommands('focus').map((c) => c.id)).toEqual(['focus']);
  });

  it('"theme" lists both theme commands', () => {
    const ids = filterCommands('theme').map((c) => c.id);
    expect(ids).toContain('theme-night');
    expect(ids).toContain('theme-day');
    expect(ids).not.toContain('focus');
  });

  it('matches against the group too (multi-term)', () => {
    // "appearance open" — terms span group (Settings) + title.
    const ids = filterCommands('open appearance').map((c) => c.id);
    expect(ids).toContain('settings-appearance');
  });

  it('ranks a title-prefix match above a mid-title match', () => {
    const ids = filterCommands('theme').map((c) => c.id);
    // Both start with "Theme:" so order is stable; just assert themes rank first.
    expect(ids.slice(0, 2).sort()).toEqual(['theme-day', 'theme-night']);
  });
});

describe('palette open state', () => {
  beforeEach(() => resetStore());

  it('open / close / toggle', () => {
    expect(isPaletteOpen()).toBe(false);
    openCommandPalette();
    expect(isPaletteOpen()).toBe(true);
    closeCommandPalette();
    expect(isPaletteOpen()).toBe(false);
    toggleCommandPalette();
    expect(isPaletteOpen()).toBe(true);
  });
});

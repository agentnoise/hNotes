/**
 * Unit tests for installKeyboardShortcuts — the global Ctrl/Cmd+K and
 * Ctrl/Cmd+B handler.
 *
 * Verifies the four key behaviors:
 *   1. Ctrl+K with closed search → openSearch
 *   2. Ctrl+K with open search → closeSearch
 *   3. Ctrl+\ → toggleSidebar
 *   4. Cleanup function removes the listener
 *
 * The hook is platform-agnostic: "Ctrl" on Windows/Linux, "Meta" on Mac.
 * Both `ctrlKey` and `metaKey` modifiers trigger the shortcuts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { installKeyboardShortcuts } from './useKeyboardShortcuts';

describe('installKeyboardShortcuts', () => {
  let addSpy: ReturnType<typeof vi.spyOn>;
  let removeSpy: ReturnType<typeof vi.spyOn>;
  let isSearchOpen: ReturnType<typeof vi.fn>;
  let openSearch: ReturnType<typeof vi.fn>;
  let closeSearch: ReturnType<typeof vi.fn>;
  let toggleSidebar: ReturnType<typeof vi.fn>;
  let toggleList: ReturnType<typeof vi.fn>;
  let toggleCommandPalette: ReturnType<typeof vi.fn>;
  let toggleQuickSwitcher: ReturnType<typeof vi.fn>;
  let cleanup: () => void;
  let handler: (e: KeyboardEvent) => void;

  beforeEach(() => {
    addSpy = vi.spyOn(window, 'addEventListener');
    removeSpy = vi.spyOn(window, 'removeEventListener');
    isSearchOpen = vi.fn();
    openSearch = vi.fn();
    closeSearch = vi.fn();
    toggleSidebar = vi.fn();
    toggleList = vi.fn();
    toggleCommandPalette = vi.fn();
    toggleQuickSwitcher = vi.fn();
    cleanup = installKeyboardShortcuts({
      isSearchOpen,
      openSearch,
      closeSearch,
      toggleSidebar,
      toggleList,
      toggleCommandPalette,
      toggleQuickSwitcher,
    });
    handler = addSpy.mock.calls.find((c) => c[0] === 'keydown')?.[1] as (
      e: KeyboardEvent,
    ) => void;
  });

  afterEach(() => {
    addSpy.mockRestore();
    removeSpy.mockRestore();
  });

  function fireKey(
    key: string,
    modifiers: { ctrl?: boolean; meta?: boolean; shift?: boolean } = {},
  ): void {
    handler({
      key,
      ctrlKey: modifiers.ctrl ?? false,
      metaKey: modifiers.meta ?? false,
      shiftKey: modifiers.shift ?? false,
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent);
  }

  it('registers a keydown listener and returns a cleanup function', () => {
    expect(addSpy).toHaveBeenCalledWith('keydown', expect.any(Function));
    expect(typeof cleanup).toBe('function');
  });

  it('Ctrl+K with closed search calls openSearch', () => {
    isSearchOpen.mockReturnValue(false);
    fireKey('k', { ctrl: true });
    expect(openSearch).toHaveBeenCalled();
    expect(closeSearch).not.toHaveBeenCalled();
  });

  it('Ctrl+K with open search calls closeSearch', () => {
    isSearchOpen.mockReturnValue(true);
    fireKey('k', { ctrl: true });
    expect(closeSearch).toHaveBeenCalled();
    expect(openSearch).not.toHaveBeenCalled();
  });

  it('Cmd+K (metaKey) also toggles search — Mac support', () => {
    isSearchOpen.mockReturnValue(false);
    fireKey('k', { meta: true });
    expect(openSearch).toHaveBeenCalled();
  });

  it('Ctrl+/ toggles the command palette (and not search/sidebar)', () => {
    fireKey('/', { ctrl: true });
    expect(toggleCommandPalette).toHaveBeenCalledTimes(1);
    expect(openSearch).not.toHaveBeenCalled();
    expect(toggleSidebar).not.toHaveBeenCalled();
  });

  it('Ctrl+O toggles the quick switcher (and not search/sidebar/palette)', () => {
    fireKey('o', { ctrl: true });
    expect(toggleQuickSwitcher).toHaveBeenCalledTimes(1);
    expect(openSearch).not.toHaveBeenCalled();
    expect(toggleSidebar).not.toHaveBeenCalled();
    expect(toggleCommandPalette).not.toHaveBeenCalled();
  });

  it('Cmd+O (metaKey) also toggles the quick switcher — Mac support', () => {
    fireKey('o', { meta: true });
    expect(toggleQuickSwitcher).toHaveBeenCalledTimes(1);
  });

  it('Ctrl+\\ and Cmd+\\ call toggleSidebar', () => {
    fireKey('\\', { ctrl: true });
    fireKey('\\', { meta: true });
    expect(toggleSidebar).toHaveBeenCalledTimes(2);
  });

  it('Ctrl+` goes to the list, by its place too, and not with Cmd', () => {
    fireKey('`', { ctrl: true });
    handler({ key: '²', code: 'Backquote', ctrlKey: true, preventDefault: vi.fn() } as unknown as KeyboardEvent);
    expect(toggleList).toHaveBeenCalledTimes(2);
    fireKey('`', { meta: true });
    fireKey('`');
    expect(toggleList).toHaveBeenCalledTimes(2);
  });

  it('leaves Ctrl+B to the editor, for bold', () => {
    fireKey('b', { ctrl: true });
    fireKey('b', { meta: true });
    expect(toggleSidebar).not.toHaveBeenCalled();
  });

  it('plain "k" without modifier does nothing', () => {
    isSearchOpen.mockReturnValue(false);
    fireKey('k');
    expect(openSearch).not.toHaveBeenCalled();
    expect(closeSearch).not.toHaveBeenCalled();
  });

  it('plain "b" without modifier does nothing', () => {
    fireKey('b');
    expect(toggleSidebar).not.toHaveBeenCalled();
  });

  it('other key with Ctrl does nothing', () => {
    fireKey('f', { ctrl: true });
    expect(openSearch).not.toHaveBeenCalled();
    expect(toggleSidebar).not.toHaveBeenCalled();
  });

  it('cleanup removes the keydown listener', () => {
    cleanup();
    expect(removeSpy).toHaveBeenCalledWith('keydown', handler);
  });

  it('preventDefault is called on the matching event', () => {
    const preventDefault = vi.fn();
    handler({
      key: 'k',
      ctrlKey: true,
      metaKey: false,
      preventDefault,
    } as unknown as KeyboardEvent);
    expect(preventDefault).toHaveBeenCalled();
  });
});

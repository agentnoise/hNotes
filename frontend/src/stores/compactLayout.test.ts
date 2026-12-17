import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('@stores/sidebar.svelte', () => ({ toggleSidebar: vi.fn() }));

import { toggleSidebar } from '@stores/sidebar.svelte';
import {
  COMPACT_MEDIA_QUERY,
  initCompactLayout,
  isCompactLayout,
  isDrawerOpen,
  openDrawer,
  closeDrawer,
  toggleDrawer,
  toggleNavigation,
  resetStore,
} from './compactLayout.svelte';

/** A controllable MediaQueryList stand-in. */
function fakeMediaQuery(initial: boolean) {
  const listeners = new Set<(e: { matches: boolean }) => void>();
  const mql = {
    matches: initial,
    media: COMPACT_MEDIA_QUERY,
    addEventListener: vi.fn((_: string, cb: (e: { matches: boolean }) => void) => listeners.add(cb)),
    removeEventListener: vi.fn((_: string, cb: (e: { matches: boolean }) => void) => listeners.delete(cb)),
    set(matches: boolean) {
      mql.matches = matches;
      for (const cb of listeners) cb({ matches });
    },
    listenerCount: () => listeners.size,
  };
  return mql;
}

let mql: ReturnType<typeof fakeMediaQuery>;

beforeEach(() => {
  resetStore();
  vi.mocked(toggleSidebar).mockClear();
  mql = fakeMediaQuery(false);
  vi.stubGlobal('matchMedia', vi.fn(() => mql));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('compactLayout store', () => {
  it('starts wide with the drawer closed', () => {
    expect(isCompactLayout()).toBe(false);
    expect(isDrawerOpen()).toBe(false);
  });

  it('reads the media query on init and follows changes', () => {
    mql = fakeMediaQuery(true);
    const stop = initCompactLayout();
    expect(window.matchMedia).toHaveBeenCalledWith(COMPACT_MEDIA_QUERY);
    expect(isCompactLayout()).toBe(true);
    mql.set(false);
    expect(isCompactLayout()).toBe(false);
    stop();
    expect(mql.listenerCount()).toBe(0);
  });

  it('closes the drawer when the window grows out of compact width', () => {
    mql = fakeMediaQuery(true);
    initCompactLayout();
    openDrawer();
    expect(isDrawerOpen()).toBe(true);
    mql.set(false);
    expect(isDrawerOpen()).toBe(false);
  });

  it('open / close / toggle the drawer', () => {
    openDrawer();
    expect(isDrawerOpen()).toBe(true);
    toggleDrawer();
    expect(isDrawerOpen()).toBe(false);
    toggleDrawer();
    closeDrawer();
    expect(isDrawerOpen()).toBe(false);
  });

  it('toggleNavigation toggles the drawer in compact layout, without touching the saved sidebar setting', () => {
    mql = fakeMediaQuery(true);
    initCompactLayout();
    toggleNavigation();
    expect(isDrawerOpen()).toBe(true);
    toggleNavigation();
    expect(isDrawerOpen()).toBe(false);
    expect(toggleSidebar).not.toHaveBeenCalled();
  });

  it('toggleNavigation toggles the (persisted) sidebar in wide layout', () => {
    initCompactLayout();
    toggleNavigation();
    expect(toggleSidebar).toHaveBeenCalledTimes(1);
    expect(isDrawerOpen()).toBe(false);
  });

  it('init is safe without matchMedia (non-browser)', () => {
    vi.stubGlobal('matchMedia', undefined);
    const stop = initCompactLayout();
    expect(isCompactLayout()).toBe(false);
    stop();
  });
});

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

vi.mock('@api/themes', () => ({
  listThemes: vi.fn(async () => [{ id: 't1', name: 'Mine' }]),
  getTheme: vi.fn(async () => ({
    id: 't1',
    name: 'Mine',
    light: { '--color-primary': '#112233' },
    dark: { '--color-primary': '#445566' },
  })),
  createTheme: vi.fn(),
  updateTheme: vi.fn(),
  deleteTheme: vi.fn(),
  getActiveTheme: vi.fn(async () => {
    throw new Error('offline');
  }),
  setActiveTheme: vi.fn(async () => ({})),
  setActiveThemeScope: vi.fn(async () => ({})),
  setActivePreferred: vi.fn(async () => ({})),
}));
vi.mock('@api/workspace', () => ({ updateWorkspace: vi.fn(async () => ({})) }));
vi.mock('@stores/workspaceStore.svelte', () => ({
  getActiveWorkspace: vi.fn(() => ({ id: 'w', name: 'W', root_path: '/w', settings: {}, created_at: 0 })),
  syncActiveWorkspaceSettings: vi.fn(),
}));

import { updateWorkspace } from '@api/workspace';
import { getLayout, getNotebookColor, getPictureSize, hasSideTabs, LAYOUT_KEY, NOTEBOOK_COLOR_KEY, resetLayoutStore, setPictureSize, setSideTabs } from './layout.svelte';
import {
  getCurrentMode,
  initTheme,
  isDarkNow,
  loadThemes,
  resetStore,
  restoreWorkspaceTheme,
  selectTheme,
  setMode,
  setNotebookColor,
  switchLayout,
  toggleMode,
} from './theme.svelte';

const root = document.documentElement;
let systemDark = false;
let systemListeners: ((e: { matches: boolean }) => void)[] = [];

function setSystemDark(dark: boolean): void {
  systemDark = dark;
  for (const l of [...systemListeners]) l({ matches: dark });
}

const shown = (): string | null => root.getAttribute('data-theme');

beforeEach(() => {
  localStorage.clear();
  systemDark = false;
  systemListeners = [];
  vi.stubGlobal('matchMedia', () => ({
    get matches() {
      return systemDark;
    },
    addEventListener: (_: string, l: (typeof systemListeners)[number]) => systemListeners.push(l),
    removeEventListener: (_: string, l: (typeof systemListeners)[number]) => {
      systemListeners = systemListeners.filter((x) => x !== l);
    },
  }));
  resetStore();
  root.removeAttribute('data-theme');
  root.removeAttribute('data-layout');
  root.removeAttribute('style');
  vi.clearAllMocks();
});

afterEach(() => {
  localStorage.clear();
  resetStore();
  vi.unstubAllGlobals();
});

describe('Classic / Notebook layout', () => {
  it('is Classic until the user chooses Notebook, whatever is stored', () => {
    expect(getLayout()).toBe('classic');
    localStorage.setItem(LAYOUT_KEY, 'something else');
    resetStore();
    expect(getLayout()).toBe('classic');
  });

  it('switching puts the layout and its colors on the page, and remembers it', () => {
    setMode('peaches');
    switchLayout('notebook');
    expect(root.getAttribute('data-layout')).toBe('notebook');
    expect(shown()).toBe('notebook-light');
    expect(localStorage.getItem(LAYOUT_KEY)).toBe('notebook');

    switchLayout('classic');
    expect(root.getAttribute('data-layout')).toBe('classic');
    expect(shown()).toBe('peaches');
  });

  it("doesn't touch the saved Classic theme or the workspace", () => {
    setMode('almanac-night');
    vi.clearAllMocks();
    switchLayout('notebook');
    setNotebookColor('light');
    toggleMode();
    expect(getCurrentMode()).toBe('almanac-night');
    expect(localStorage.getItem('hnotes-theme-mode')).toBe('almanac-night');
    expect(updateWorkspace).not.toHaveBeenCalled();
  });

  it('the day/night button flips Notebook between light and dark', () => {
    switchLayout('notebook');
    toggleMode();
    expect(shown()).toBe('notebook-dark');
    expect(getNotebookColor()).toBe('dark');
    expect(isDarkNow()).toBe(true);
    toggleMode();
    expect(shown()).toBe('notebook-light');
    expect(isDarkNow()).toBe(false);
  });

  it('follows the computer until light or dark is chosen', async () => {
    localStorage.setItem(LAYOUT_KEY, 'notebook');
    systemDark = true;
    resetStore();
    await initTheme();
    expect(shown()).toBe('notebook-dark');
    setSystemDark(false);
    expect(shown()).toBe('notebook-light');

    setNotebookColor('light');
    setSystemDark(true);
    expect(shown()).toBe('notebook-light');
    setNotebookColor('system');
    expect(shown()).toBe('notebook-dark');
  });

  it('folder pictures are large until another size is chosen, and that is remembered', () => {
    expect(getPictureSize()).toBe('large');
    setPictureSize('small');
    resetLayoutStore();
    expect(getPictureSize()).toBe('small');
    localStorage.setItem('hnotes-notebook-picture-size', 'huge');
    resetLayoutStore();
    expect(getPictureSize()).toBe('large');
  });

  it('side tabs show until they are switched off, and that is remembered', () => {
    expect(hasSideTabs()).toBe(true);
    setSideTabs(false);
    resetLayoutStore();
    expect(hasSideTabs()).toBe(false);
  });

  it("a workspace's saved theme waits for Classic", () => {
    switchLayout('notebook');
    restoreWorkspaceTheme({
      id: 'w2',
      name: 'Two',
      root_path: '/two',
      settings: { theme_mode: 'midnight-mint' },
      created_at: 0,
    });
    expect(shown()).toBe('notebook-light');
    switchLayout('classic');
    expect(shown()).toBe('midnight-mint');
  });

  it('custom theme colors are lifted in Notebook and back in Classic', async () => {
    setMode('light');
    await loadThemes();
    await selectTheme('t1');
    expect(root.style.getPropertyValue('--color-primary')).toBe('#112233');
    switchLayout('notebook');
    expect(root.style.getPropertyValue('--color-primary')).toBe('');
    await selectTheme('t1');
    expect(root.style.getPropertyValue('--color-primary')).toBe('');
    switchLayout('classic');
    expect(root.style.getPropertyValue('--color-primary')).toBe('#112233');
  });
});

describe('the script in index.html that runs before the first paint', () => {
  const html = readFileSync(resolve(__dirname, '../../index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)![1];
  const run = (): void => new Function(script)();

  it.each([
    ['light', true, 'notebook-light'],
    ['dark', false, 'notebook-dark'],
    ['system', true, 'notebook-dark'],
    [null, false, 'notebook-light'],
  ])('Notebook set to %s with a dark computer %s shows %s', async (color, dark, expected) => {
    localStorage.setItem(LAYOUT_KEY, 'notebook');
    if (color) localStorage.setItem(NOTEBOOK_COLOR_KEY, color);
    systemDark = dark;
    run();
    expect(root.getAttribute('data-layout')).toBe('notebook');
    expect(shown()).toBe(expected);
    // The app must agree, or the page flashes when it starts.
    resetStore();
    await initTheme();
    expect(shown()).toBe(expected);
  });

  it('leaves Classic as it was', () => {
    localStorage.setItem('hnotes-theme-mode', 'peaches');
    run();
    expect(shown()).toBe('peaches');
    expect(root.hasAttribute('data-layout')).toBe(false);
  });
});

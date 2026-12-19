/**
 * §83 Web clipper settings, saved per workspace in the `web-clipper` config
 * doc (`.hnotes/config/web-clipper.json`, git-tracked). The backend reads the
 * same doc when the browser extension posts a clip (`POST /api/v1/clip`,
 * `src/clipper.rs`), so the shape here must match `ClipSettings::from_doc`:
 *  - `folder` — where clips go when the extension names no subfolder;
 *  - `filenameTemplate` — `{date}`, `{datetime}`, `{slug}`, `{domain}`;
 *  - `defaultTags` — added to every clip;
 *  - `addUrl`, `addClippedAt` — frontmatter fields;
 *  - `quoteSelection` — selected text as a quote above the page.
 */
import { registerConfigBinding, setConfigDoc } from './workspaceConfig.svelte';

export const CLIPPER_CONFIG_NAME = 'web-clipper';
export const DEFAULT_FILENAME_TEMPLATE = '{date}-{slug}';

export interface ClipperPrefs {
  folder: string;
  filenameTemplate: string;
  defaultTags: string[];
  addUrl: boolean;
  addClippedAt: boolean;
  quoteSelection: boolean;
}

const DEFAULTS: ClipperPrefs = {
  folder: '',
  filenameTemplate: DEFAULT_FILENAME_TEMPLATE,
  defaultTags: [],
  addUrl: true,
  addClippedAt: true,
  quoteSelection: true,
};

let prefs = $state<ClipperPrefs>({ ...DEFAULTS });

function cleanFolder(v: unknown): string {
  if (typeof v !== 'string') return '';
  return v
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean)
    .join('/');
}

/** Trimmed, non-empty, de-duplicated tags; accepts a list or comma text. */
export function cleanTags(v: unknown): string[] {
  const items = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [];
  const out: string[] = [];
  for (const item of items) {
    const t = typeof item === 'string' ? item.trim().replace(/^#/, '') : '';
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

/** The prefs a stored doc stands for (defaults for missing fields). */
export function parseClipperPrefs(value: unknown): ClipperPrefs {
  const v = (value && typeof value === 'object' ? value : {}) as Partial<Record<keyof ClipperPrefs, unknown>>;
  const bool = (x: unknown, d: boolean) => (typeof x === 'boolean' ? x : d);
  const template = typeof v.filenameTemplate === 'string' ? v.filenameTemplate.trim() : '';
  return {
    folder: cleanFolder(v.folder),
    filenameTemplate: template || DEFAULT_FILENAME_TEMPLATE,
    defaultTags: cleanTags(v.defaultTags),
    addUrl: bool(v.addUrl, DEFAULTS.addUrl),
    addClippedAt: bool(v.addClippedAt, DEFAULTS.addClippedAt),
    quoteSelection: bool(v.quoteSelection, DEFAULTS.quoteSelection),
  };
}

registerConfigBinding({
  name: CLIPPER_CONFIG_NAME,
  apply: (value) => {
    prefs = parseClipperPrefs(value);
  },
});

export function getClipperPrefs(): ClipperPrefs {
  return prefs;
}

/** Change some settings and save them for this workspace. */
export function setClipperPrefs(change: Partial<ClipperPrefs>): void {
  prefs = parseClipperPrefs({ ...prefs, ...change });
  setConfigDoc(CLIPPER_CONFIG_NAME, { ...prefs, defaultTags: [...prefs.defaultTags] });
}

/** Tests only: back to the defaults. */
export function resetStore(): void {
  prefs = { ...DEFAULTS };
}

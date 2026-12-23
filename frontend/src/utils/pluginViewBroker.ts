/**
 * §81 message broker for sandboxed plugin views (client model A).
 *
 * A plugin view is one HTML file shown in `<iframe sandbox="allow-scripts">`
 * and served with a CSP that blocks every load and request (see the backend's
 * `PLUGIN_VIEW_CSP`). It has an opaque origin: no hnotes cookies, storage or
 * DOM. Its only way out is `parent.postMessage`, and this broker answers it.
 * Every request is checked against what the plugin declared:
 *
 *   ready          → hnotes replies `init` with the view's context and theme
 *   resize         { height }           — the frame's height (clamped)
 *   call           { endpoint, data }   — one of the plugin's own declared
 *                                          server endpoints; its permissions
 *                                          are enforced there
 *   getSettings                          — settings view only (never secrets)
 *   saveSettings   { settings, secrets } — settings view only
 *   openNote       { path }             — workspace-relative note path
 *   notify         { message }          — a short toast
 *
 * Messages are `{ hnotes: 1, type, id?, ... }`; requests with an `id` get
 * `{ hnotes: 1, type: 'reply', id, ok, result | error }`. A fence view also
 * gets `{ hnotes: 1, type: 'update', source }` when the fence text changes.
 * A file view (`kind: 'file'`, a file type the plugin opens) gets the file's
 * workspace path as `context.path`, and its calls carry it as `file_path`.
 */

import { isSafeNotePath } from './pluginCommands';

export type PluginViewKind = 'fence' | 'settings' | 'file';

export interface PluginViewContext {
  pluginId: string;
  /** The view's path inside the plugin (as declared). */
  view: string;
  kind: PluginViewKind;
  /** The plugin's declared server endpoints (all `call` may reach). */
  endpoints: string[];
  language?: string;
  source?: string;
  notePath?: string | null;
  /** The file a file view shows (workspace path). */
  filePath?: string;
}

export interface PluginViewDeps {
  call(endpoint: string, body: unknown): Promise<string>;
  getSettings(): Promise<{ settings: Record<string, string>; secrets_set: string[] }>;
  saveSettings(settings: Record<string, string>, secrets: Record<string, string | null>): Promise<void>;
  openNote(path: string): void;
  notify(message: string): void;
  resize(height: number): void;
  /** CSS custom properties the view can use to match the app. */
  theme(): Record<string, string>;
}

export const MIN_VIEW_HEIGHT = 40;
export const MAX_VIEW_HEIGHT = 2000;
/** Calls one view may have running at once. */
export const MAX_CONCURRENT_CALLS = 4;
/** Largest `data` a view may send in one call (as JSON). */
export const MAX_CALL_BYTES = 256 * 1024;

/** Theme tokens handed to views in `init`. */
export const VIEW_THEME_TOKENS = [
  '--color-text-primary', '--color-text-secondary', '--color-text-tertiary',
  '--color-text-link', '--color-surface-primary', '--color-surface-secondary',
  '--color-surface-hover', '--color-border-primary', '--color-border-secondary',
  '--color-primary', '--color-primary-light', '--color-danger', '--color-success',
  '--color-warning', '--color-code-background', '--color-code-text',
  '--font-sans', '--font-mono',
];

type Reply = (msg: Record<string, unknown>) => void;

interface ViewMessage {
  hnotes: 1;
  type: string;
  id?: number | string;
  [k: string]: unknown;
}

function isViewMessage(data: unknown): data is ViewMessage {
  return !!data && typeof data === 'object' && (data as ViewMessage).hnotes === 1
    && typeof (data as ViewMessage).type === 'string';
}

function isStringRecord(v: unknown, allowNull: boolean): v is Record<string, string | null> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  return Object.values(v).every((x) => typeof x === 'string' || (allowNull && x === null));
}

/** Parse a reply body as JSON when it is JSON, else hand back the text. */
function parseResult(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export interface PluginViewBroker {
  /** Handle one message the view posted. */
  handle(data: unknown): Promise<void>;
  /** Send the new fence text to a fence view. */
  update(source: string): void;
  /** Send the current theme tokens (after the app's theme changed). */
  themeChanged(): void;
}

export function createViewBroker(
  ctx: PluginViewContext,
  deps: PluginViewDeps,
  post: Reply,
): PluginViewBroker {
  let inFlight = 0;

  const reply = (id: ViewMessage['id'], ok: boolean, payload: unknown): void => {
    if (id === undefined) return;
    post({ hnotes: 1, type: 'reply', id, ok, ...(ok ? { result: payload } : { error: payload }) });
  };

  async function handle(data: unknown): Promise<void> {
    if (!isViewMessage(data)) return;
    const { type, id } = data;
    try {
      switch (type) {
        case 'ready':
          post({
            hnotes: 1,
            type: 'init',
            context: {
              kind: ctx.kind,
              plugin: ctx.pluginId,
              ...(ctx.kind === 'fence'
                ? { language: ctx.language ?? '', source: ctx.source ?? '', note_path: ctx.notePath ?? null }
                : {}),
              ...(ctx.kind === 'file' ? { path: ctx.filePath ?? '' } : {}),
              theme: deps.theme(),
            },
          });
          return;

        case 'resize': {
          const h = Number(data.height);
          if (Number.isFinite(h)) {
            deps.resize(Math.min(MAX_VIEW_HEIGHT, Math.max(MIN_VIEW_HEIGHT, Math.ceil(h))));
          }
          return;
        }

        case 'call': {
          const endpoint = data.endpoint;
          if (typeof endpoint !== 'string' || !ctx.endpoints.includes(endpoint)) {
            reply(id, false, `'${String(endpoint)}' is not one of this plugin's endpoints`);
            return;
          }
          const payload = JSON.stringify(data.data ?? null);
          if (payload.length > MAX_CALL_BYTES) {
            reply(id, false, 'request too large');
            return;
          }
          if (inFlight >= MAX_CONCURRENT_CALLS) {
            reply(id, false, 'too many calls at once');
            return;
          }
          inFlight += 1;
          try {
            const text = await deps.call(endpoint, {
              kind: 'view',
              view: ctx.view,
              ...(ctx.kind === 'fence' ? { language: ctx.language ?? '', note_path: ctx.notePath ?? null } : {}),
              ...(ctx.kind === 'file' ? { file_path: ctx.filePath ?? '' } : {}),
              data: JSON.parse(payload),
            });
            reply(id, true, parseResult(text));
          } finally {
            inFlight -= 1;
          }
          return;
        }

        case 'getSettings':
          if (ctx.kind !== 'settings') {
            reply(id, false, 'only the settings view can read settings');
            return;
          }
          reply(id, true, await deps.getSettings());
          return;

        case 'saveSettings': {
          if (ctx.kind !== 'settings') {
            reply(id, false, 'only the settings view can save settings');
            return;
          }
          const settings = data.settings ?? {};
          const secrets = data.secrets ?? {};
          if (!isStringRecord(settings, false) || !isStringRecord(secrets, true)) {
            reply(id, false, 'settings must be text values');
            return;
          }
          await deps.saveSettings(settings as Record<string, string>, secrets);
          reply(id, true, null);
          return;
        }

        case 'openNote': {
          const path = data.path;
          if (typeof path !== 'string' || !isSafeNotePath(path)) {
            reply(id, false, 'not a note path in this workspace');
            return;
          }
          deps.openNote(path);
          reply(id, true, null);
          return;
        }

        case 'notify': {
          if (typeof data.message === 'string' && data.message.trim()) {
            deps.notify(data.message.trim().slice(0, 300));
          }
          reply(id, true, null);
          return;
        }

        default:
          reply(id, false, `unknown request '${type}'`);
      }
    } catch (err) {
      reply(id, false, err instanceof Error ? err.message : 'failed');
    }
  }

  return {
    handle,
    update(source: string): void {
      if (ctx.kind === 'fence') post({ hnotes: 1, type: 'update', source });
    },
    themeChanged(): void {
      post({ hnotes: 1, type: 'theme', theme: deps.theme() });
    },
  };
}

/** The URL a view is served from (only declared views are served). */
export function pluginViewUrl(pluginId: string, view: string): string {
  const path = view.split('/').map(encodeURIComponent).join('/');
  return `/api/v1/plugins/${encodeURIComponent(pluginId)}/client/${path}`;
}

/** Current values of the theme tokens, read from the document. `dark` is
 *  whether the app looks dark right now (`isDarkNow` in the theme store). */
export function readThemeTokens(dark: boolean): Record<string, string> {
  const style = getComputedStyle(document.documentElement);
  const out: Record<string, string> = {};
  for (const token of VIEW_THEME_TOKENS) {
    const v = style.getPropertyValue(token).trim();
    if (v) out[token] = v;
  }
  out['color-scheme'] = dark ? 'dark' : 'light';
  return out;
}

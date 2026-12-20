import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createViewBroker,
  pluginViewUrl,
  MAX_CONCURRENT_CALLS,
  MAX_CALL_BYTES,
  MAX_VIEW_HEIGHT,
  MIN_VIEW_HEIGHT,
  type PluginViewContext,
  type PluginViewDeps,
} from './pluginViewBroker';

function setup(ctx: Partial<PluginViewContext> = {}) {
  const posted: Record<string, unknown>[] = [];
  const deps: PluginViewDeps = {
    call: vi.fn(async () => '{"rows":2}'),
    getSettings: vi.fn(async () => ({ settings: { db_path: 'prints' }, secrets_set: ['api_key'] })),
    saveSettings: vi.fn(async () => {}),
    openNote: vi.fn(),
    notify: vi.fn(),
    resize: vi.fn(),
    theme: () => ({ '--color-text-primary': '#111' }),
  };
  const broker = createViewBroker(
    { pluginId: 'p', view: 'v.html', kind: 'fence', endpoints: ['render'], language: 'cut', source: 'a 1', notePath: 'n.md', ...ctx },
    deps,
    (m) => posted.push(m),
  );
  const last = () => posted[posted.length - 1];
  return { broker, deps, posted, last };
}

describe('§81 plugin view broker', () => {
  let s: ReturnType<typeof setup>;
  beforeEach(() => {
    s = setup();
  });

  it('ignores anything that is not an hnotes message', async () => {
    await s.broker.handle({ type: 'ready' });
    await s.broker.handle('ready');
    await s.broker.handle(null);
    expect(s.posted).toEqual([]);
  });

  it('answers ready with the fence context and theme', async () => {
    await s.broker.handle({ hnotes: 1, type: 'ready' });
    expect(s.last()).toEqual({
      hnotes: 1,
      type: 'init',
      context: {
        kind: 'fence', plugin: 'p', language: 'cut', source: 'a 1', note_path: 'n.md',
        theme: { '--color-text-primary': '#111' },
      },
    });
    s.broker.update('a 2');
    expect(s.last()).toEqual({ hnotes: 1, type: 'update', source: 'a 2' });
  });

  it('gives a file view its path, in init and on calls, and no fence updates', async () => {
    const f = setup({ kind: 'file', language: undefined, source: undefined, notePath: undefined, filePath: 'prints/base.stl' });
    await f.broker.handle({ hnotes: 1, type: 'ready' });
    expect(f.last()).toEqual({
      hnotes: 1,
      type: 'init',
      context: { kind: 'file', plugin: 'p', path: 'prints/base.stl', theme: { '--color-text-primary': '#111' } },
    });
    await f.broker.handle({ hnotes: 1, type: 'call', id: 1, endpoint: 'render', data: { offset: 0 } });
    expect(f.deps.call).toHaveBeenCalledWith('render', {
      kind: 'view', view: 'v.html', file_path: 'prints/base.stl', data: { offset: 0 },
    });
    const before = f.posted.length;
    f.broker.update('x');
    expect(f.posted.length).toBe(before);
  });

  it('sends the theme again when it changes', () => {
    s.broker.themeChanged();
    expect(s.last()).toEqual({ hnotes: 1, type: 'theme', theme: { '--color-text-primary': '#111' } });
  });

  it('calls only declared endpoints, wrapping the data', async () => {
    await s.broker.handle({ hnotes: 1, type: 'call', id: 1, endpoint: 'render', data: { x: 1 } });
    expect(s.deps.call).toHaveBeenCalledWith('render', {
      kind: 'view', view: 'v.html', language: 'cut', note_path: 'n.md', data: { x: 1 },
    });
    expect(s.last()).toEqual({ hnotes: 1, type: 'reply', id: 1, ok: true, result: { rows: 2 } });

    await s.broker.handle({ hnotes: 1, type: 'call', id: 2, endpoint: 'settings', data: {} });
    expect(s.last()).toMatchObject({ id: 2, ok: false });
    expect(s.deps.call).toHaveBeenCalledTimes(1);
  });

  it('refuses oversized calls and too many at once', async () => {
    await s.broker.handle({ hnotes: 1, type: 'call', id: 1, endpoint: 'render', data: 'x'.repeat(MAX_CALL_BYTES) });
    expect(s.last()).toEqual({ hnotes: 1, type: 'reply', id: 1, ok: false, error: 'request too large' });

    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    s.deps.call = vi.fn(async () => { await gate; return 'ok'; });
    const running = Array.from({ length: MAX_CONCURRENT_CALLS }, (_, i) =>
      s.broker.handle({ hnotes: 1, type: 'call', id: 10 + i, endpoint: 'render' }));
    await s.broker.handle({ hnotes: 1, type: 'call', id: 99, endpoint: 'render' });
    expect(s.last()).toEqual({ hnotes: 1, type: 'reply', id: 99, ok: false, error: 'too many calls at once' });
    release();
    await Promise.all(running);
    expect(s.last()).toMatchObject({ ok: true, result: 'ok' });
  });

  it('keeps settings to the settings view, and checks their shape', async () => {
    await s.broker.handle({ hnotes: 1, type: 'getSettings', id: 1 });
    expect(s.last()).toMatchObject({ id: 1, ok: false });

    const st = setup({ kind: 'settings' });
    await st.broker.handle({ hnotes: 1, type: 'ready' });
    expect(st.last()).toEqual({ hnotes: 1, type: 'init', context: { kind: 'settings', plugin: 'p', theme: { '--color-text-primary': '#111' } } });
    await st.broker.handle({ hnotes: 1, type: 'getSettings', id: 2 });
    expect(st.last()).toMatchObject({ id: 2, ok: true, result: { settings: { db_path: 'prints' }, secrets_set: ['api_key'] } });
    await st.broker.handle({ hnotes: 1, type: 'saveSettings', id: 3, settings: { db_path: 'x' }, secrets: { api_key: null } });
    expect(st.deps.saveSettings).toHaveBeenCalledWith({ db_path: 'x' }, { api_key: null });
    await st.broker.handle({ hnotes: 1, type: 'saveSettings', id: 4, settings: { n: 5 } });
    expect(st.last()).toMatchObject({ id: 4, ok: false });
  });

  it('opens only safe note paths, clamps resize, and refuses unknown requests', async () => {
    await s.broker.handle({ hnotes: 1, type: 'openNote', id: 1, path: '../secret.md' });
    expect(s.deps.openNote).not.toHaveBeenCalled();
    await s.broker.handle({ hnotes: 1, type: 'openNote', id: 2, path: 'Inbox/a.md' });
    expect(s.deps.openNote).toHaveBeenCalledWith('Inbox/a.md');

    await s.broker.handle({ hnotes: 1, type: 'resize', height: 1e9 });
    expect(s.deps.resize).toHaveBeenLastCalledWith(MAX_VIEW_HEIGHT);
    await s.broker.handle({ hnotes: 1, type: 'resize', height: -5 });
    expect(s.deps.resize).toHaveBeenLastCalledWith(MIN_VIEW_HEIGHT);

    await s.broker.handle({ hnotes: 1, type: 'eval', id: 7 });
    expect(s.last()).toEqual({ hnotes: 1, type: 'reply', id: 7, ok: false, error: "unknown request 'eval'" });
  });

  it('builds the view URL with each segment encoded', () => {
    expect(pluginViewUrl('my-plugin', 'views/cut list.html')).toBe('/api/v1/plugins/my-plugin/client/views/cut%20list.html');
  });
});

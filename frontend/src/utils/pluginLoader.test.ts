import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PluginDetailResponse } from '@app-types/index';

const { getPlugins, getPluginDetail } = vi.hoisted(() => ({
  getPlugins: vi.fn(() => [] as unknown[]),
  getPluginDetail: vi.fn(),
}));
vi.mock('@stores/plugins.svelte', () => ({ getPlugins, loadPlugins: vi.fn(async () => {}) }));
vi.mock('@api/client', () => ({ getPluginDetail, callPluginEndpoint: vi.fn() }));

import {
  registerPluginClient,
  unloadPluginClient,
  syncPluginClients,
  getLoadedPlugins,
  isPluginLoaded,
} from './pluginLoader';
import { getPluginSlashCommands } from './slashCommandItems';
import { getPluginFence } from './pluginFenceRenderers';
import { getCommands } from '@stores/commands.svelte';

function detail(over: Partial<PluginDetailResponse> = {}): PluginDetailResponse {
  return {
    id: 'demo',
    name: 'Demo',
    version: '1.0.0',
    description: '',
    permissions: [],
    enabled: true,
    status: 'enabled',
    has_server: true,
    has_client: true,
    settings: {},
    server: { wasm: 'server.wasm', endpoints: ['cmd', 'render'] },
    client: {
      slash_commands: [{ id: 'stamp', label: 'Stamp', endpoint: 'cmd' }],
      commands: [{ id: 'sync', title: 'Demo: sync', endpoint: 'cmd' }],
      fences: [{ language: 'demo', endpoint: 'render' }],
    },
    ...over,
  };
}

describe('§81 plugin loader', () => {
  beforeEach(() => {
    for (const id of [...getLoadedPlugins().keys()]) unloadPluginClient(id);
    getPlugins.mockReset();
    getPluginDetail.mockReset();
  });

  it('registers declared slash commands, palette commands and fences', () => {
    expect(registerPluginClient(detail())).toBe(true);
    expect(getPluginSlashCommands().map((c) => c.id)).toEqual(['plugin:demo:stamp']);
    expect(getPluginSlashCommands()[0].icon).toBe('🧩');
    expect(getCommands().some((c) => c.id === 'plugin:demo:sync' && c.group === 'Demo')).toBe(true);
    expect(getPluginFence('demo')).toMatchObject({ pluginId: 'demo', endpoint: 'render', endpoints: ['cmd', 'render'] });

    unloadPluginClient('demo');
    expect(getPluginSlashCommands()).toEqual([]);
    expect(getCommands().some((c) => c.id === 'plugin:demo:sync')).toBe(false);
    expect(getPluginFence('demo')).toBeNull();
  });

  it('registers nothing for a pre-§81 install or a pre-v1 server', () => {
    expect(registerPluginClient(detail({ legacy_client: true }))).toBe(false);
    expect(registerPluginClient(detail({ legacy_server: true }))).toBe(false);
    expect(registerPluginClient(detail({ client: { js: 'client/index.js' } }))).toBe(false);
    expect(isPluginLoaded('demo')).toBe(false);
    expect(getPluginSlashCommands()).toEqual([]);
  });

  it('sync loads enabled plugins and drops ones no longer enabled', async () => {
    const summary = { id: 'demo', enabled: true, status: 'enabled', has_client: true };
    getPlugins.mockReturnValue([
      summary,
      { id: 'old', enabled: true, status: 'enabled', has_client: true, legacy_client: true },
      { id: 'old-server', enabled: true, status: 'enabled', has_client: true, legacy_server: true },
    ]);
    getPluginDetail.mockResolvedValue(detail());
    await syncPluginClients();
    expect(getPluginDetail).toHaveBeenCalledTimes(1);
    expect(isPluginLoaded('demo')).toBe(true);

    getPlugins.mockReturnValue([{ ...summary, enabled: false }]);
    await syncPluginClients();
    expect(isPluginLoaded('demo')).toBe(false);
  });
});

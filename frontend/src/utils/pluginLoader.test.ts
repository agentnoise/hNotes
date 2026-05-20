import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  unloadPluginClient,
  isPluginLoaded,
  getLoadedPlugins,
} from '@utils/pluginLoader';

vi.mock('@stores/plugins.svelte', () => ({
  getPlugins: vi.fn(() => []),
  loadPlugins: vi.fn(() => Promise.resolve()),
}));

describe('pluginLoader', () => {
  beforeEach(() => {
    const loaded = getLoadedPlugins();
    for (const [id] of loaded) {
      unloadPluginClient(id);
    }
  });

  it('starts with no loaded plugins', () => {
    expect(getLoadedPlugins().size).toBe(0);
    expect(isPluginLoaded('any')).toBe(false);
  });

  it('unloadPluginClient is a no-op for non-loaded plugin', () => {
    expect(() => unloadPluginClient('nonexistent')).not.toThrow();
  });

  it('isPluginLoaded returns false for unknown plugin', () => {
    expect(isPluginLoaded('unknown')).toBe(false);
  });
});
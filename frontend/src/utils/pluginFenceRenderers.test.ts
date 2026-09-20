import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  registerPluginFenceRenderers,
  unregisterPluginFenceRenderers,
  getPluginFenceRenderer,
} from './pluginFenceRenderers';

describe('§69 plugin fence renderers', () => {
  afterEach(() => {
    unregisterPluginFenceRenderers('p1');
    unregisterPluginFenceRenderers('p2');
  });

  it('registers and resolves a renderer by language (case-insensitive)', () => {
    const render = vi.fn();
    registerPluginFenceRenderers('p1', [{ language: 'Chart', render }]);
    expect(getPluginFenceRenderer('chart')).toBe(render);
    expect(getPluginFenceRenderer('CHART')).toBe(render);
    expect(getPluginFenceRenderer('other')).toBeNull();
  });

  it('refuses to shadow built-in languages', () => {
    const render = vi.fn();
    registerPluginFenceRenderers('p1', [
      { language: 'mermaid', render },
      { language: 'query', render },
    ]);
    expect(getPluginFenceRenderer('mermaid')).toBeNull();
    expect(getPluginFenceRenderer('query')).toBeNull();
  });

  it('unregister removes only that plugin’s renderers', () => {
    const a = vi.fn();
    const b = vi.fn();
    registerPluginFenceRenderers('p1', [{ language: 'aaa', render: a }]);
    registerPluginFenceRenderers('p2', [{ language: 'bbb', render: b }]);
    unregisterPluginFenceRenderers('p1');
    expect(getPluginFenceRenderer('aaa')).toBeNull();
    expect(getPluginFenceRenderer('bbb')).toBe(b);
  });

  it('ignores malformed defs', () => {
    // @ts-expect-error — exercising runtime guard against bad input
    registerPluginFenceRenderers('p1', [{ language: 'x' }, { render: () => {} }, null]);
    expect(getPluginFenceRenderer('x')).toBeNull();
  });

  it('last registration for a language wins', () => {
    const first = vi.fn();
    const second = vi.fn();
    registerPluginFenceRenderers('p1', [{ language: 'dup', render: first }]);
    registerPluginFenceRenderers('p2', [{ language: 'dup', render: second }]);
    expect(getPluginFenceRenderer('dup')).toBe(second);
    unregisterPluginFenceRenderers('p2');
  });
});

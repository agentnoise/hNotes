import { afterEach, describe, expect, it } from 'vitest';
import {
  registerPluginFences,
  unregisterPluginFences,
  getPluginFence,
  resetPluginFences,
  sanitizePluginHtml,
  getRenderedFence,
  rememberRenderedFence,
} from './pluginFenceRenderers';

describe('§81 plugin fences', () => {
  afterEach(() => resetPluginFences());

  it('registers endpoint and view fences by language (case-insensitive)', () => {
    registerPluginFences('p1', [
      { language: 'Chart', endpoint: 'render' },
      { language: 'cutlist', view: 'views/cut.html' },
    ], ['render']);
    expect(getPluginFence('chart')).toEqual({ pluginId: 'p1', language: 'chart', endpoint: 'render', endpoints: ['render'] });
    expect(getPluginFence('CUTLIST')?.view).toBe('views/cut.html');
    expect(getPluginFence('other')).toBeNull();
  });

  it('ignores built-in languages and fences with neither or both of endpoint/view', () => {
    registerPluginFences('p1', [
      { language: 'mermaid', endpoint: 'x' },
      { language: 'query', view: 'q.html' },
      { language: 'none' },
      { language: 'both', endpoint: 'x', view: 'b.html' },
    ]);
    for (const lang of ['mermaid', 'query', 'none', 'both']) {
      expect(getPluginFence(lang)).toBeNull();
    }
  });

  it("unregistering one plugin keeps another's fences and clears rendered output", () => {
    registerPluginFences('p1', [{ language: 'a', endpoint: 'x' }]);
    registerPluginFences('p2', [{ language: 'b', endpoint: 'y' }]);
    const a = getPluginFence('a')!;
    rememberRenderedFence(a, 'src', '<b>ok</b>');
    expect(getRenderedFence(a, 'src')).toBe('<b>ok</b>');
    unregisterPluginFences('p1');
    expect(getPluginFence('a')).toBeNull();
    expect(getPluginFence('b')?.pluginId).toBe('p2');
    expect(getRenderedFence(a, 'src')).toBeUndefined();
  });
});

describe('sanitizePluginHtml', () => {
  it('removes scripts, handlers, style sheets, frames and forms', () => {
    const out = sanitizePluginHtml(
      '<p onclick="x()">hi</p><script>alert(1)</script><style>body{display:none}</style>'
      + '<iframe src="https://evil"></iframe><form action="/x"><input name="a"></form>',
    );
    expect(out).toBe('<p>hi</p>');
  });

  it('keeps SVG drawing but drops script and outside references in it', () => {
    const out = sanitizePluginHtml(
      '<svg viewBox="0 0 10 10"><rect width="5" height="5" fill="red" onload="x()"/>'
      + '<image href="https://tracker.example/p.png"/><script>alert(1)</script></svg>',
    );
    expect(out).toContain('<rect');
    expect(out).toContain('fill="red"');
    expect(out).not.toContain('onload');
    expect(out).not.toContain('tracker.example');
    expect(out).not.toContain('script');
  });

  it('keeps only inline images, and plain links open in a new tab', () => {
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    const out = sanitizePluginHtml(
      `<img src="https://tracker.example/p.png"><img src="${png}">`
      + '<a href="https://example.com">x</a><a href="javascript:alert(1)">y</a><a href="/api/v1/notes">z</a>',
    );
    expect(out).not.toContain('tracker.example');
    expect(out).toContain(png);
    expect(out).toContain('href="https://example.com"');
    expect(out).toContain('target="_blank"');
    expect(out).toContain('rel="noopener noreferrer"');
    expect(out).not.toContain('javascript:');
    expect(out).not.toContain('/api/v1/notes');
  });

  it("doesn't change how other DOMPurify users sanitize", async () => {
    const { default: DOMPurify } = await import('dompurify');
    sanitizePluginHtml('<a href="https://example.com">x</a>');
    expect(DOMPurify.sanitize('<a href="https://example.com">x</a>')).not.toContain('target=');
  });
});

import { afterEach, describe, expect, it } from 'vitest';
import {
  registerPluginFences,
  unregisterPluginFences,
  getPluginFence,
  resetPluginFences,
  sanitizePluginHtml,
  getRenderedFence,
  rememberRenderedFence,
  RENDER_CACHE_TTL_MS,
  FENCES_STALE_EVENT,
  forgetRenderedFences,
  getPluginFenceLanguages,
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

  it('lists the registered languages, sorted, for the code block language box', () => {
    registerPluginFences('p1', [{ language: 'Cutlist', endpoint: 'x' }, { language: 'mermaid', endpoint: 'x' }]);
    registerPluginFences('p2', [{ language: 'calendar', endpoint: 'render' }]);
    expect(getPluginFenceLanguages()).toEqual(['calendar', 'cutlist']);
    unregisterPluginFences('p2');
    expect(getPluginFenceLanguages()).toEqual(['cutlist']);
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
    rememberRenderedFence(a, 'src', null, '<b>ok</b>');
    expect(getRenderedFence(a, 'src', null)).toBe('<b>ok</b>');
    unregisterPluginFences('p1');
    expect(getPluginFence('a')).toBeNull();
    expect(getPluginFence('b')?.pluginId).toBe('p2');
    expect(getRenderedFence(a, 'src', null)).toBeUndefined();
  });

  it("forgets one plugin's drawings and announces it", () => {
    registerPluginFences('p1', [{ language: 'a', endpoint: 'x' }]);
    registerPluginFences('p2', [{ language: 'b', endpoint: 'y' }]);
    const a = getPluginFence('a')!;
    const b = getPluginFence('b')!;
    rememberRenderedFence(a, 's', null, 'A');
    rememberRenderedFence(b, 's', null, 'B');
    const heard: string[] = [];
    const on = (e: Event) => heard.push((e as CustomEvent<string>).detail);
    window.addEventListener(FENCES_STALE_EVENT, on);
    forgetRenderedFences('p1');
    window.removeEventListener(FENCES_STALE_EVENT, on);
    expect(getRenderedFence(a, 's', null)).toBeUndefined();
    expect(getRenderedFence(b, 's', null)).toBe('B');
    expect(heard).toEqual(['p1']);
  });

  it('keeps a drawing per note and only for a while', () => {
    registerPluginFences('cal', [{ language: 'calendar', endpoint: 'render' }]);
    const f = getPluginFence('calendar')!;
    rememberRenderedFence(f, '', 'Journal/2026-12-19.md', '<p>19th</p>', 1000);
    expect(getRenderedFence(f, '', 'Journal/2026-12-19.md', 1000)).toBe('<p>19th</p>');
    expect(getRenderedFence(f, '', 'Journal/2026-12-20.md', 1000)).toBeUndefined();
    expect(getRenderedFence(f, '', 'Journal/2026-12-19.md', 1000 + RENDER_CACHE_TTL_MS)).toBe('<p>19th</p>');
    expect(getRenderedFence(f, '', 'Journal/2026-12-19.md', 1001 + RENDER_CACHE_TTL_MS)).toBeUndefined();
  });
});

describe('sanitizePluginHtml', () => {
  it('keeps inline styles unless they could load something', () => {
    const out = sanitizePluginHtml(
      '<div style="color:var(--color-text-primary, currentColor);opacity:0.6">a</div>'
      + '<div style="background:url(https://evil/x.png)">b</div>'
      + '<div style="background:u\\72l(https://evil)">c</div>',
    );
    expect(out).toBe(
      '<div style="color:var(--color-text-primary, currentColor);opacity:0.6">a</div><div>b</div><div>c</div>',
    );
  });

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

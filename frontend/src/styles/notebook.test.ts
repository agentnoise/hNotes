import { ICON_COLORS } from '@constants/iconGlyphs';
import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const read = (name: string): string => fs.readFileSync(path.resolve(__dirname, name), 'utf-8');

/** The custom properties set in the block that starts with `selector {`. */
function tokens(css: string, selector: string): Map<string, string> {
  const start = css.indexOf(`\n${selector} {`);
  expect(start, `${selector} block`).toBeGreaterThan(-1);
  const block = css.slice(start, css.indexOf('\n}', start));
  return new Map([...block.matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm)].map((m) => [m[1], m[2].trim()]));
}

const classic = tokens(read('theme.css'), ':root');
const notebook = read('notebook.css');

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe.each(['notebook-light', 'notebook-dark'])('%s', (theme) => {
  const t = tokens(notebook, `[data-theme="${theme}"]`);

  it('sets every token that theme.css defines, and no others', () => {
    expect([...classic.keys()].filter((k) => !t.has(k))).toEqual([]);
    expect([...t.keys()].filter((k) => !classic.has(k))).toEqual([]);
  });

  it.each([
    ['--color-text-primary', '--color-surface-primary'],
    ['--color-text-secondary', '--color-surface-primary'],
    ['--color-text-tertiary', '--color-surface-primary'],
    ['--color-text-tertiary', '--color-surface-sidebar'],
    ['--color-text-primary', '--color-surface-active'],
    ['--color-text-link', '--color-surface-primary'],
    ['--color-text-inverse', '--color-interactive'],
    ['--color-text-inverse', '--color-danger'],
    ['--color-danger', '--color-surface-primary'],
    ['--color-success', '--color-surface-primary'],
    ['--color-warning', '--color-surface-primary'],
    ['--color-text-toast', '--color-surface-toast'],
    ['--color-code-text', '--color-code-background'],
    ['--color-icon-violet', '--color-surface-sidebar'],
    ['--color-icon-blue', '--color-surface-sidebar'],
    ['--color-icon-green', '--color-surface-sidebar'],
    ['--color-icon-amber', '--color-surface-sidebar'],
    ['--color-icon-pink', '--color-surface-sidebar'],
    ['--color-icon-neutral', '--color-surface-sidebar'],
    ['--color-icon-teal', '--color-surface-sidebar'],
    ['--color-icon-indigo', '--color-surface-sidebar'],
    ['--color-icon-plum', '--color-surface-sidebar'],
    ['--color-icon-olive', '--color-surface-sidebar'],
  ])('%s is readable on %s', (fg, bg) => {
    expect(contrast(t.get(fg)!, t.get(bg)!)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('folder tabs', () => {
  it.each(['[data-layout="notebook"]', '[data-layout="notebook"][data-theme="notebook-dark"]'])('%s: white is readable on every color', (sel) => {
    const t = tokens(notebook, sel);
    for (const color of ICON_COLORS) {
      expect(contrast('#FFFFFF', t.get(`--nb-tab-${color}`)!), color).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('Notebook typefaces', () => {
  const urls = [...notebook.matchAll(/url\('([^']+)'\)/g)].map((m) => m[1]);

  it('are shipped with the app, with their licences', () => {
    expect(urls.length).toBeGreaterThan(0);
    const pub = path.resolve(__dirname, '../../public');
    for (const url of urls) {
      expect(url).toMatch(/^\/fonts\//);
      expect(fs.existsSync(path.join(pub, url)), url).toBe(true);
      expect(fs.existsSync(path.join(pub, path.dirname(url), 'OFL.txt')), `licence for ${url}`).toBe(true);
    }
  });
});

describe('Classic', () => {
  it('is out of reach of every Notebook rule', () => {
    const rules = notebook
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/@font-face\s*\{[^}]*\}/g, '')
      .matchAll(/([^{}]+)\{[^}]*\}/g);
    for (const [, selectors] of rules) {
      for (const s of selectors.split(',')) {
        expect(s.trim()).toMatch(/^\[data-(theme="notebook-(light|dark)"|layout="notebook")\]/);
      }
    }
  });
});

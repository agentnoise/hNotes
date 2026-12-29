import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

const THEME_CSS_PATH = path.resolve(__dirname, 'theme.css');
const SRC_DIR = path.resolve(__dirname, '..');

/** Recursively find all .svelte files under a directory */
function findSvelteFiles(dir: string): string[] {
  const results: string[] = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      // Skip node_modules
      if (entry.name === 'node_modules') continue;
      results.push(...findSvelteFiles(fullPath));
    } else if (entry.name.endsWith('.svelte')) {
      results.push(fullPath);
    }
  }
  return results;
}

/** Extract all --color-* and --shadow-* property names from theme.css */
function extractThemeProperties(themeContent: string): Set<string> {
  const properties = new Set<string>();
  const lines = themeContent.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('--color-') || trimmed.startsWith('--shadow-')) {
      const colonIdx = trimmed.indexOf(':');
      if (colonIdx > 0) {
        const propName = trimmed.substring(0, colonIdx).trim();
        properties.add(propName);
      }
    }
  }
  return properties;
}

/** Extract all var(--property, fallback) pairs from file content */
function extractVarFallbacks(content: string): { property: string; fallback: string }[] {
  const results: { property: string; fallback: string }[] = [];
  // Find var( and then extract property and fallback by tracking paren depth
  let i = 0;
  while (i < content.length) {
    const varIdx = content.indexOf('var(', i);
    if (varIdx === -1) break;

    // Find the comma separating property from fallback
    let pos = varIdx + 4; // skip 'var('
    // Skip whitespace
    while (pos < content.length && /\s/.test(content[pos])) pos++;
    const propertyStart = pos;
    // Find the comma (property ends at comma or closing paren)
    while (pos < content.length && content[pos] !== ',' && content[pos] !== ')') pos++;
    if (content[pos] !== ',') { i = varIdx + 1; continue; } // no fallback
    const property = content.substring(propertyStart, pos).trim();
    pos++; // skip comma

    // Skip whitespace after comma
    while (pos < content.length && /\s/.test(content[pos])) pos++;
    const fallbackStart = pos;

    // Now find the end of the var() by tracking paren depth
    let depth = 1; // we're inside var(
    while (pos < content.length && depth > 0) {
      if (content[pos] === '(') {
        depth++;
      } else if (content[pos] === ')') {
        depth--;
      }
      pos++;
    }
    // pos is now one past the closing paren of var()
    // The fallback is everything from fallbackStart to the character before the closing ')' of var()
    const fallback = content.substring(fallbackStart, pos - 1).trim();
    results.push({ property, fallback });
    i = pos;
  }
  return results;
}

// ============================================================
// Color math helpers — used by the semantic theme parity tests.
// Kept in the test file because they're only used here.
// ============================================================

type RGBA = { r: number; g: number; b: number; a: number };

/** Parse a CSS color literal — hex (3/6/8 char) or rgb/rgba(...) — into RGBA.
 *  Returns null for unparseable values (e.g. named colors, hsl, var()). */
function parseColor(value: string): RGBA | null {
  const trimmed = value.trim().toLowerCase();

  const hex = trimmed.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/);
  if (hex) {
    let h = hex[1];
    if (h.length === 3) {
      h = h.split('').map((c) => c + c).join('');
    }
    const r = parseInt(h.substring(0, 2), 16);
    const g = parseInt(h.substring(2, 4), 16);
    const b = parseInt(h.substring(4, 6), 16);
    const a = h.length === 8 ? parseInt(h.substring(6, 8), 16) / 255 : 1;
    return { r, g, b, a };
  }

  const rgba = trimmed.match(
    /^rgba?\s*\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/,
  );
  if (rgba) {
    return {
      r: parseInt(rgba[1], 10),
      g: parseInt(rgba[2], 10),
      b: parseInt(rgba[3], 10),
      a: rgba[4] !== undefined ? parseFloat(rgba[4]) : 1,
    };
  }

  return null;
}

/** sRGB-encoded channel (0-255) -> linear-light value (0-1). WCAG 2.x formula. */
function sRGBToLinear(channel: number): number {
  const s = channel / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/** WCAG 2.x relative luminance. 0 = pure black, 1 = pure white. */
function relativeLuminance(c: RGBA): number {
  return (
    0.2126 * sRGBToLinear(c.r) +
    0.7152 * sRGBToLinear(c.g) +
    0.0722 * sRGBToLinear(c.b)
  );
}

/** WCAG 2.x contrast ratio. Range is [1, 21]. AA=4.5 for normal text. */
function contrastRatio(c1: RGBA, c2: RGBA): number {
  const l1 = relativeLuminance(c1);
  const l2 = relativeLuminance(c2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/** Alpha-composite a foreground over an opaque background.
 *  Used to evaluate `rgba(0,0,0,0.05)` style tokens against their host
 *  surface before computing contrast. */
function flattenAlpha(fg: RGBA, bg: RGBA): RGBA {
  if (fg.a >= 1) return { ...fg, a: 1 };
  const a = fg.a;
  return {
    r: Math.round(fg.r * a + bg.r * (1 - a)),
    g: Math.round(fg.g * a + bg.g * (1 - a)),
    b: Math.round(fg.b * a + bg.b * (1 - a)),
    a: 1,
  };
}

/** Extract `--*: value;` declarations from a single CSS rule block. The block
 *  is identified by `selector` and must not contain nested braces (the case
 *  for our top-level theme blocks). Trailing inline `/* ... *\/` comments
 *  on declaration lines are stripped. */
function extractValuesForSelector(
  content: string,
  selector: string,
): Map<string, string> {
  const result = new Map<string, string>();
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`${escaped}\\s*\\{([^}]+)\\}`, 's');
  const m = content.match(re);
  if (!m) return result;
  for (const line of m[1].split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('--')) continue;
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx <= 0) continue;
    const propName = trimmed.substring(0, colonIdx).trim();
    const value = trimmed
      .substring(colonIdx + 1)
      .replace(/;.*$/, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .trim();
    result.set(propName, value);
  }
  return result;
}

/** Extract all var(--*) references from a file */
function extractVarReferences(content: string): string[] {
  const refs: string[] = [];
  const pattern = /var\(\s*(--[a-zA-Z0-9-]+)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(content)) !== null) {
    refs.push(match[1]);
  }
  return refs;
}

describe('Theme CSS Custom Properties', () => {
  it('theme.css file exists and is non-empty', () => {
    expect(fs.existsSync(THEME_CSS_PATH)).toBe(true);
    const content = fs.readFileSync(THEME_CSS_PATH, 'utf-8');
    expect(content.length).toBeGreaterThan(0);
  });

  it('theme.css defines all required property groups', () => {
    const content = fs.readFileSync(THEME_CSS_PATH, 'utf-8');
    const properties = extractThemeProperties(content);

    const requiredPrefixes = [
      '--color-surface-',
      '--color-text-',
      '--color-border-',
      '--color-primary-',
      '--color-danger-',
      '--color-success-',
      '--color-warning-',
    ];

    for (const prefix of requiredPrefixes) {
      const hasGroup = Array.from(properties).some((p) => p.startsWith(prefix));
      expect(hasGroup, 'Missing property group starting with ' + prefix).toBe(true);
    }
  });

  it('theme.css defines :root and all built-in theme selectors', () => {
    const content = fs.readFileSync(THEME_CSS_PATH, 'utf-8');
    expect(content).toContain(':root {');
    expect(content).toContain('[data-theme="dark"] {');
    expect(content).toContain('[data-theme="peaches"] {');
    expect(content).toContain('[data-theme="midnight-mint"] {');
    expect(content).toContain('[data-theme="ancient-bronze"] {');
    expect(content).toContain('[data-theme="concrete-mahogany"] {');
    expect(content).toContain('[data-theme="almanac-day"] {');
    expect(content).toContain('[data-theme="almanac-night"] {');
  });

  it('dark theme overrides all properties from light theme', () => {
    const content = fs.readFileSync(THEME_CSS_PATH, 'utf-8');

    const lightMatch = content.match(/:root\s*\{([^}]+)\}/s);
    expect(lightMatch).not.toBeNull();
    const lightBlock = lightMatch![1];
    const lightProperties = new Set<string>();
    for (const line of lightBlock.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('--')) {
        const colonIdx = trimmed.indexOf(':');
        if (colonIdx > 0) {
          lightProperties.add(trimmed.substring(0, colonIdx).trim());
        }
      }
    }

    // Extract properties from [data-theme="dark"] block
    const darkMatch = content.match(/\[data-theme="dark"\]\s*\{([^}]+)\}/s);
    expect(darkMatch).not.toBeNull();
    const darkBlock = darkMatch![1];
    const darkProperties = new Set<string>();
    for (const line of darkBlock.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('--')) {
        const colonIdx = trimmed.indexOf(':');
        if (colonIdx > 0) {
          darkProperties.add(trimmed.substring(0, colonIdx).trim());
        }
      }
    }

    // Every property in light theme must have a dark override
    const missingDarkOverrides: string[] = [];
    for (const prop of lightProperties) {
      if (!darkProperties.has(prop)) {
        missingDarkOverrides.push(prop);
      }
    }
    if (missingDarkOverrides.length > 0) {
      expect.fail(
        'Dark theme is missing overrides for these light theme properties:\n  ' +
        missingDarkOverrides.join(', ')
      );
    }
  });
  it('peaches theme overrides all properties from light theme', () => {
    const content = fs.readFileSync(THEME_CSS_PATH, 'utf-8');

    const lightMatch = content.match(/:root\s*\{([^}]+)\}/s);
    expect(lightMatch).not.toBeNull();
    const lightBlock = lightMatch![1];
    const lightProperties = new Set<string>();
    for (const line of lightBlock.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('--')) {
        const colonIdx = trimmed.indexOf(':');
        if (colonIdx > 0) {
          lightProperties.add(trimmed.substring(0, colonIdx).trim());
        }
      }
    }

    const peachesMatch = content.match(/\[data-theme="peaches"\]\s*\{([^}]+)\}/s);
    expect(peachesMatch).not.toBeNull();
    const peachesBlock = peachesMatch![1];
    const peachesProperties = new Set<string>();
    for (const line of peachesBlock.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('--')) {
        const colonIdx = trimmed.indexOf(':');
        if (colonIdx > 0) {
          peachesProperties.add(trimmed.substring(0, colonIdx).trim());
        }
      }
    }

    const missingPeachesOverrides: string[] = [];
    for (const prop of lightProperties) {
      if (!peachesProperties.has(prop)) {
        missingPeachesOverrides.push(prop);
      }
    }
    if (missingPeachesOverrides.length > 0) {
      expect.fail(
        'Peaches theme is missing overrides for these light theme properties:\n  ' +
        missingPeachesOverrides.join(', ')
      );
    }
  });

  it('midnight-mint theme overrides all properties from light theme', () => {
    const content = fs.readFileSync(THEME_CSS_PATH, 'utf-8');

    const lightMatch = content.match(/:root\s*\{([^}]+)\}/s);
    expect(lightMatch).not.toBeNull();
    const lightBlock = lightMatch![1];
    const lightProperties = new Set<string>();
    for (const line of lightBlock.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('--')) {
        const colonIdx = trimmed.indexOf(':');
        if (colonIdx > 0) {
          lightProperties.add(trimmed.substring(0, colonIdx).trim());
        }
      }
    }

    const mmMatch = content.match(/\[data-theme="midnight-mint"\]\s*\{([^}]+)\}/s);
    expect(mmMatch).not.toBeNull();
    const mmBlock = mmMatch![1];
    const mmProperties = new Set<string>();
    for (const line of mmBlock.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('--')) {
        const colonIdx = trimmed.indexOf(':');
        if (colonIdx > 0) {
          mmProperties.add(trimmed.substring(0, colonIdx).trim());
        }
      }
    }

    const missingOverrides: string[] = [];
    for (const prop of lightProperties) {
      if (!mmProperties.has(prop)) {
        missingOverrides.push(prop);
      }
    }
    if (missingOverrides.length > 0) {
      expect.fail(
        'Midnight Mint theme is missing overrides for these light theme properties:\n  ' +
        missingOverrides.join(', ')
      );
    }
  });

  it('ancient-bronze theme overrides all properties from light theme', () => {
    const content = fs.readFileSync(THEME_CSS_PATH, 'utf-8');

    const lightMatch = content.match(/:root\s*\{([^}]+)\}/s);
    expect(lightMatch).not.toBeNull();
    const lightBlock = lightMatch![1];
    const lightProperties = new Set<string>();
    for (const line of lightBlock.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('--')) {
        const colonIdx = trimmed.indexOf(':');
        if (colonIdx > 0) {
          lightProperties.add(trimmed.substring(0, colonIdx).trim());
        }
      }
    }

    const abMatch = content.match(/\[data-theme="ancient-bronze"\]\s*\{([^}]+)\}/s);
    expect(abMatch).not.toBeNull();
    const abBlock = abMatch![1];
    const abProperties = new Set<string>();
    for (const line of abBlock.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('--')) {
        const colonIdx = trimmed.indexOf(':');
        if (colonIdx > 0) {
          abProperties.add(trimmed.substring(0, colonIdx).trim());
        }
      }
    }

    const missingOverrides: string[] = [];
    for (const prop of lightProperties) {
      if (!abProperties.has(prop)) {
        missingOverrides.push(prop);
      }
    }
    if (missingOverrides.length > 0) {
      expect.fail(
        'Ancient Bronze theme is missing overrides for these light theme properties:\n  ' +
        missingOverrides.join(', ')
      );
    }
  });

  it('concrete-mahogany theme overrides all properties from light theme', () => {
    const content = fs.readFileSync(THEME_CSS_PATH, 'utf-8');

    const lightMatch = content.match(/:root\s*\{([^}]+)\}/s);
    expect(lightMatch).not.toBeNull();
    const lightBlock = lightMatch![1];
    const lightProperties = new Set<string>();
    for (const line of lightBlock.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('--')) {
        const colonIdx = trimmed.indexOf(':');
        if (colonIdx > 0) {
          lightProperties.add(trimmed.substring(0, colonIdx).trim());
        }
      }
    }

    const cmMatch = content.match(/\[data-theme="concrete-mahogany"\]\s*\{([^}]+)\}/s);
    expect(cmMatch).not.toBeNull();
    const cmBlock = cmMatch![1];
    const cmProperties = new Set<string>();
    for (const line of cmBlock.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('--')) {
        const colonIdx = trimmed.indexOf(':');
        if (colonIdx > 0) {
          cmProperties.add(trimmed.substring(0, colonIdx).trim());
        }
      }
    }

    const missingOverrides: string[] = [];
    for (const prop of lightProperties) {
      if (!cmProperties.has(prop)) {
        missingOverrides.push(prop);
      }
    }
    if (missingOverrides.length > 0) {
      expect.fail(
        'Concrete & Mahogany theme is missing overrides for these light theme properties:\n  ' +
        missingOverrides.join(', ')
      );
    }
  });

  it('almanac-day theme overrides all properties from light theme', () => {
    const content = fs.readFileSync(THEME_CSS_PATH, 'utf-8');

    const lightMatch = content.match(/:root\s*\{([^}]+)\}/s);
    expect(lightMatch).not.toBeNull();
    const lightBlock = lightMatch![1];
    const lightProperties = new Set<string>();
    for (const line of lightBlock.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('--')) {
        const colonIdx = trimmed.indexOf(':');
        if (colonIdx > 0) {
          lightProperties.add(trimmed.substring(0, colonIdx).trim());
        }
      }
    }

    const adMatch = content.match(/\[data-theme="almanac-day"\]\s*\{([^}]+)\}/s);
    expect(adMatch).not.toBeNull();
    const adBlock = adMatch![1];
    const adProperties = new Set<string>();
    for (const line of adBlock.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('--')) {
        const colonIdx = trimmed.indexOf(':');
        if (colonIdx > 0) {
          adProperties.add(trimmed.substring(0, colonIdx).trim());
        }
      }
    }

    const missingOverrides: string[] = [];
    for (const prop of lightProperties) {
      if (!adProperties.has(prop)) {
        missingOverrides.push(prop);
      }
    }
    if (missingOverrides.length > 0) {
      expect.fail(
        'Almanac Day theme is missing overrides for these light theme properties:\n  ' +
        missingOverrides.join(', ')
      );
    }
  });

  it('almanac-night theme overrides all properties from light theme', () => {
    const content = fs.readFileSync(THEME_CSS_PATH, 'utf-8');

    const lightMatch = content.match(/:root\s*\{([^}]+)\}/s);
    expect(lightMatch).not.toBeNull();
    const lightBlock = lightMatch![1];
    const lightProperties = new Set<string>();
    for (const line of lightBlock.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('--')) {
        const colonIdx = trimmed.indexOf(':');
        if (colonIdx > 0) {
          lightProperties.add(trimmed.substring(0, colonIdx).trim());
        }
      }
    }

    const anMatch = content.match(/\[data-theme="almanac-night"\]\s*\{([^}]+)\}/s);
    expect(anMatch).not.toBeNull();
    const anBlock = anMatch![1];
    const anProperties = new Set<string>();
    for (const line of anBlock.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('--')) {
        const colonIdx = trimmed.indexOf(':');
        if (colonIdx > 0) {
          anProperties.add(trimmed.substring(0, colonIdx).trim());
        }
      }
    }

    const missingOverrides: string[] = [];
    for (const prop of lightProperties) {
      if (!anProperties.has(prop)) {
        missingOverrides.push(prop);
      }
    }
    if (missingOverrides.length > 0) {
      expect.fail(
        'Almanac Night theme is missing overrides for these light theme properties:\n  ' +
        missingOverrides.join(', ')
      );
    }
  });

  it('every var(--color-*) and var(--shadow-*) reference in .svelte components is defined in theme.css', () => {
    const themeContent = fs.readFileSync(THEME_CSS_PATH, 'utf-8');
    const themeProperties = extractThemeProperties(themeContent);

    const svelteFiles = findSvelteFiles(SRC_DIR);
    expect(svelteFiles.length).toBeGreaterThan(0);

    const undefinedRefs: { file: string; property: string }[] = [];

    for (const filePath of svelteFiles) {
      const content = fs.readFileSync(filePath, 'utf-8');
      const refs = extractVarReferences(content);
      const relPath = path.relative(SRC_DIR, filePath);

      for (const ref of refs) {
        if (!ref.startsWith('--color-') && !ref.startsWith('--shadow-')) {
          continue;
        }
        if (!themeProperties.has(ref)) {
          undefinedRefs.push({ file: relPath, property: ref });
        }
      }
    }

    if (undefinedRefs.length > 0) {
      const details = undefinedRefs
        .map((r) => '  ' + r.file + ': var(' + r.property + ')')
        .join('\n');
      expect.fail('Found var() references not defined in theme.css:\n' + details);
    }
  });

  it('theme.css defines at least 40 unique CSS custom properties', () => {
    const content = fs.readFileSync(THEME_CSS_PATH, 'utf-8');
    const properties = extractThemeProperties(content);
    expect(properties.size).toBeGreaterThanOrEqual(40);
  });

  it('no hardcoded hex colors remain in .svelte component style sections', () => {
    const svelteFiles = findSvelteFiles(SRC_DIR);
    const violations: { file: string; line: string }[] = [];

    for (const filePath of svelteFiles) {
      const content = fs.readFileSync(filePath, 'utf-8');
      const relPath = path.relative(SRC_DIR, filePath);

      // Extract the <style> section
      const styleMatch = content.match(/<style>[\s\S]*?<\/style>/);
      if (!styleMatch) continue;

      const styleContent = styleMatch[0];
      const styleLines = styleContent.split('\n');

      for (const line of styleLines) {
        const trimmed = line.trim();
        // Skip comments and var() references (fallbacks are ok)
        if (trimmed.startsWith('/*') || trimmed.includes('var(')) continue;
        // Skip CSS property declarations that are not color-related
        if (!trimmed.match(/(?:color|background|border|shadow|outline|box-shadow)\s*:/)) continue;
        // Check for hardcoded hex colors
        const hexMatch = trimmed.match(/#[0-9a-fA-F]{3,8}\b/);
        if (hexMatch) {
          violations.push({ file: relPath, line: trimmed });
        }
      }
    }

    if (violations.length > 0) {
      const details = violations
        .map((v) => '  ' + v.file + ': ' + v.line)
        .join('\n');
      expect.fail('Found hardcoded hex colors in component styles:\n' + details);
    }
  });

  it('no inline fallbacks on var(--color-*) or var(--shadow-*) refs in components', () => {
    // Pattern 14 (cr_summary). Color and shadow tokens are owned by
    // theme.css; an inline fallback (`var(--color-x, #abc)`) duplicates a
    // value that the theme is supposed to own and rots when the theme
    // moves. Other token families (--border-radius-*, --z-index-*,
    // --font-*, --modal-*) are not part of this rule — they don't change
    // per theme and a default is useful while the design system is in
    // flux.
    const svelteFiles = findSvelteFiles(SRC_DIR);
    expect(svelteFiles.length).toBeGreaterThan(0);

    const violations: { file: string; property: string; fallback: string }[] = [];

    for (const filePath of svelteFiles) {
      const content = fs.readFileSync(filePath, 'utf-8');
      const relPath = path.relative(SRC_DIR, filePath);
      const fallbacks = extractVarFallbacks(content);

      for (const { property, fallback } of fallbacks) {
        if (property.startsWith('--color-') || property.startsWith('--shadow-')) {
          violations.push({ file: relPath, property, fallback });
        }
      }
    }

    if (violations.length > 0) {
      const details = violations
        .map((v) => `  ${v.file}: var(${v.property}, ${v.fallback}) — drop the fallback, use var(${v.property})`)
        .join('\n');
      expect.fail(
        `Found inline color/shadow fallbacks in .svelte components (theme.css owns these values):\n${details}`,
      );
    }
  });
});

// ============================================================
// Color helper unit tests — sanity-check the math the semantic
// parity tests depend on. If these regress, the theme assertions
// downstream are meaningless.
// ============================================================

describe('Color math helpers', () => {
  describe('parseColor', () => {
    it('parses 6-digit hex', () => {
      expect(parseColor('#ffffff')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
      expect(parseColor('#000000')).toEqual({ r: 0, g: 0, b: 0, a: 1 });
      expect(parseColor('#ff8040')).toEqual({ r: 255, g: 128, b: 64, a: 1 });
    });

    it('parses 3-digit hex by doubling each nibble', () => {
      expect(parseColor('#abc')).toEqual({ r: 0xaa, g: 0xbb, b: 0xcc, a: 1 });
      expect(parseColor('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    });

    it('parses 8-digit hex with alpha', () => {
      expect(parseColor('#ffffff80')).toEqual({
        r: 255,
        g: 255,
        b: 255,
        a: 128 / 255,
      });
    });

    it('parses rgb()', () => {
      expect(parseColor('rgb(255, 128, 64)')).toEqual({
        r: 255,
        g: 128,
        b: 64,
        a: 1,
      });
    });

    it('parses rgba()', () => {
      const c = parseColor('rgba(0, 0, 0, 0.5)');
      expect(c).not.toBeNull();
      expect(c!.r).toBe(0);
      expect(c!.a).toBeCloseTo(0.5, 5);
    });

    it('is case-insensitive on hex', () => {
      expect(parseColor('#ABCDEF')).toEqual(parseColor('#abcdef'));
    });

    it('returns null for named colors and unsupported syntaxes', () => {
      expect(parseColor('red')).toBeNull();
      expect(parseColor('hsl(120, 50%, 50%)')).toBeNull();
      expect(parseColor('var(--something)')).toBeNull();
    });
  });

  describe('relativeLuminance', () => {
    it('pure white = 1', () => {
      expect(relativeLuminance({ r: 255, g: 255, b: 255, a: 1 })).toBeCloseTo(1, 5);
    });

    it('pure black = 0', () => {
      expect(relativeLuminance({ r: 0, g: 0, b: 0, a: 1 })).toBeCloseTo(0, 5);
    });

    it('mid gray is near 0.21', () => {
      // #808080 — standard sRGB middle gray, WCAG luminance ≈ 0.2159
      const l = relativeLuminance({ r: 128, g: 128, b: 128, a: 1 });
      expect(l).toBeGreaterThan(0.2);
      expect(l).toBeLessThan(0.25);
    });
  });

  describe('contrastRatio', () => {
    it('black on white = 21', () => {
      const black = { r: 0, g: 0, b: 0, a: 1 };
      const white = { r: 255, g: 255, b: 255, a: 1 };
      expect(contrastRatio(black, white)).toBeCloseTo(21, 1);
    });

    it('same color = 1', () => {
      const c = { r: 100, g: 100, b: 100, a: 1 };
      expect(contrastRatio(c, c)).toBeCloseTo(1, 5);
    });

    it('order-independent', () => {
      const a = { r: 50, g: 50, b: 50, a: 1 };
      const b = { r: 200, g: 200, b: 200, a: 1 };
      expect(contrastRatio(a, b)).toBeCloseTo(contrastRatio(b, a), 5);
    });
  });

  describe('flattenAlpha', () => {
    it('returns fg unchanged when fully opaque', () => {
      const fg = { r: 10, g: 20, b: 30, a: 1 };
      const bg = { r: 255, g: 255, b: 255, a: 1 };
      expect(flattenAlpha(fg, bg)).toEqual({ r: 10, g: 20, b: 30, a: 1 });
    });

    it('returns bg when fg is fully transparent', () => {
      const fg = { r: 10, g: 20, b: 30, a: 0 };
      const bg = { r: 200, g: 100, b: 50, a: 1 };
      expect(flattenAlpha(fg, bg)).toEqual({ r: 200, g: 100, b: 50, a: 1 });
    });

    it('blends 50% black over white to mid gray', () => {
      const fg = { r: 0, g: 0, b: 0, a: 0.5 };
      const bg = { r: 255, g: 255, b: 255, a: 1 };
      const out = flattenAlpha(fg, bg);
      expect(out.r).toBe(128);
      expect(out.g).toBe(128);
      expect(out.b).toBe(128);
      expect(out.a).toBe(1);
    });
  });
});

// ============================================================
// Semantic theme parity — catches "broken" themes that pass the
// structural override test but render unreadably (e.g. white text
// on a white surface). For each built-in theme:
//
//   1. The primary surface luminance matches the theme's
//      light/dark classification (light themes must be light,
//      dark themes must be dark).
//   2. Primary text on the primary surface meets WCAG AA contrast
//      (4.5:1) — the table-stakes legibility floor.
//   3. Secondary text on the primary surface meets the looser
//      3:1 WCAG AA-Large bar (secondary text is typically smaller
//      but still must be perceptible).
// ============================================================

type ThemeKind = 'light' | 'dark';
const BUILT_IN_THEMES: { selector: string; name: string; kind: ThemeKind }[] = [
  { selector: ':root', name: 'light', kind: 'light' },
  { selector: '[data-theme="dark"]', name: 'dark', kind: 'dark' },
  { selector: '[data-theme="peaches"]', name: 'peaches', kind: 'light' },
  { selector: '[data-theme="midnight-mint"]', name: 'midnight-mint', kind: 'dark' },
  { selector: '[data-theme="ancient-bronze"]', name: 'ancient-bronze', kind: 'dark' },
  { selector: '[data-theme="concrete-mahogany"]', name: 'concrete-mahogany', kind: 'light' },
  { selector: '[data-theme="almanac-day"]', name: 'almanac-day', kind: 'light' },
  { selector: '[data-theme="almanac-night"]', name: 'almanac-night', kind: 'dark' },
];

const WCAG_AA_NORMAL = 4.5;
const WCAG_AA_LARGE = 3.0;
const LIGHT_SURFACE_MIN_LUMINANCE = 0.5;
const DARK_SURFACE_MAX_LUMINANCE = 0.2;

describe('Theme semantic parity', () => {
  for (const theme of BUILT_IN_THEMES) {
    describe(theme.name, () => {
      const content = fs.readFileSync(THEME_CSS_PATH, 'utf-8');
      const values = extractValuesForSelector(content, theme.selector);
      const surface = parseColor(values.get('--color-surface-primary') ?? '');
      const textPrimary = parseColor(values.get('--color-text-primary') ?? '');
      const textSecondary = parseColor(values.get('--color-text-secondary') ?? '');

      it('defines a parseable --color-surface-primary', () => {
        expect(
          surface,
          `Could not parse ${theme.name} --color-surface-primary = ${values.get('--color-surface-primary')}`,
        ).not.toBeNull();
      });

      it('defines a parseable --color-text-primary', () => {
        expect(textPrimary).not.toBeNull();
      });

      it('defines a parseable --color-text-secondary', () => {
        expect(textSecondary).not.toBeNull();
      });

      it(`surface-primary luminance matches '${theme.kind}' classification`, () => {
        expect(surface).not.toBeNull();
        const lum = relativeLuminance(surface!);
        if (theme.kind === 'light') {
          expect(
            lum,
            `${theme.name} is classified light but its surface luminance is ${lum.toFixed(3)}`,
          ).toBeGreaterThan(LIGHT_SURFACE_MIN_LUMINANCE);
        } else {
          expect(
            lum,
            `${theme.name} is classified dark but its surface luminance is ${lum.toFixed(3)}`,
          ).toBeLessThan(DARK_SURFACE_MAX_LUMINANCE);
        }
      });

      it('text-primary meets WCAG AA contrast against surface-primary', () => {
        expect(surface).not.toBeNull();
        expect(textPrimary).not.toBeNull();
        const flat = flattenAlpha(textPrimary!, surface!);
        const ratio = contrastRatio(flat, surface!);
        expect(
          ratio,
          `${theme.name}: text-primary on surface-primary contrast = ${ratio.toFixed(2)}, need ≥ ${WCAG_AA_NORMAL}`,
        ).toBeGreaterThanOrEqual(WCAG_AA_NORMAL);
      });

      // Code blocks have their own surface; the default light theme once paired
      // a dark code background with dark code text (1.05:1, unreadable).
      it('code-text meets WCAG AA contrast against code-background', () => {
        const codeBg = parseColor(values.get('--color-code-background') ?? '');
        const codeText = parseColor(values.get('--color-code-text') ?? '');
        expect(codeBg).not.toBeNull();
        expect(codeText).not.toBeNull();
        const ratio = contrastRatio(flattenAlpha(codeText!, codeBg!), codeBg!);
        expect(
          ratio,
          `${theme.name}: code-text on code-background contrast = ${ratio.toFixed(2)}, need ≥ ${WCAG_AA_NORMAL}`,
        ).toBeGreaterThanOrEqual(WCAG_AA_NORMAL);
      });

      it('text-secondary meets WCAG AA-Large contrast against surface-primary', () => {
        expect(surface).not.toBeNull();
        expect(textSecondary).not.toBeNull();
        const flat = flattenAlpha(textSecondary!, surface!);
        const ratio = contrastRatio(flat, surface!);
        expect(
          ratio,
          `${theme.name}: text-secondary on surface-primary contrast = ${ratio.toFixed(2)}, need ≥ ${WCAG_AA_LARGE}`,
        ).toBeGreaterThanOrEqual(WCAG_AA_LARGE);
      });
    });
  }

  it('each pair of themes is meaningfully distinct', () => {
    // Guards against "I copy-pasted dark and only changed the name" style
    // bugs: any two themes must disagree on at least 25% of their shared
    // tokens.
    const content = fs.readFileSync(THEME_CSS_PATH, 'utf-8');
    const themeValues = BUILT_IN_THEMES.map((t) => ({
      name: t.name,
      values: extractValuesForSelector(content, t.selector),
    }));
    const violations: string[] = [];
    for (let i = 0; i < themeValues.length; i++) {
      for (let j = i + 1; j < themeValues.length; j++) {
        const a = themeValues[i];
        const b = themeValues[j];
        const shared = Array.from(a.values.keys()).filter((k) => b.values.has(k));
        if (shared.length === 0) continue;
        const differing = shared.filter(
          (k) => a.values.get(k) !== b.values.get(k),
        );
        const ratio = differing.length / shared.length;
        if (ratio < 0.25) {
          violations.push(
            `${a.name} vs ${b.name}: only ${(ratio * 100).toFixed(0)}% of shared tokens differ`,
          );
        }
      }
    }
    if (violations.length > 0) {
      expect.fail('Themes are not meaningfully distinct:\n  ' + violations.join('\n  '));
    }
  });
});

describe('Contrast of small grey text', () => {
  const luminance = (hex: string): number => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const v = parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string): number => {
    const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
    return (light + 0.05) / (dark + 0.05);
  };

  const css = fs.readFileSync(THEME_CSS_PATH, 'utf-8');
  const themes = [...css.matchAll(/^(:root|\[data-theme="[^"]+"\]) \{([\s\S]*?)^\}/gm)]
    .map(([, name, body]) => ({
      name,
      color: (token: string) => body.match(new RegExp(`--color-${token}:\\s*(#[0-9a-fA-F]{6});`))?.[1] ?? '',
    }))
    .filter((t) => t.color('text-tertiary'));

  it('finds the themes', () => {
    expect(themes.length).toBeGreaterThanOrEqual(8);
  });

  it.each(themes)('is enough to read in $name (WCAG AA)', ({ color }) => {
    for (const text of ['text-secondary', 'text-tertiary', 'text-placeholder', 'db-empty-text']) {
      for (const surface of ['surface-primary', 'surface-secondary', 'surface-sidebar']) {
        expect(contrast(color(text), color(surface)), `${text} on ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

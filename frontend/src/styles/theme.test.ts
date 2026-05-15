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

/** Extract all --color-* property definitions with their values from theme.css :root block */
function extractThemePropertyValues(themeContent: string): Map<string, string> {
  const propValues = new Map<string, string>();
  // Match the first :root { ... } block (fallback values)
  const rootMatch = themeContent.match(/:root\s*\{([^}]+)\}/s);
  if (!rootMatch) return propValues;
  const rootBlock = rootMatch[1];
  const lines = rootBlock.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('--color-')) {
      const colonIdx = trimmed.indexOf(':');
      if (colonIdx > 0) {
        const propName = trimmed.substring(0, colonIdx).trim();
        const value = trimmed.substring(colonIdx + 1).replace(/;.*$/, '').trim();
        propValues.set(propName, value);
      }
    }
  }
  return propValues;
}

/** Normalize CSS color value for comparison (expand shorthand hex, normalize whitespace) */
function normalizeCssValue(value: string): string {
  let normalized = value.trim();
  // Expand 3-digit hex to 6-digit: #abc → #aabbcc
  normalized = normalized.replace(/^#([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])$/, (_, r, g, b) => {
    return '#' + r + r + g + g + b + b;
  });
  // Normalize whitespace in rgba() values: remove spaces around commas
  normalized = normalized.replace(/rgba\(\s*/g, 'rgba(');
  normalized = normalized.replace(/\s*,\s*/g, ', ');
  normalized = normalized.replace(/\s*\)\s*$/g, ')');
  return normalized.toLowerCase();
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

  it('fallback values in var() calls match theme.css definitions', () => {
    const themeContent = fs.readFileSync(THEME_CSS_PATH, 'utf-8');
    const themeValues = extractThemePropertyValues(themeContent);

    const svelteFiles = findSvelteFiles(SRC_DIR);
    expect(svelteFiles.length).toBeGreaterThan(0);

    const mismatches: { file: string; property: string; fallback: string; expected: string }[] = [];

    for (const filePath of svelteFiles) {
      const content = fs.readFileSync(filePath, 'utf-8');
      const relPath = path.relative(SRC_DIR, filePath);
      const fallbacks = extractVarFallbacks(content);

      for (const { property, fallback } of fallbacks) {
        // Only check --color-* properties that are defined in theme.css
        if (!property.startsWith('--color-')) continue;
        const expectedValue = themeValues.get(property);
        if (!expectedValue) continue;

        const normalizedFallback = normalizeCssValue(fallback);
        const normalizedExpected = normalizeCssValue(expectedValue);

        if (normalizedFallback !== normalizedExpected) {
          mismatches.push({
            file: relPath,
            property,
            fallback,
            expected: expectedValue,
          });
        }
      }
    }

    if (mismatches.length > 0) {
      const details = mismatches
        .map(
          (m) =>
            '  ' + m.file + ': var(' + m.property + ', ' + m.fallback + ') should be var(' + m.property + ', ' + m.expected + ')'
        )
        .join('\n');
      expect.fail('Fallback values do not match theme.css definitions:\n' + details);
    }
  });
});

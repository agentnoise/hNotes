/** Theme property definition with human-readable label, category, and default light/dark values */
export interface ThemePropertyDef {
  name: string;
  label: string;
  category: string;
  light: string;
  dark: string;
}

/**
 * Complete list of CSS custom properties used across the hnotes frontend.
 * Extracted from src/styles/theme.css — keep in sync when adding properties.
 */
export const THEME_PROPERTIES: ThemePropertyDef[] = [
  { name: '--color-border-active', label: 'Border Active', category: 'Borders', light: '#bfdbfe', dark: '#312e81' },
  { name: '--color-border-danger', label: 'Border Danger', category: 'Borders', light: '#fca5a5', dark: '#7f1d1d' },
  { name: '--color-border-disabled', label: 'Border Disabled', category: 'Borders', light: '#9ca3af', dark: '#6b7280' },
  { name: '--color-border-focus', label: 'Border Focus', category: 'Borders', light: '#3b82f6', dark: '#818cf8' },
  { name: '--color-border-interactive', label: 'Border Interactive', category: 'Borders', light: '#93c5fd', dark: '#818cf8' },
  { name: '--color-border-menu', label: 'Border Menu', category: 'Borders', light: '#dddddd', dark: '#374151' },
  { name: '--color-border-primary', label: 'Border Primary', category: 'Borders', light: '#e5e7eb', dark: '#374151' },
  { name: '--color-border-secondary', label: 'Border Secondary', category: 'Borders', light: '#d1d5db', dark: '#4b5563' },
  { name: '--color-border-strong', label: 'Border Strong', category: 'Borders', light: '#1C1916', dark: '#776B52' },
  { name: '--color-border-faint', label: 'Border Faint', category: 'Borders', light: '#DED5C2', dark: '#2C2718' },
  { name: '--color-code-background', label: 'Code Background', category: 'Miscellaneous', light: '#282c34', dark: '#1a1b26' },
  { name: '--color-danger', label: 'Danger', category: 'Danger / Error', light: '#dc2626', dark: '#f87171' },
  { name: '--color-danger-bright', label: 'Danger Bright', category: 'Danger / Error', light: '#ef4444', dark: '#fca5a5' },
  { name: '--color-danger-dark', label: 'Danger Dark', category: 'Danger / Error', light: '#991b1b', dark: '#dc2626' },
  { name: '--color-danger-ghost', label: 'Danger Ghost', category: 'Danger / Error', light: 'rgba(239, 68, 68, 0.15)', dark: 'rgba(248, 113, 113, 0.15)' },
  { name: '--color-danger-ghost-subtle', label: 'Danger Ghost Subtle', category: 'Danger / Error', light: 'rgba(239, 68, 68, 0.1)', dark: 'rgba(248, 113, 113, 0.1)' },
  { name: '--color-danger-light', label: 'Danger Light', category: 'Danger / Error', light: '#fef2f2', dark: '#1c1111' },
  { name: '--color-drag-active', label: 'Drag Active', category: 'Miscellaneous', light: 'rgba(59, 130, 246, 0.25)', dark: 'rgba(129, 140, 248, 0.3)' },
  { name: '--color-drag-indicator', label: 'Drag Indicator', category: 'Miscellaneous', light: '#3b82f6', dark: '#818cf8' },
  { name: '--color-drag-invalid-bg', label: 'Drag Invalid Background', category: 'Miscellaneous', light: 'rgba(239, 68, 68, 0.15)', dark: 'rgba(248, 113, 113, 0.15)' },
  { name: '--color-drag-invalid-border', label: 'Drag Invalid Border', category: 'Miscellaneous', light: '#dc2626', dark: '#f87171' },
  { name: '--color-drag-over', label: 'Drag Over', category: 'Miscellaneous', light: 'rgba(59, 130, 246, 0.15)', dark: 'rgba(129, 140, 248, 0.2)' },
  { name: '--color-icon-amber', label: 'Icon Amber', category: 'Icon Accents', light: '#d97706', dark: '#FBBF24' },
  { name: '--color-icon-amber-bg', label: 'Icon Amber Bg', category: 'Icon Accents', light: 'rgba(217, 119, 6, 0.18)', dark: 'rgba(251, 191, 36, 0.18)' },
  { name: '--color-icon-blue', label: 'Icon Blue', category: 'Icon Accents', light: '#3b82f6', dark: '#60A5FA' },
  { name: '--color-icon-blue-bg', label: 'Icon Blue Bg', category: 'Icon Accents', light: 'rgba(59, 130, 246, 0.20)', dark: 'rgba(96, 165, 250, 0.20)' },
  { name: '--color-icon-green', label: 'Icon Green', category: 'Icon Accents', light: '#16a34a', dark: '#4ADE80' },
  { name: '--color-icon-green-bg', label: 'Icon Green Bg', category: 'Icon Accents', light: 'rgba(22, 163, 74, 0.18)', dark: 'rgba(74, 222, 128, 0.18)' },
  { name: '--color-icon-neutral', label: 'Icon Neutral', category: 'Icon Accents', light: '#9ca3af', dark: '#A0A0A5' },
  { name: '--color-icon-neutral-bg', label: 'Icon Neutral Bg', category: 'Icon Accents', light: 'rgba(156, 163, 175, 0.14)', dark: 'rgba(160, 160, 165, 0.14)' },
  { name: '--color-icon-pink', label: 'Icon Pink', category: 'Icon Accents', light: '#db2777', dark: '#F472B6' },
  { name: '--color-icon-pink-bg', label: 'Icon Pink Bg', category: 'Icon Accents', light: 'rgba(219, 39, 119, 0.18)', dark: 'rgba(244, 114, 182, 0.18)' },
  { name: '--color-icon-teal', label: 'Icon Teal', category: 'Icon Accents', light: '#0d9488', dark: '#5EB5A8' },
  { name: '--color-icon-teal-bg', label: 'Icon Teal Bg', category: 'Icon Accents', light: 'rgba(13, 148, 136, 0.18)', dark: 'rgba(94, 181, 168, 0.18)' },
  { name: '--color-icon-indigo', label: 'Icon Indigo', category: 'Icon Accents', light: '#4f46e5', dark: '#8B94E8' },
  { name: '--color-icon-indigo-bg', label: 'Icon Indigo Bg', category: 'Icon Accents', light: 'rgba(79, 70, 229, 0.18)', dark: 'rgba(139, 148, 232, 0.18)' },
  { name: '--color-icon-plum', label: 'Icon Plum', category: 'Icon Accents', light: '#a21caf', dark: '#D08BD8' },
  { name: '--color-icon-plum-bg', label: 'Icon Plum Bg', category: 'Icon Accents', light: 'rgba(162, 28, 175, 0.18)', dark: 'rgba(208, 139, 216, 0.18)' },
  { name: '--color-icon-olive', label: 'Icon Olive', category: 'Icon Accents', light: '#7c7a12', dark: '#B5B25A' },
  { name: '--color-icon-olive-bg', label: 'Icon Olive Bg', category: 'Icon Accents', light: 'rgba(124, 122, 18, 0.18)', dark: 'rgba(181, 178, 90, 0.18)' },
  { name: '--color-icon-violet', label: 'Icon Violet', category: 'Icon Accents', light: '#7c3aed', dark: '#A78BFA' },
  { name: '--color-icon-violet-bg', label: 'Icon Violet Bg', category: 'Icon Accents', light: 'rgba(124, 58, 237, 0.20)', dark: 'rgba(139, 92, 246, 0.20)' },
  { name: '--color-info', label: 'Info', category: 'Info', light: '#3b82f6', dark: '#818cf8' },
  { name: '--color-info-light', label: 'Info Light', category: 'Info', light: '#eff6ff', dark: '#1e1b4b' },
  { name: '--color-interactive', label: 'Interactive', category: 'Interactive', light: '#3b82f6', dark: '#818cf8' },
  { name: '--color-interactive-active', label: 'Interactive Active', category: 'Interactive', light: '#1d4ed8', dark: '#6366f1' },
  { name: '--color-interactive-hover', label: 'Interactive Hover', category: 'Interactive', light: '#2563eb', dark: '#93a3f8' },
  { name: '--color-interactive-light', label: 'Interactive Light', category: 'Interactive', light: '#dbeafe', dark: '#1e3a5f' },
  { name: '--color-interactive-muted', label: 'Interactive Muted', category: 'Interactive', light: '#e5e7eb', dark: '#374151' },
  { name: '--color-interactive-muted-fg', label: 'Interactive Muted Fg', category: 'Interactive', light: '#374151', dark: '#e5e7eb' },
  { name: '--color-interactive-muted-hover', label: 'Interactive Muted Hover', category: 'Interactive', light: '#d1d5db', dark: '#4b5563' },
  { name: '--color-interactive-subtle', label: 'Interactive Subtle', category: 'Interactive', light: '#eff6ff', dark: '#172554' },
  { name: '--color-overlay', label: 'Overlay', category: 'Miscellaneous', light: 'rgba(0, 0, 0, 0.5)', dark: 'rgba(0, 0, 0, 0.7)' },
  { name: '--color-primary', label: 'Primary', category: 'Primary', light: '#6366f1', dark: '#818cf8' },
  { name: '--color-primary-accent', label: 'Primary Accent', category: 'Primary', light: '#7c3aed', dark: '#a78bfa' },
  { name: '--color-primary-accent-dark', label: 'Primary Accent Dark', category: 'Primary', light: '#5b21b6', dark: '#8b5cf6' },
  { name: '--color-primary-dark', label: 'Primary Dark', category: 'Primary', light: '#4338ca', dark: '#a5b4fc' },
  { name: '--color-primary-ghost', label: 'Primary Ghost', category: 'Primary', light: 'rgba(99, 102, 241, 0.08)', dark: 'rgba(129, 140, 248, 0.12)' },
  { name: '--color-primary-ghost-hover', label: 'Primary Ghost Hover', category: 'Primary', light: 'rgba(99, 102, 241, 0.15)', dark: 'rgba(129, 140, 248, 0.2)' },
  { name: '--color-primary-light', label: 'Primary Light', category: 'Primary', light: '#e0e7ff', dark: '#312e81' },
  { name: '--color-primary-medium', label: 'Primary Medium', category: 'Primary', light: '#4f46e5', dark: '#6366f1' },
  { name: '--color-primary-subtle', label: 'Primary Subtle', category: 'Primary', light: '#eef2ff', dark: '#1e1b4b' },
  { name: '--color-primary-subtle-hover', label: 'Primary Subtle Hover', category: 'Primary', light: '#f5f3ff', dark: '#312e81' },
  { name: '--color-spinner-active', label: 'Spinner Active', category: 'Miscellaneous', light: '#3b82f6', dark: '#818cf8' },
  { name: '--color-spinner-border', label: 'Spinner Border', category: 'Borders', light: '#e5e7eb', dark: '#4b5563' },
  { name: '--color-success', label: 'Success', category: 'Success', light: '#16a34a', dark: '#4ade80' },
  { name: '--color-success-light', label: 'Success Light', category: 'Success', light: '#ecfdf5', dark: '#0a1f0a' },
  { name: '--color-success-light-alt', label: 'Success Light Alt', category: 'Success', light: '#f0fdf4', dark: '#0f2b0f' },
  { name: '--color-success-text', label: 'Success Text', category: 'Success', light: '#059669', dark: '#86efac' },
  { name: '--color-surface-active', label: 'Surface Active', category: 'Surfaces', light: '#eff6ff', dark: 'rgba(99, 102, 241, 0.15)' },
  { name: '--color-surface-code', label: 'Surface Code', category: 'Surfaces', light: '#282c34', dark: '#1a1b26' },
  { name: '--color-surface-hover', label: 'Surface Hover', category: 'Surfaces', light: 'rgba(0, 0, 0, 0.05)', dark: 'rgba(255, 255, 255, 0.06)' },
  { name: '--color-surface-hover-strong', label: 'Surface Hover Strong', category: 'Surfaces', light: 'rgba(0, 0, 0, 0.08)', dark: 'rgba(255, 255, 255, 0.1)' },
  { name: '--color-surface-inverse', label: 'Surface Inverse', category: 'Surfaces', light: '#1f2937', dark: '#f9fafb' },
  { name: '--color-surface-primary', label: 'Surface Primary', category: 'Primary', light: '#ffffff', dark: '#1e1e2e' },
  { name: '--color-surface-secondary', label: 'Surface Secondary', category: 'Surfaces', light: '#f9fafb', dark: '#252536' },
  { name: '--color-surface-sidebar', label: 'Surface Sidebar', category: 'Surfaces', light: '#fafafa', dark: '#1e1e2e' },
  { name: '--color-surface-tertiary', label: 'Surface Tertiary', category: 'Surfaces', light: '#f3f4f6', dark: '#2a2a3c' },
  { name: '--color-surface-toast', label: 'Surface Toast', category: 'Surfaces', light: '#1f2937', dark: '#2a2a3c' },
  { name: '--color-table-border', label: 'Table Border', category: 'Borders', light: '#d1d5db', dark: '#6b7280' },
  { name: '--color-table-header-bg', label: 'Table Header Bg', category: 'Miscellaneous', light: '#f3f4f6', dark: '#2a2a3c' },
  { name: '--color-table-row-alt', label: 'Table Row Alt', category: 'Miscellaneous', light: '#f9fafb', dark: '#252536' },
  { name: '--color-text-backlink', label: 'Text Backlink', category: 'Text', light: '#4f46e5', dark: '#818cf8' },
  { name: '--color-text-danger-soft', label: 'Text Danger Soft', category: 'Danger / Error', light: '#fca5a5', dark: '#fca5a5' },
  { name: '--color-text-heading', label: 'Text Heading', category: 'Text', light: '#111827', dark: '#F5E8D8' },
  { name: '--color-text-inverse', label: 'Text Inverse', category: 'Text', light: '#ffffff', dark: '#111827' },
  { name: '--color-text-link', label: 'Text Link', category: 'Text', light: '#2563eb', dark: '#818cf8' },
  { name: '--color-text-menu', label: 'Text Menu', category: 'Text', light: '#333333', dark: '#e5e7eb' },
  { name: '--color-text-placeholder', label: 'Text Placeholder', category: 'Text', light: '#adb5bd', dark: '#7c8495' },
  { name: '--color-text-primary', label: 'Text Primary', category: 'Primary', light: '#374151', dark: '#F5E8D8' },
  { name: '--color-text-secondary', label: 'Text Secondary', category: 'Text', light: '#6b7280', dark: '#9ca3af' },
  { name: '--color-text-tertiary', label: 'Text Tertiary', category: 'Text', light: '#9ca3af', dark: '#7c8495' },
  { name: '--color-text-wikilink', label: 'Text Wikilink', category: 'Text', light: '#7c3aed', dark: '#a78bfa' },
  { name: '--color-warning', label: 'Warning', category: 'Warning', light: '#d97706', dark: '#fbbf24' },
  { name: '--color-warning-light', label: 'Warning Light', category: 'Warning', light: '#fffbeb', dark: '#1c1a0a' },
  { name: '--shadow-dropdown', label: 'Dropdown Shadow', category: 'Shadows', light: '0 4px 12px rgba(0, 0, 0, 0.15)', dark: '0 4px 12px rgba(0, 0, 0, 0.5)' },
  { name: '--shadow-focus-ring', label: 'Focus Ring Shadow', category: 'Shadows', light: '0 0 0 2px rgba(59, 130, 246, 0.1)', dark: '0 0 0 2px rgba(129, 140, 248, 0.15)' },
  { name: '--shadow-lg', label: 'Lg Shadow', category: 'Shadows', light: '0 10px 15px rgba(0, 0, 0, 0.1)', dark: '0 10px 15px rgba(0, 0, 0, 0.4)' },
  { name: '--shadow-md', label: 'Md Shadow', category: 'Shadows', light: '0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -2px rgba(0, 0, 0, 0.1)', dark: '0 4px 6px -1px rgba(0, 0, 0, 0.4), 0 2px 4px -2px rgba(0, 0, 0, 0.3)' },
  { name: '--shadow-modal', label: 'Modal Shadow', category: 'Shadows', light: '0 8px 32px rgba(0, 0, 0, 0.2)', dark: '0 8px 32px rgba(0, 0, 0, 0.6)' },
  { name: '--shadow-sm', label: 'Sm Shadow', category: 'Shadows', light: '0 1px 2px rgba(0, 0, 0, 0.05)', dark: '0 1px 2px rgba(0, 0, 0, 0.3)' },
  { name: '--shadow-toast', label: 'Toast Shadow', category: 'Shadows', light: '0 4px 16px rgba(0, 0, 0, 0.25)', dark: '0 4px 16px rgba(0, 0, 0, 0.5)' },
  { name: '--font-disp', label: 'Font Display', category: 'Typography', light: "'Newsreader', Georgia, serif", dark: "'Newsreader', Georgia, serif" },
  { name: '--font-hand', label: 'Font Hand', category: 'Typography', light: "'Caveat', cursive", dark: "'Caveat', cursive" },
];

/** Get all CSS custom property names */
export function getThemePropertyNames(): string[] {
  return THEME_PROPERTIES.map((p) => p.name);
}

/** Get the default light/dark values for a property */
export function getThemePropertyDefaults(name: string): { light: string; dark: string } | null {
  const prop = THEME_PROPERTIES.find((p) => p.name === name);
  return prop ? { light: prop.light, dark: prop.dark } : null;
}

/** Get unique categories in order of first appearance */
export function getThemeCategories(): string[] {
  const seen = new Set<string>();
  const categories: string[] = [];
  for (const prop of THEME_PROPERTIES) {
    if (!seen.has(prop.category)) {
      seen.add(prop.category);
      categories.push(prop.category);
    }
  }
  return categories;
}

/** Group properties by category */
export function getThemePropertiesByCategory(): Record<string, ThemePropertyDef[]> {
  const groups: Record<string, ThemePropertyDef[]> = {};
  for (const prop of THEME_PROPERTIES) {
    if (!groups[prop.category]) {
      groups[prop.category] = [];
    }
    groups[prop.category].push(prop);
  }
  return groups;
}

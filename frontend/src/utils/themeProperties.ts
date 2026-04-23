/** Theme property definition with default light and dark values */
export interface ThemePropertyDef {
  name: string;
  light: string;
  dark: string;
}

/**
 * Complete list of CSS custom properties used across the hnotes frontend.
 * Extracted from src/styles/theme.css — keep in sync when adding properties.
 */
export const THEME_PROPERTIES: ThemePropertyDef[] = [
  { name: '--color-border-active', light: '#bfdbfe', dark: '#312e81' },
  { name: '--color-border-danger', light: '#fca5a5', dark: '#7f1d1d' },
  { name: '--color-border-disabled', light: '#9ca3af', dark: '#6b7280' },
  { name: '--color-border-focus', light: '#3b82f6', dark: '#818cf8' },
  { name: '--color-border-interactive', light: '#93c5fd', dark: '#818cf8' },
  { name: '--color-border-menu', light: '#dddddd', dark: '#374151' },
  { name: '--color-border-primary', light: '#e5e7eb', dark: '#374151' },
  { name: '--color-border-secondary', light: '#d1d5db', dark: '#4b5563' },
  { name: '--color-code-background', light: '#282c34', dark: '#1a1b26' },
  { name: '--color-danger', light: '#dc2626', dark: '#f87171' },
  { name: '--color-danger-bright', light: '#ef4444', dark: '#fca5a5' },
  { name: '--color-danger-dark', light: '#991b1b', dark: '#dc2626' },
  { name: '--color-danger-ghost', light: 'rgba(239, 68, 68, 0.15)', dark: 'rgba(248, 113, 113, 0.15)' },
  { name: '--color-danger-ghost-subtle', light: 'rgba(239, 68, 68, 0.1)', dark: 'rgba(248, 113, 113, 0.1)' },
  { name: '--color-danger-light', light: '#fef2f2', dark: '#1c1111' },
  { name: '--color-drag-active', light: 'rgba(59, 130, 246, 0.25)', dark: 'rgba(129, 140, 248, 0.3)' },
  { name: '--color-drag-over', light: 'rgba(59, 130, 246, 0.15)', dark: 'rgba(129, 140, 248, 0.2)' },
  { name: '--color-info', light: '#3b82f6', dark: '#818cf8' },
  { name: '--color-info-light', light: '#eff6ff', dark: '#1e1b4b' },
  { name: '--color-interactive', light: '#3b82f6', dark: '#818cf8' },
  { name: '--color-interactive-active', light: '#1d4ed8', dark: '#6366f1' },
  { name: '--color-interactive-hover', light: '#2563eb', dark: '#93a3f8' },
  { name: '--color-interactive-light', light: '#dbeafe', dark: '#1e3a5f' },
  { name: '--color-interactive-muted', light: '#e5e7eb', dark: '#374151' },
  { name: '--color-interactive-muted-fg', light: '#374151', dark: '#e5e7eb' },
  { name: '--color-interactive-muted-hover', light: '#d1d5db', dark: '#4b5563' },
  { name: '--color-interactive-subtle', light: '#eff6ff', dark: '#172554' },
  { name: '--color-overlay', light: 'rgba(0, 0, 0, 0.5)', dark: 'rgba(0, 0, 0, 0.7)' },
  { name: '--color-primary', light: '#6366f1', dark: '#818cf8' },
  { name: '--color-primary-accent', light: '#7c3aed', dark: '#a78bfa' },
  { name: '--color-primary-accent-dark', light: '#5b21b6', dark: '#8b5cf6' },
  { name: '--color-primary-dark', light: '#4338ca', dark: '#a5b4fc' },
  { name: '--color-primary-ghost', light: 'rgba(99, 102, 241, 0.08)', dark: 'rgba(129, 140, 248, 0.12)' },
  { name: '--color-primary-ghost-hover', light: 'rgba(99, 102, 241, 0.15)', dark: 'rgba(129, 140, 248, 0.2)' },
  { name: '--color-primary-light', light: '#e0e7ff', dark: '#312e81' },
  { name: '--color-primary-medium', light: '#4f46e5', dark: '#6366f1' },
  { name: '--color-primary-subtle', light: '#eef2ff', dark: '#1e1b4b' },
  { name: '--color-primary-subtle-hover', light: '#f5f3ff', dark: '#312e81' },
  { name: '--color-spinner-active', light: '#3b82f6', dark: '#818cf8' },
  { name: '--color-spinner-border', light: '#e5e7eb', dark: '#4b5563' },
  { name: '--color-success', light: '#16a34a', dark: '#4ade80' },
  { name: '--color-success-light', light: '#ecfdf5', dark: '#0a1f0a' },
  { name: '--color-success-light-alt', light: '#f0fdf4', dark: '#0f2b0f' },
  { name: '--color-success-text', light: '#059669', dark: '#86efac' },
  { name: '--color-surface-active', light: '#eff6ff', dark: 'rgba(99, 102, 241, 0.15)' },
  { name: '--color-surface-code', light: '#282c34', dark: '#1a1b26' },
  { name: '--color-surface-hover', light: 'rgba(0, 0, 0, 0.05)', dark: 'rgba(255, 255, 255, 0.06)' },
  { name: '--color-surface-hover-strong', light: 'rgba(0, 0, 0, 0.08)', dark: 'rgba(255, 255, 255, 0.1)' },
  { name: '--color-surface-inverse', light: '#1f2937', dark: '#f9fafb' },
  { name: '--color-surface-primary', light: '#ffffff', dark: '#1e1e2e' },
  { name: '--color-surface-secondary', light: '#f9fafb', dark: '#252536' },
  { name: '--color-surface-sidebar', light: '#fafafa', dark: '#1e1e2e' },
  { name: '--color-surface-tertiary', light: '#f3f4f6', dark: '#2a2a3c' },
  { name: '--color-surface-toast', light: '#1f2937', dark: '#2a2a3c' },
  { name: '--color-table-border', light: '#d1d5db', dark: '#6b7280' },
  { name: '--color-table-header-bg', light: '#f3f4f6', dark: '#2a2a3c' },
  { name: '--color-table-row-alt', light: '#f9fafb', dark: '#252536' },
  { name: '--color-text-backlink', light: '#4f46e5', dark: '#818cf8' },
  { name: '--color-text-danger-soft', light: '#fca5a5', dark: '#fca5a5' },
  { name: '--color-text-heading', light: '#111827', dark: '#F5E8D8' },
  { name: '--color-text-inverse', light: '#ffffff', dark: '#111827' },
  { name: '--color-text-link', light: '#2563eb', dark: '#818cf8' },
  { name: '--color-text-menu', light: '#333333', dark: '#e5e7eb' },
  { name: '--color-text-placeholder', light: '#adb5bd', dark: '#7c8495' },
  { name: '--color-text-primary', light: '#374151', dark: '#F5E8D8' },
  { name: '--color-text-secondary', light: '#6b7280', dark: '#9ca3af' },
  { name: '--color-text-tertiary', light: '#9ca3af', dark: '#7c8495' },
  { name: '--color-text-wikilink', light: '#7c3aed', dark: '#a78bfa' },
  { name: '--color-warning', light: '#d97706', dark: '#fbbf24' },
  { name: '--color-warning-light', light: '#fffbeb', dark: '#1c1a0a' },
  { name: '--shadow-dropdown', light: '0 4px 12px rgba(0, 0, 0, 0.15)', dark: '0 4px 12px rgba(0, 0, 0, 0.5)' },
  { name: '--shadow-focus-ring', light: '0 0 0 2px rgba(59, 130, 246, 0.1)', dark: '0 0 0 2px rgba(129, 140, 248, 0.15)' },
  { name: '--shadow-lg', light: '0 10px 15px rgba(0, 0, 0, 0.1)', dark: '0 10px 15px rgba(0, 0, 0, 0.4)' },
  { name: '--shadow-md', light: '0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -2px rgba(0, 0, 0, 0.1)', dark: '0 4px 6px -1px rgba(0, 0, 0, 0.4), 0 2px 4px -2px rgba(0, 0, 0, 0.3)' },
  { name: '--shadow-modal', light: '0 8px 32px rgba(0, 0, 0, 0.2)', dark: '0 8px 32px rgba(0, 0, 0, 0.6)' },
  { name: '--shadow-sm', light: '0 1px 2px rgba(0, 0, 0, 0.05)', dark: '0 1px 2px rgba(0, 0, 0, 0.3)' },
  { name: '--shadow-toast', light: '0 4px 16px rgba(0, 0, 0, 0.25)', dark: '0 4px 16px rgba(0, 0, 0, 0.5)' },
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
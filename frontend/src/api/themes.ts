import type {
  CustomTheme,
  ThemeSummary,
  ActiveTheme,
  CreateThemeRequest,
  UpdateThemeRequest,
  SetActiveThemeRequest,
} from '@app-types/index';
import { request } from './client';

/** List all user-created custom themes (summaries) */
export async function listThemes(): Promise<ThemeSummary[]> {
  return request<ThemeSummary[]>('/themes');
}

/** Get a single custom theme with full light/dark property maps */
export async function getTheme(id: string): Promise<CustomTheme> {
  return request<CustomTheme>(`/themes/${encodeURIComponent(id)}`);
}

/** Create a new custom theme */
export async function createTheme(data: CreateThemeRequest): Promise<CustomTheme> {
  return request<CustomTheme>('/themes', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

/** Update an existing custom theme (partial update) */
export async function updateTheme(id: string, data: UpdateThemeRequest): Promise<CustomTheme> {
  return request<CustomTheme>(`/themes/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  });
}

/** Permanently delete a custom theme */
export async function deleteTheme(id: string): Promise<void> {
  return request<void>(`/themes/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

/** Get the currently active theme and mode */
export async function getActiveTheme(): Promise<ActiveTheme> {
  return request<ActiveTheme>('/themes/active');
}

/** Set the active theme and mode */
export async function setActiveTheme(data: SetActiveThemeRequest): Promise<ActiveTheme> {
  return request<ActiveTheme>('/themes/active', {
    method: 'PUT',
    body: JSON.stringify(data),
  });
}

/** Set the theme scope ("global" or "per-workspace") server-side so the
 *  setting is honored across machines. Returns the full updated
 *  ActiveTheme so the caller can mirror state if needed. */
export async function setActiveThemeScope(
  scope: 'global' | 'per-workspace',
): Promise<ActiveTheme> {
  return request<ActiveTheme>('/themes/scope', {
    method: 'PUT',
    body: JSON.stringify({ scope }),
  });
}

/** Set the day/night toggle endpoints (preferred light + dark themes)
 *  server-side ('global' scope). Only the provided field is updated. */
export async function setActivePreferred(
  preferred: { light?: string; dark?: string },
): Promise<ActiveTheme> {
  return request<ActiveTheme>('/themes/preferred', {
    method: 'PUT',
    body: JSON.stringify(preferred),
  });
}

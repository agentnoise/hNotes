// Plugin surface: list/get/upload + enable/disable/delete + per-plugin settings.
// §79: enabled state and settings are per workspace (the `root` argument).

import { rootQuery, encodePathSegments } from './url';
import { request, fetchWithTimeout, handleErrorResponse, API_BASE } from './http';
import type {
  ListPluginsResponse,
  PluginDetailResponse,
  PluginSummary,
  PluginRegistryResponse,
} from '@app-types/index';

/** List all installed plugins with status. */
export async function listPlugins(root?: string): Promise<ListPluginsResponse> {
  return request<ListPluginsResponse>(`/plugins${rootQuery(root)}`);
}

/** Get detailed info about a specific plugin including settings. */
export async function getPluginDetail(pluginId: string, root?: string): Promise<PluginDetailResponse> {
  const query = rootQuery(root);
  return request<PluginDetailResponse>(`/plugins/${encodeURIComponent(pluginId)}${query}`);
}

/** Upload a plugin ZIP file for installation. */
export async function uploadPlugin(file: File, root?: string): Promise<PluginSummary> {
  const formData = new FormData();
  formData.append('file', file);

  const url = `${API_BASE}/plugins${rootQuery(root)}`;
  const response = await fetchWithTimeout(url, {
    method: 'POST',
    body: formData,
    cache: 'no-store',
  });

  if (!response.ok) {
    return handleErrorResponse(response, url);
  }

  return response.json() as Promise<PluginSummary>;
}

/** Enable a plugin (loads WASM if present). */
export async function enablePlugin(pluginId: string, root?: string): Promise<PluginSummary> {
  const query = rootQuery(root);
  return request<PluginSummary>(`/plugins/${encodeURIComponent(pluginId)}/enable${query}`, {
    method: 'PUT',
  });
}

/** Disable a plugin (unloads WASM). */
export async function disablePlugin(pluginId: string, root?: string): Promise<PluginSummary> {
  const query = rootQuery(root);
  return request<PluginSummary>(`/plugins/${encodeURIComponent(pluginId)}/disable${query}`, {
    method: 'PUT',
  });
}

/** Remove (delete) a plugin by ID. */
export async function deletePlugin(pluginId: string, root?: string): Promise<void> {
  const query = rootQuery(root);
  return request<void>(`/plugins/${encodeURIComponent(pluginId)}${query}`, {
    method: 'DELETE',
  });
}

/** Get plugin settings. */
export async function getPluginSettings(pluginId: string, root?: string): Promise<Record<string, string>> {
  const query = rootQuery(root);
  return request<Record<string, string>>(`/plugins/${encodeURIComponent(pluginId)}/settings${query}`);
}

/** Update a plugin's settings for a workspace. `secrets` sets (string) or
 *  clears (null) secret settings, which stay on the server. */
export async function updatePluginSettings(
  pluginId: string,
  settings: Record<string, string>,
  root?: string,
  secrets: Record<string, string | null> = {},
): Promise<void> {
  const query = rootQuery(root);
  return request<void>(`/plugins/${encodeURIComponent(pluginId)}/settings${query}`, {
    method: 'PUT',
    body: JSON.stringify({ settings, secrets }),
  });
}

/** §70 — the signature-verified plugin store index. */
export async function getPluginRegistry(root?: string): Promise<PluginRegistryResponse> {
  return request<PluginRegistryResponse>(`/plugin-registry${rootQuery(root)}`);
}

/** §70 — force a re-fetch + re-verify of the store index. */
export async function refreshPluginRegistry(root?: string): Promise<PluginRegistryResponse> {
  return request<PluginRegistryResponse>(`/plugin-registry/refresh${rootQuery(root)}`, {
    method: 'POST',
  });
}

/** §70 — install (or update) a plugin from the store. Fresh installs land
 *  disabled; the caller enables them via the normal permission prompt. */
export async function installFromRegistry(
  id: string,
  version?: string,
  root?: string,
): Promise<PluginSummary> {
  return request<PluginSummary>(`/plugin-registry/install${rootQuery(root)}`, {
    method: 'POST',
    body: JSON.stringify({ id, version }),
  });
}

/** A plugin call may run up to the server's 120 s per-call limit (§80). */
const PLUGIN_CALL_TIMEOUT_MS = 125_000;

/** §81 — call one of a plugin's declared server endpoints for the workspace
 *  (POST, JSON body) and return its reply as text. Used by plugin commands,
 *  endpoint fences and the sandboxed-view broker. */
export async function callPluginEndpoint(
  pluginId: string,
  endpoint: string,
  body: unknown,
  root?: string,
): Promise<string> {
  const url = `${API_BASE}/plugins/${encodeURIComponent(pluginId)}/${encodePathSegments(endpoint)}${rootQuery(root)}`;
  const response = await fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  }, PLUGIN_CALL_TIMEOUT_MS);
  if (!response.ok) {
    return handleErrorResponse(response, url);
  }
  return response.text();
}

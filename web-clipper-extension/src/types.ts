/**
 * Shared types + constants for the hnotes Web Clipper extension.
 *
 * The extension stores user preferences in `browser.storage.local` and
 * passes them on every clip request. The settings split:
 *
 *   - Settings (this file): extension-side config the user types in
 *     the Options page — endpoint URL, API key, and the hnotes
 *     workspace they want to clip into. These are *not* plugin settings.
 *
 *   - PluginSettings: the plugin's own config (target folder,
 *     filename template, default tags, frontmatter toggles). Users
 *     configure these in hnotes Settings → Plugins → web-clipper,
 *     not in the extension. The plugin's `default_tags` is the SINGLE
 *     source of truth for default tags — the extension never sends
 *     default tags. It only sends per-clip `tags` from any user input.
 *
 * Workspace routing:
 *   The user picks a workspace by name from a dropdown populated by
 *   `GET /api/v1/workspaces`. The extension stores the workspace's
 *   UUID (`workspaceId`) and sends it as `?workspace=<uuid>` on each
 *   clip. The server resolves the UUID to the workspace's
 *   `root_path`. The body-level `workspace` field is an *additional*
 *   sub-folder prefix the user can configure for further organization
 *   within the workspace (e.g. "Research/AI"); it has no server-side
 *   meaning — the plugin uses it as a path segment before its own
 *   `target_folder`.
 */

export type ClipMode = "article" | "selection" | "page";

export interface Settings {
  endpoint: string;
  apiKey: string;
  workspaceId: string;
  workspaceSubfolder: string;
}

export interface Workspace {
  id: string;
  name: string;
  root_path: string;
}

/** Empty/initial settings — used on first install. */
export const DEFAULT_SETTINGS: Settings = {
  endpoint: "",
  apiKey: "",
  workspaceId: "",
  workspaceSubfolder: "",
};

/** Read settings from `browser.storage.local`. */
export async function loadSettings(): Promise<Settings> {
  const stored = await browser.storage.local.get({
    endpoint: "",
    apiKey: "",
    workspaceId: "",
    workspaceSubfolder: "",
  });
  return {
    endpoint: (stored.endpoint as string) || "",
    apiKey: (stored.apiKey as string) || "",
    workspaceId: (stored.workspaceId as string) || "",
    workspaceSubfolder: (stored.workspaceSubfolder as string) || "",
  };
}

/** Write settings to `browser.storage.local`. */
export async function saveSettings(settings: Settings): Promise<void> {
  await browser.storage.local.set({
    endpoint: settings.endpoint,
    apiKey: settings.apiKey,
    workspaceId: settings.workspaceId,
    workspaceSubfolder: settings.workspaceSubfolder,
  });
}

/** Settings as the plugin expects them. The extension mirrors the
 *  plugin's declared `settings` array so the plugin sees a known
 *  shape — but the extension does NOT modify `default_tags`. The
 *  user-configured default tags live in plugin settings (set via
 *  hnotes Settings → Plugins → web-clipper). */
export interface PluginSettings {
  filename_template: string;
  default_tags: string;
  add_url_to_frontmatter: boolean;
  add_clipped_at_to_frontmatter: boolean;
  add_selection_as_quote: boolean;
}

export const DEFAULT_PLUGIN_SETTINGS: PluginSettings = {
  filename_template: "{date}-{slug}.md",
  default_tags: "",
  add_url_to_frontmatter: true,
  add_clipped_at_to_frontmatter: true,
  add_selection_as_quote: true,
};

/** Body shape for `POST /api/v1/plugins/web-clipper/clip`. */
export interface ClipRequest {
  settings: PluginSettings;
  title: string;
  url: string;
  markdown: string;
  selection: string | null;
  clipped_at: string;
  tags: string[];
  workspace: string;
}

/** Response shape from the plugin. The plugin returns `{"path":"..."}` on
 *  success or `{"error":"...","path":"..."}` on failure. */
export interface ClipResponse {
  path?: string;
  error?: string;
}

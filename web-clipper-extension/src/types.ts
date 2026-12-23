/**
 * Shared types + constants for the hnotes Web Clipper extension.
 *
 * The extension stores user preferences in `browser.storage.local` and
 * passes them on every clip request. The settings split:
 *
 *   - Settings (this file): extension-side config the user types in
 *     the Options page — endpoint URL, API key, and the hnotes
 *     workspace they want to clip into.
 *
 *   - Clip settings (folder, filename template, default tags,
 *     frontmatter toggles) live in hnotes, per workspace, under
 *     Settings → Web Clipper. The extension never sends them; it only
 *     sends per-clip `tags`.
 *
 * Workspace routing:
 *   The user picks a workspace by name from a dropdown populated by
 *   `GET /api/v1/workspaces`. The extension stores the workspace's
 *   UUID (`workspaceId`) and sends it as `?workspace=<uuid>` on each
 *   clip. The server resolves the UUID to the workspace's
 *   `root_path`. The body-level `workspace` field is an *additional*
 *   sub-folder prefix the user can configure for further organization
 *   within the workspace (e.g. "Research"); when set it replaces the
 *   folder chosen in hnotes' Web Clipper settings.
 */

import { ext } from "./ext";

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
  const stored = await ext.storage.local.get({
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
  await ext.storage.local.set({
    endpoint: settings.endpoint,
    apiKey: settings.apiKey,
    workspaceId: settings.workspaceId,
    workspaceSubfolder: settings.workspaceSubfolder,
  });
}

/** What `extract.ts` reads from a page. */
export interface PageContent {
  title: string;
  markdown: string;
  selection: string | null;
}

/** Body shape for `POST /api/v1/clip`. */
export interface ClipRequest {
  title: string;
  url: string;
  markdown: string;
  selection: string | null;
  clipped_at: string;
  tags: string[];
  workspace: string;
}

/** Response shape: `{"path":"..."}` on success, `{"error":"..."}` on
 *  failure. */
export interface ClipResponse {
  path?: string;
  error?: string;
}

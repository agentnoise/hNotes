/**
 * Options page — settings form.
 *
 * Fields:
 *   - endpoint URL (required)
 *   - API key (required)
 *   - Workspace (dropdown, populated from GET /api/v1/workspaces)
 *   - Subfolder within the workspace (optional)
 *
 * On submit, saves to `browser.storage.local`. The workspace field
 * stores the *UUID* of the chosen workspace; the extension never sees
 * the absolute filesystem path. The server resolves the UUID on each
 * clip request.
 *
 * Default tags are NOT in this form — they live in the plugin's
 * settings (hnotes Settings → Plugins → web-clipper).
 */

import { loadSettings, saveSettings, Settings, Workspace } from "./types";

const formEl = document.getElementById("settings-form") as HTMLFormElement;
const endpointEl = document.getElementById("endpoint") as HTMLInputElement;
const apiKeyEl = document.getElementById("api-key") as HTMLInputElement;
const workspaceEl = document.getElementById("workspace") as HTMLSelectElement;
const subfolderEl = document.getElementById(
  "workspace-subfolder",
) as HTMLInputElement;
const statusEl = document.getElementById("status") as HTMLElement;
const refreshWorkspacesBtn = document.getElementById(
  "refresh-workspaces",
) as HTMLButtonElement;

(async () => {
  const settings = await loadSettings();
  endpointEl.value = settings.endpoint;
  apiKeyEl.value = settings.apiKey;
  subfolderEl.value = settings.workspaceSubfolder;
  if (settings.endpoint && settings.apiKey) {
    await refreshWorkspaces(
      settings.endpoint,
      settings.apiKey,
      settings.workspaceId,
    );
  }
})();

refreshWorkspacesBtn.addEventListener("click", async (e) => {
  e.preventDefault();
  await refreshWorkspaces(endpointEl.value.trim(), apiKeyEl.value.trim(), "");
});

async function refreshWorkspaces(
  endpoint: string,
  apiKey: string,
  selectedId: string,
): Promise<void> {
  workspaceEl.innerHTML = "";
  if (!endpoint || !apiKey) {
    appendOption(workspaceEl, "", "Set endpoint + API key first", true);
    return;
  }
  if (!/^https?:\/\//.test(endpoint)) {
    appendOption(
      workspaceEl,
      "",
      "Endpoint must start with http:// or https://",
      true,
    );
    return;
  }
  try {
    const workspaces = await fetchWorkspaces(endpoint, apiKey);
    if (workspaces.length === 0) {
      appendOption(
        workspaceEl,
        "",
        "No workspaces yet — create one in hnotes first",
        true,
      );
      return;
    }
    appendOption(
      workspaceEl,
      "",
      "(none — clip into plugin's default folder)",
      false,
    );
    for (const ws of workspaces) {
      appendOption(workspaceEl, ws.id, ws.name, false);
    }
    workspaceEl.value = selectedId;
  } catch (err) {
    appendOption(
      workspaceEl,
      "",
      `Could not load workspaces: ${err instanceof Error ? err.message : "unknown"}`,
      true,
    );
  }
}

function appendOption(
  select: HTMLSelectElement,
  value: string,
  label: string,
  disabled: boolean,
): void {
  const opt = document.createElement("option");
  opt.value = value;
  opt.textContent = label;
  opt.disabled = disabled;
  select.appendChild(opt);
}

async function fetchWorkspaces(
  endpoint: string,
  apiKey: string,
): Promise<Workspace[]> {
  const url = `${endpoint.replace(/\/+$/, "")}/api/v1/workspaces`;
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status}`);
  }
  return (await resp.json()) as Workspace[];
}

formEl.addEventListener("submit", async (e) => {
  e.preventDefault();
  const settings: Settings = {
    endpoint: endpointEl.value.trim(),
    apiKey: apiKeyEl.value.trim(),
    workspaceId: workspaceEl.value,
    workspaceSubfolder: subfolderEl.value.trim(),
  };
  if (!settings.endpoint) {
    setStatus("Endpoint URL is required.", "error");
    return;
  }
  if (!settings.apiKey) {
    setStatus("API key is required.", "error");
    return;
  }
  if (!/^https?:\/\//.test(settings.endpoint)) {
    setStatus("Endpoint must start with http:// or https://.", "error");
    return;
  }
  if (
    settings.workspaceSubfolder.includes("/") ||
    settings.workspaceSubfolder.includes("\\")
  ) {
    setStatus(
      "Subfolder must be a single folder name (no slashes — the plugin's target_folder is the next segment).",
      "error",
    );
    return;
  }
  try {
    await saveSettings(settings);
    setStatus("Saved.", "ok");
  } catch (err) {
    setStatus(
      `Failed to save: ${err instanceof Error ? err.message : "unknown error"}`,
      "error",
    );
  }
});

function setStatus(message: string, kind: "ok" | "error"): void {
  statusEl.textContent = message;
  statusEl.className = `status ${kind}`;
}

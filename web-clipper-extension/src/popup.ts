/**
 * Popup logic — runs when the user clicks the extension icon.
 *
 *   - "Clip article": the main text of the page (all of it if none is found)
 *   - "Clip selection": only the selected text; enabled when there is some
 *   - "Clip full page": everything the page shows
 *
 * `extract.ts` reads the page and `capture.ts` sends it. Errors stay until
 * the next clip, so there's time to read them.
 */

import { ClipError } from "./api";
import { clipTab, EmptyClipError } from "./capture";
import { ext } from "./ext";
import { type ClipMode, loadSettings } from "./types";

const PAGE_INFO_QUERY = { active: true, currentWindow: true };
const STATUS_OK_TIMEOUT_MS = 4000;

const statusEl = document.getElementById("status") as HTMLElement;
const articleBtn = document.getElementById("clip-article") as HTMLButtonElement;
const selectionBtn = document.getElementById(
  "clip-selection",
) as HTMLButtonElement;
const pageBtn = document.getElementById("clip-page") as HTMLButtonElement;

articleBtn.addEventListener("click", () => void runClip("article"));
selectionBtn.addEventListener("click", () => void runClip("selection"));
pageBtn.addEventListener("click", () => void runClip("page"));
document.getElementById("open-options")?.addEventListener("click", (e) => {
  e.preventDefault();
  void ext.runtime.openOptionsPage();
});

(async () => {
  try {
    const [tab] = await ext.tabs.query(PAGE_INFO_QUERY);
    if (tab?.id !== undefined) {
      const hasSelection = await probeHasSelection(tab.id);
      selectionBtn.disabled = !hasSelection;
    }
  } catch {
    // Leave disabled.
  }
  // Surface a configuration warning at popup-open time so the user
  // can fix it before clicking anything.
  const settings = await loadSettings();
  if (!settings.endpoint || !settings.apiKey) {
    setStatus(
      "Set endpoint and API key in Options before clipping.",
      "error",
      "config",
    );
  }
})();

async function probeHasSelection(tabId: number): Promise<boolean> {
  try {
    const [first] = await ext.scripting.executeScript({
      target: { tabId },
      func: (() => !!window.getSelection()?.toString().trim()) as unknown as () => void,
    });
    return (first?.result as unknown) === true;
  } catch {
    return false;
  }
}

async function runClip(mode: ClipMode): Promise<void> {
  setStatus("Clipping…", "neutral");
  setButtonsDisabled(true);
  try {
    const settings = await loadSettings();
    const configError = validateConfig(settings);
    if (configError) {
      setStatus(configError, "error", "config");
      return;
    }
    const [tab] = await ext.tabs.query(PAGE_INFO_QUERY);
    if (tab?.id === undefined) {
      setStatus("No active tab found.", "error", "config");
      return;
    }
    const path = await clipTab({ ...tab, id: tab.id }, mode, settings);
    setStatus(
      formatSuccess(path),
      "ok",
    );
  } catch (err) {
    setStatus(
      formatError(err),
      "error",
      err instanceof ClipError ? err.kind : "unknown",
    );
  } finally {
    setButtonsDisabled(false);
  }
}

function validateConfig(s: {
  endpoint: string;
  apiKey: string;
  workspaceId: string;
}): string | null {
  if (!s.endpoint) return "Set the hnotes endpoint URL in Options.";
  if (!s.apiKey) return "Set the API key in Options.";
  if (!/^https?:\/\//.test(s.endpoint)) {
    return "Endpoint must start with http:// or https:// — fix in Options.";
  }
  return null;
}

let statusTimer: ReturnType<typeof setTimeout> | null = null;

function setStatus(
  message: string,
  kind: "neutral" | "error" | "ok",
  errorKind?: "network" | "config" | "server" | "unknown",
): void {
  if (statusTimer !== null) {
    clearTimeout(statusTimer);
    statusTimer = null;
  }
  statusEl.textContent = message;
  statusEl.className = "status" + (kind === "neutral" ? "" : ` ${kind}`);
  if (errorKind) {
    statusEl.dataset.errorKind = errorKind;
  } else {
    delete statusEl.dataset.errorKind;
  }
  // Only auto-dismiss success messages. Errors persist so the user
  // can read multi-line diagnostic text.
  if (kind === "ok") {
    statusTimer = setTimeout(() => {
      if (statusEl.textContent === message) {
        statusEl.textContent = "";
        statusEl.className = "status";
        delete statusEl.dataset.errorKind;
      }
    }, STATUS_OK_TIMEOUT_MS);
  }
}

function setButtonsDisabled(disabled: boolean): void {
  articleBtn.disabled = disabled;
  if (!selectionBtn.disabled) {
    selectionBtn.disabled = disabled;
  }
  pageBtn.disabled = disabled;
}

function formatSuccess(path: string): string {
  return path ? `Clipped to ${path}` : "Clip succeeded.";
}

function formatError(err: unknown): string {
  if (err instanceof ClipError) {
    return renderClipError(err);
  }
  if (err instanceof EmptyClipError) {
    return `${err.message} Browsers don't let extensions read some pages, such as their own settings.`;
  }
  if (err instanceof Error) {
    return `Unexpected error: ${err.message}`;
  }
  return "Unknown error — check the browser console for details.";
}

function renderClipError(err: ClipError): string {
  const lines: string[] = [];
  if (err.status > 0) {
    lines.push(`Server responded ${err.status}.`);
  }
  lines.push(err.message);
  switch (err.kind) {
    case "network":
      lines.push(
        "Check the endpoint URL in Options. If it's correct, the server may be down, or CORS may be blocking the request (see server's cors_extension_ids).",
      );
      break;
    case "config":
      if (err.status === 401 || err.status === 403) {
        lines.push(
          "The API key is missing or doesn't have Write permission. Create a new one at Settings → API Keys in hnotes.",
        );
      } else if (err.status === 404) {
        lines.push(
          "The workspace wasn't found, or the server is an hnotes older than 0.55. Pick the workspace again in the extension options, and check the server address.",
        );
      } else if (err.status === 400) {
        lines.push("The request was malformed — check the extension options.");
      } else {
        lines.push("Fix this in the extension Options.");
      }
      break;
    case "server":
      lines.push("The server returned an error. Check the hnotes server logs.");
      break;
    case "unknown":
      lines.push("An unexpected error occurred. Check the browser console.");
      break;
  }
  if (err.serverPath) {
    lines.push(`Server attempted path: ${err.serverPath}`);
  }
  return lines.join("\n");
}

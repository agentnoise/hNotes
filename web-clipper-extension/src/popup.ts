/**
 * Popup logic — runs when the user clicks the extension icon.
 *
 * Three buttons:
 *   - "Clip article" — Readability + Turndown on the active tab
 *   - "Clip selection" — only enabled when text is selected
 *   - "Clip full page" — entire body, no Readability
 *
 * On click: convert the tab, build the request body, POST, show status.
 * Settings are read from `browser.storage.local`.
 *
 * Error handling:
 *   Errors are categorized as `network` (fetch failed, CORS, DNS),
 *   `config` (4xx, bad settings, missing workspace), or `server` (5xx,
 *   plugin crash). Each kind gets a tailored message + a "Fix" action
 *   where appropriate. Errors persist until the next clip attempt —
 *   the previous 5-second auto-dismiss was too short for users to read
 *   a multi-line error.
 *
 * Implementation note: the chrome.scripting sandbox can't ship the
 * Readability + Turndown libraries (they require DOM access that the
 * page-context already has). For Phase 1 we fall back to plain-text
 * extraction via `document.body.innerText` for "article" and "page"
 * modes. A Phase 3 content-script migration would ship the libraries
 * and do real article extraction. The text extraction still produces
 * a valid Markdown body — just less cleanly structured than the
 * canonical conversion.
 */

import {
  ClipMode,
  ClipRequest,
  DEFAULT_PLUGIN_SETTINGS,
  loadSettings,
} from "./types";
import { ClipError, sendClip } from "./api";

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

(async () => {
  try {
    const [tab] = await browser.tabs.query(PAGE_INFO_QUERY);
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
    await browser.scripting.executeScript({
      target: { tabId },
      func: () => {
        const sel = window.getSelection?.();
        const text = sel ? sel.toString().trim() : "";
        window.__clipperProbeResult = text.length > 0;
      },
    });
    const readResults = await browser.scripting.executeScript({
      target: { tabId },
      // @ts-expect-error: TS def for executeScript restricts func to
      // () => void, but the runtime honors return values via
      // InjectedScriptResult. We use the void + global side-channel
      // pattern for compatibility.
      func: () => window.__clipperProbeResult === true,
    });
    const first = readResults?.[0]?.result;
    return first === true;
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
    const [tab] = await browser.tabs.query(PAGE_INFO_QUERY);
    if (tab?.id === undefined) {
      setStatus("No active tab found.", "error", "config");
      return;
    }
    const conversion = await convertTab(tab.id, mode);
    if (!conversion.markdown.trim()) {
      setStatus(
        "Could not read any content from this page. Try a different mode or a different page.",
        "error",
        "config",
      );
      return;
    }
    const body: ClipRequest = {
      settings: DEFAULT_PLUGIN_SETTINGS,
      title: conversion.title,
      url: tab.url ?? "",
      markdown: conversion.markdown,
      selection: conversion.selection,
      clipped_at: new Date().toISOString(),
      tags: [],
      workspace: settings.workspaceSubfolder,
    };
    const response = await sendClip(
      settings.endpoint,
      settings.apiKey,
      settings.workspaceId,
      body,
    );
    setStatus(
      formatSuccess(response.path ?? "", settings.workspaceSubfolder),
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

interface PageConversion {
  title: string;
  markdown: string;
  selection: string | null;
}

declare global {
  interface Window {
    __clipperProbeResult?: boolean;
    __clipperConversionResult?: PageConversion;
  }
}

async function convertTab(
  tabId: number,
  mode: ClipMode,
): Promise<PageConversion> {
  await browser.scripting.executeScript({
    target: { tabId },
    func: (m: ClipMode) => {
      const sel = window.getSelection?.();
      const selection = sel ? sel.toString().trim() || null : null;
      const title = document.title || "Untitled";
      const body = document.body;
      const text = body ? body.innerText : "";
      void m;
      window.__clipperConversionResult = { title, markdown: text, selection };
    },
    args: [mode],
  });
  const readResults = await browser.scripting.executeScript({
    target: { tabId },
    // @ts-expect-error: see probeHasSelection.
    func: () => window.__clipperConversionResult ?? null,
  });
  const result = readResults?.[0]?.result as PageConversion | null | undefined;
  if (!result) {
    throw new Error("Could not read page content from the active tab.");
  }
  return result;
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

function formatSuccess(path: string, subfolder: string): string {
  const where = subfolder ? `${subfolder}/` : "workspace root";
  return path ? `Clipped to ${where} → ${path}` : "Clip succeeded.";
}

function formatError(err: unknown): string {
  if (err instanceof ClipError) {
    return renderClipError(err);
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
          "Either the plugin isn't enabled, the workspace doesn't exist, or the endpoint path is wrong. Verify in hnotes Settings → Plugins.",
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

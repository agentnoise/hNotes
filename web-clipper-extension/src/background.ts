/**
 * Background service worker.
 *
 * Two responsibilities:
 *  1. Register a context-menu item "Clip selection to hnotes" on install
 *     (the user can right-click a text selection to trigger a clip).
 *  2. Handle the context-menu click: same as the popup's "Clip selection"
 *     path — but executed in the background so the user doesn't need to
 *     keep the popup open.
 *
 * The actual conversion + POST happens here directly (we don't dispatch
 * to the popup). We use the same plain-text extraction as the popup —
 * the chrome.scripting sandbox can't ship Readability/Turndown without
 * a content-script migration (Phase 3).
 */

import { ClipRequest, DEFAULT_PLUGIN_SETTINGS, loadSettings } from "./types";
import { ClipError, sendClip } from "./api";

const CONTEXT_MENU_ID = "clip-selection-to-hnotes";

browser.runtime.onInstalled.addListener(() => {
  browser.contextMenus.create({
    id: CONTEXT_MENU_ID,
    title: "Clip selection to hnotes",
    contexts: ["selection"],
  });
});

browser.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_ID || !tab?.id) return;
  const selection = info.selectionText?.trim() ?? "";
  if (!selection) return;
  try {
    await clipFromBackground(tab, selection);
  } catch (err) {
    // Best-effort error surface — no popup to show in. The browser will
    // silently swallow background errors. A real-world enhancement would
    // open a notification or write to chrome.storage for the popup to
    // surface on next open. Phase 1: log + show console error only.
    console.error("[web-clipper] background clip failed:", err);
  }
});

async function clipFromBackground(
  tab: browser.tabs.Tab,
  selection: string,
): Promise<void> {
  const settings = await loadSettings();
  if (!settings.endpoint || !settings.apiKey) {
    throw new Error("Configure endpoint + API key in extension Options.");
  }
  const markdown = `# ${tab.title || "Clipped selection"}\n\n> ${selection}\n`;
  const body: ClipRequest = {
    settings: DEFAULT_PLUGIN_SETTINGS,
    title: tab.title || "Clipped selection",
    url: tab.url ?? "",
    markdown,
    selection,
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
  if (!response.path) {
    throw new ClipError(
      "Server returned 200 but no clip path in the response",
      200,
      "server",
    );
  }
}

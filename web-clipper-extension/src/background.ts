/**
 * Background script: the right-click menu item "Clip selection to hnotes".
 * There's no window to show a result in, so the extension's icon shows a mark
 * for a few seconds, and its tooltip says what happened.
 */

import { clipTab } from "./capture";
import { ext } from "./ext";
import { loadSettings } from "./types";

const CONTEXT_MENU_ID = "clip-selection-to-hnotes";
const DEFAULT_TITLE = "Clip to hnotes";
const BADGE_MS = 5000;

ext.runtime.onInstalled.addListener(() => {
  ext.contextMenus.create({
    id: CONTEXT_MENU_ID,
    title: "Clip selection to hnotes",
    contexts: ["selection"],
  });
});

ext.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_ID || tab?.id === undefined) return;
  try {
    const settings = await loadSettings();
    if (!settings.endpoint || !settings.apiKey) {
      throw new Error("Set endpoint and API key in Options.");
    }
    const path = await clipTab({ ...tab, id: tab.id }, "selection", settings, info.frameId);
    await showResult("✓", "#1f5a2c", `Clipped to ${path}`);
  } catch (err) {
    console.error("[web-clipper] clipping the selection failed:", err);
    await showResult("!", "#8a1a1a", `Not clipped: ${err instanceof Error ? err.message : err}`);
  }
});

async function showResult(mark: string, color: string, title: string): Promise<void> {
  await ext.action.setBadgeBackgroundColor({ color });
  await ext.action.setBadgeText({ text: mark });
  await ext.action.setTitle({ title });
  setTimeout(() => {
    void ext.action.setBadgeText({ text: "" });
    void ext.action.setTitle({ title: DEFAULT_TITLE });
  }, BADGE_MS);
}

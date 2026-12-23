/**
 * Read a tab and send it to hnotes, for the popup and the right-click menu.
 */

import { sendClip } from "./api";
import { ext } from "./ext";
import type { ClipMode, PageContent, Settings } from "./types";

/** Thrown when there's nothing to save. */
export class EmptyClipError extends Error {}

async function readTab(
  target: { tabId: number; frameIds?: number[] },
  mode: ClipMode,
): Promise<PageContent> {
  await ext.scripting.executeScript({ target, files: ["extract.js"] });
  const [first] = await ext.scripting.executeScript({
    target,
    func: ((m: ClipMode) => globalThis.hnotesExtract?.(m)) as unknown as () => void,
    args: [mode] as unknown as [],
  });
  if (!first?.result) throw new EmptyClipError("Could not read this page.");
  return first.result as unknown as PageContent;
}

/** Clip `tab` and return the path of the new note. */
export async function clipTab(
  tab: { id: number; url?: string; title?: string },
  mode: ClipMode,
  settings: Settings,
  frameId?: number,
): Promise<string> {
  const page = await readTab(
    { tabId: tab.id, ...(frameId ? { frameIds: [frameId] } : {}) },
    mode,
  );
  if (!page.markdown.trim()) {
    throw new EmptyClipError("Could not read any content from this page.");
  }
  const quoted = (text: string) =>
    text.split("\n").map((l) => (l.trim() ? `> ${l}` : ">")).join("\n");
  const response = await sendClip(settings.endpoint, settings.apiKey, settings.workspaceId, {
    title: tab.title || page.title,
    url: tab.url ?? "",
    markdown: mode === "selection" ? quoted(page.markdown) : page.markdown,
    selection: page.selection,
    clipped_at: new Date().toISOString(),
    tags: [],
    workspace: settings.workspaceSubfolder,
  });
  return response.path ?? "";
}

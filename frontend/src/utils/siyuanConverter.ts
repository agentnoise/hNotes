/**
 * siyuanConverter.ts — Main orchestrator for SiYuan export ZIP import.
 *
 * SiYuan export ZIP structure varies:
 *   Format A (flat): 20250722081930-ivjfgta/20250515201045-d96kief.sy
 *   Format B (wrappers): Active/20250722081930-ivjfgta/20250515201045-d96kief.sy
 *
 * Both handled by a simple rule: if a note's resolved folder path already
 * ends with its own title, the note is a "folder owner" — its overview note
 * goes at <folder>/.Title.md instead of <folder>/Title/.Title.md.
 *
 * Notes containing embedded databases (NodeAttributeView) also become folders
 * so the note and its database live in the same directory.
 */

import { unzipSync } from 'fflate';
import {
  convertSiyuanNote,
  buildBlockRefMap,
  buildAvRefMap,
  type AvRefMap,
  type SiyuanNode,
} from './siyuanTree';
import { convertSiyuanAvToHnotesdb } from './siyuanDb';
import { isImageAsset, getAssetTargetPath, sanitizeTitleForFilename } from './siyuanAssets';
import { initSqlJsOnce } from './siyuanDb';

export interface SiyuanConversionResult {
  files: File[];
  noteCount: number;
  databaseCount: number;
  assetCount: number;
  warnings: string[];
}

export function detectSiyuanExport(entries: string[]): 'siyuan' | 'generic' | 'unknown' {
  const hasSyFiles = entries.some((e) => e.endsWith('.sy'));
  const hasSiyuanDir = entries.some((e) => e.startsWith('.siyuan/'));

  if (hasSyFiles || hasSiyuanDir) return 'siyuan';
  if (entries.some((e) => e.endsWith('.md'))) return 'generic';
  return 'unknown';
}

export function isSiyuanId(segment: string): boolean {
  return /^\d{12,}-[a-z0-9]{4,}$/.test(segment);
}

export async function convertSiyuanZip(
  zipBuffer: ArrayBuffer,
  targetPath: string = '',
): Promise<SiyuanConversionResult> {
  await initSqlJsOnce();

  const warnings: string[] = [];
  const resultFiles: File[] = [];

  let entries: { [key: string]: Uint8Array };
  try {
    entries = unzipSync(new Uint8Array(zipBuffer));
  } catch (err) {
    throw new Error(
      `Failed to extract SiYuan ZIP: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const allKeys = Object.keys(entries);

  const syPaths = allKeys.filter(
    (k) => !k.endsWith('/') && k.endsWith('.sy') && !k.startsWith('.siyuan/'),
  );
  const avPaths = allKeys.filter(
    (k) => !k.endsWith('/') && k.endsWith('.json') && k.includes('storage/av/'),
  );
  const assetEntries = allKeys.filter(
    (k) => !k.endsWith('/') && isImageAsset(k),
  );

  console.log('[SiYuan Converter] .sy:', syPaths.length, 'AV:', avPaths.length, 'assets:', assetEntries.length);

  // Parse all .sy files → build ID→title map
  const syByPath = new Map<string, Record<string, unknown>>();
  const idToTitle = new Map<string, string>();
  const idToData = new Map<string, Record<string, unknown>>();
  const syPathToId = new Map<string, string>();

  for (const syPath of syPaths) {
    try {
      const text = new TextDecoder('utf-8').decode(entries[syPath].slice());
      const obj = JSON.parse(text) as Record<string, unknown>;
      const props = (obj.Properties ?? {}) as Record<string, string>;
      const id = (obj.ID ?? props.id ?? '') as string;
      const title = (props.title ?? 'Untitled') as string;

      syByPath.set(syPath, obj);
      idToTitle.set(id, title);
      idToData.set(id, obj);
      syPathToId.set(syPath, id);
      console.log(`[SiYuan Converter] .sy: ${syPath} → id=${id} title="${title}"`);
    } catch {
      warnings.push(`Failed to parse .sy file: ${syPath}`);
    }
  }

  // Determine which IDs have children (other .sy files under their ID directory)
  const idsWithChildren = new Set<string>();
  for (const syPath of syPaths) {
    const id = syPathToId.get(syPath);
    if (!id) continue;
    const lastSlash = syPath.lastIndexOf('/');
    const parentDir = lastSlash > 0 ? syPath.substring(0, lastSlash + 1) : '';
    const idPrefix = parentDir + id + '/';
    if (syPaths.some((sp) => sp.startsWith(idPrefix) && sp !== syPath)) {
      idsWithChildren.add(id);
    }
  }

  // Also detect notes that embed databases — these become folders too
  // so the note and its DB live in the same directory.
  const idsWithDbEmbeds = new Set<string>();
  for (const syPath of syPaths) {
    const obj = syByPath.get(syPath);
    if (!obj) continue;
    if (noteHasAvEmbed(obj)) {
      const id = syPathToId.get(syPath);
      if (id) idsWithDbEmbeds.add(id);
    }
  }

  // Parse AV JSON files
  const avObjects: { path: string; data: Record<string, unknown>; id: string }[] = [];
  for (const avPath of avPaths) {
    try {
      const text = new TextDecoder('utf-8').decode(entries[avPath].slice());
      const obj = JSON.parse(text) as Record<string, unknown>;
      const id = (obj.id as string) || '';
      avObjects.push({ path: avPath, data: obj, id });
    } catch {
      warnings.push(`Failed to parse AV file: ${avPath}`);
    }
  }

  // Build reference maps
  const blockRefs = buildBlockRefMap(Array.from(idToData.values()));
  const avRefs = buildAvRefMap(avObjects.map((a) => a.data));

  // Convert each .sy file to markdown
  let noteCount = 0;
  const avEmbedLocations = new Map<string, string>();

  for (const syPath of syPaths) {
    const obj = syByPath.get(syPath);
    if (!obj) continue;

    const id = syPathToId.get(syPath)!;
    const title = idToTitle.get(id) ?? 'Untitled';
    const sanitizedTitle = sanitizeTitleForFilename(title);
    const hasChildren = idsWithChildren.has(id);
    const hasDbEmbed = idsWithDbEmbeds.has(id);
    const isFolder = hasChildren || hasDbEmbed;

    // Resolve the parent folder path from the .sy file's directory structure
    const noteFolderPath = resolveNotePath(syPath, idToTitle, targetPath);

    // Key rule: if the folder path already ends with this note's title,
    // the note is a "folder owner" — its overview note goes directly
    // at noteFolderPath/.Title.md. No extra title-named subdirectory.
    const folderEndsWithTitle = noteFolderPath.split('/').pop() === sanitizedTitle;

    // Convert content
    const { markdown } = convertSiyuanNote(obj, blockRefs, avRefs, hasChildren);

    // Collect AV embed locations for database placement
    // The DB should be placed in the SAME folder as the note
    const noteFolder = folderEndsWithTitle ? noteFolderPath : joinPath(noteFolderPath, sanitizedTitle);
    collectAvReferences(obj, avRefs, noteFolder, avEmbedLocations);

    // Determine the .md target path
    let mdPath: string;
    if (isFolder && folderEndsWithTitle) {
      // Folder owner: folder already exists with this title.
      // Note goes at noteFolderPath/Title.md
      mdPath = joinPath(noteFolderPath, sanitizedTitle + '.md');
    } else if (isFolder) {
      // Regular folder: create Title/ subfolder, note at Title/Title.md
      mdPath = joinPath(noteFolderPath, sanitizedTitle, sanitizedTitle + '.md');
    } else {
      // Leaf note: Title.md in parent folder
      mdPath = joinPath(noteFolderPath, sanitizedTitle + '.md');
    }

    console.log(`[SiYuan Converter] ${syPath} → folder="${noteFolderPath}" isFolder=${isFolder} folderEndsWithTitle=${folderEndsWithTitle} → ${mdPath}`);

    const mdFile = new File([markdown], mdPath, { type: 'text/markdown' });
    resultFiles.push(mdFile);
    noteCount++;
  }

  // Convert AV databases
  let databaseCount = 0;
  const convertedAvs = new Set<string>();

  for (const { data: avObj, id: avId } of avObjects) {
    const avName = (avObj.name as string) || '';
    if (convertedAvs.has(avId)) continue;
    convertedAvs.add(avId);

    const defaultView = getAvDefaultView(avId, syByPath);

    try {
      const dbResult = await convertSiyuanAvToHnotesdb(avObj, defaultView, blockRefs);

      const embedNote = avEmbedLocations.get(avId);
      const dbFolder = embedNote || targetPath;
      const dbPath = joinPath(dbFolder, dbResult.name + '.hnotesdb');

      const dbArrayBuffer = dbResult.data.buffer.slice(
        dbResult.data.byteOffset,
        dbResult.data.byteOffset + dbResult.data.byteLength,
      ) as ArrayBuffer;
      const dbFile = new File([dbArrayBuffer], dbPath, {
        type: 'application/x-sqlite3',
      });
      resultFiles.push(dbFile);
      databaseCount++;
    } catch (err) {
      warnings.push(
        `Failed to convert database "${avName || avId}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // Import image assets
  let assetCount = 0;
  for (const assetPath of assetEntries) {
    const targetAssetPath = getAssetTargetPath(assetPath);
    const fullPath = joinPath(targetPath, targetAssetPath);
    const rawAsset = entries[assetPath].slice();
    const assetData = rawAsset.buffer.slice(rawAsset.byteOffset, rawAsset.byteOffset + rawAsset.byteLength) as ArrayBuffer;

    const assetFile = new File([assetData], fullPath, {
      type: guessImageMimeType(assetPath),
    });
    resultFiles.push(assetFile);
    assetCount++;
  }

  const result: SiyuanConversionResult = {
    files: resultFiles,
    noteCount,
    databaseCount,
    assetCount,
    warnings,
  };

  debugConversionResult(result);
  return result;
}

/** Check if a note's content tree contains NodeAttributeView embeds. */
function noteHasAvEmbed(node: Record<string, unknown>): boolean {
  const type = node.Type ?? (node.type as string);
  if (type === 'NodeAttributeView') return true;
  const children = node.Children ?? (node.children as SiyuanNode[] | undefined) ?? [];
  if (Array.isArray(children)) {
    for (const child of children) {
      if (noteHasAvEmbed(child as Record<string, unknown>)) return true;
    }
  }
  return false;
}

export function debugConversionResult(result: SiyuanConversionResult): void {
  const mdFiles = result.files.filter((f) => f.name.endsWith('.md'));
  const dbFiles = result.files.filter((f) => f.name.endsWith('.hnotesdb'));
  const assetFiles = result.files.filter((f) => !f.name.endsWith('.md') && !f.name.endsWith('.hnotesdb'));

  console.log('[SiYuan Converter] Conversion result:');
  console.log(`  Notes: ${result.noteCount}, Databases: ${result.databaseCount}, Assets: ${result.assetCount}`);
  console.log(`  Warnings: ${result.warnings.length}`);
  if (result.warnings.length > 0) {
    console.warn('  Converter warnings:', result.warnings);
  }
  console.log('  Markdown files:');
  for (const f of mdFiles) console.log(`    ${f.name}`);
  console.log('  Database files:');
  for (const f of dbFiles) console.log(`    ${f.name}`);
  console.log('  Asset files:');
  for (const f of assetFiles) console.log(`    ${f.name}`);
}

export function joinPath(...segments: string[]): string {
  return segments.filter((s) => s !== '').join('/');
}

/**
 * Resolve a .sy file path to a parent folder path by translating
 * SiYuan ID segments to titles.
 *
 * Handles Format A and Format B by detecting duplicate title segments
 * (when a notebook ID resolves to the same title as its parent directory).
 *
 * Rule: if a SiYuan ID resolves to the same title as the last already-resolved
 * segment, the ID is skipped — it represents the notebook root note whose
 * folder is already in the path.
 */
export function resolveNotePath(
  syPath: string,
  idToTitle: Map<string, string>,
  rootPath: string,
): string {
  const parts = syPath.split('/');
  const dirSegments = parts.slice(0, -1);

  const resolved: string[] = [];
  if (rootPath) resolved.push(rootPath);

  for (const segment of dirSegments) {
    if (isSiyuanId(segment)) {
      const title = idToTitle.get(segment);
      const sanitized = title ? sanitizeTitleForFilename(title) : segment;
      // Skip if resolved title duplicates the last segment
      // (Format B: "Active/<notebookId>/..." where notebookId→"Active")
      if (resolved.length > 0 && resolved[resolved.length - 1] === sanitized) {
        continue;
      }
      resolved.push(sanitized);
    } else {
      // Non-ID directory (like "Active" notebook wrapper) — preserve as-is
      resolved.push(sanitizeTitleForFilename(segment));
    }
  }

  return resolved.join('/');
}

function collectAvReferences(
  node: Record<string, unknown>,
  avRefs: AvRefMap,
  notePath: string,
  locations: Map<string, string>,
): void {
  const type = node.Type ?? (node.type as string);
  if (type === 'NodeAttributeView') {
    const avId = (node.AttributeViewID ?? '') as string;
    if (avId) {
      locations.set(avId, notePath);
    }
  }

  const children = node.Children ?? (node.children as SiyuanNode[] | undefined) ?? [];
  if (Array.isArray(children)) {
    for (const child of children) {
      collectAvReferences(child as Record<string, unknown>, avRefs, notePath, locations);
    }
  }
}

function getAvDefaultView(
  avId: string,
  syByPath: Map<string, Record<string, unknown>>,
): 'kanban' | 'table' {
  for (const data of syByPath.values()) {
    const view = findAvViewType(data, avId);
    if (view) return view;
  }
  return 'table';
}

function findAvViewType(
  node: Record<string, unknown>,
  targetAvId: string,
): 'kanban' | 'table' | null {
  const type = node.Type ?? (node.type as string);
  if (type === 'NodeAttributeView') {
    const avId = (node.AttributeViewID ?? '') as string;
    const avType = (node.AttributeViewType ?? 'table') as string;
    if (avId === targetAvId) {
      return avType === 'kanban' ? 'kanban' : 'table';
    }
  }

  const children = node.Children ?? (node.children as SiyuanNode[] | undefined) ?? [];
  if (Array.isArray(children)) {
    for (const child of children) {
      const result = findAvViewType(child as Record<string, unknown>, targetAvId);
      if (result) return result;
    }
  }
  return null;
}

function guessImageMimeType(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'application/octet-stream';
}
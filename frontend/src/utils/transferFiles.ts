/**
 * Files into a folder of the workspace, and out of it: what the file tree and
 * the Notebook layout's left page offer. A folder is a path, '' for the top
 * level. Everything reports to the user by itself.
 */
import { exportWorkspace } from '@api/client';
import { startImport } from '@stores/import.svelte';
import { showToast } from '@stores/toast.svelte';
import { getActiveWorkspace } from '@stores/workspaceStore.svelte';
import { IMPORTABLE_ACCEPT, openFilePicker, triggerBlobDownload } from './filePicker';
import { convertSiyuanZip, debugConversionResult, detectSiyuanExport } from './siyuanConverter';
import { extractMarkdownFiles, listZipEntries } from './zipExtractor';

const messageOf = (err: unknown, otherwise: string): string => (err instanceof Error ? err.message : otherwise);

/** Imports files that were chosen or dropped. */
export async function importInto(files: File[], folder: string, allTypes = false): Promise<void> {
  if (files.length) await startImport(files, folder || '.', getActiveWorkspace()?.root_path, allTypes);
}

export async function importFiles(folder: string): Promise<void> {
  await importInto(await openFilePicker({ accept: IMPORTABLE_ACCEPT, multiple: true }), folder);
}

export async function importFolder(folder: string): Promise<void> {
  await importInto(await openFilePicker({ directory: true }), folder);
}

/** The notes in a ZIP, or everything in one exported from SiYuan. */
export async function importZip(folder: string): Promise<void> {
  const [zip] = await openFilePicker({ accept: '.zip' });
  if (!zip) return;
  try {
    const data = await zip.arrayBuffer();
    if (detectSiyuanExport(listZipEntries(data)) === 'siyuan') {
      // Its links and pictures are written for the top level.
      if (folder) showToast('A SiYuan export can only be imported at the top level, not into a folder.');
      else await importSiyuan(data);
      return;
    }
    const notes = extractMarkdownFiles(data);
    if (notes.length) await importInto(notes, folder);
    else showToast('No markdown files found in ZIP archive');
  } catch (err) {
    showToast(messageOf(err, 'Could not read ZIP file'));
  }
}

async function importSiyuan(data: ArrayBuffer): Promise<void> {
  showToast('Converting SiYuan export...');
  const result = await convertSiyuanZip(data, '');
  debugConversionResult(result);
  if (result.files.length === 0) {
    showToast('No convertible content found in SiYuan export');
    return;
  }
  if (result.warnings.length > 0) console.warn('SiYuan import warnings:', result.warnings);
  showToast(`Converted ${result.noteCount} notes, ${result.databaseCount} databases, ${result.assetCount} images`);
  await importInto(result.files, '', true);
}

/** Downloads the notes of a folder, or of the whole workspace. */
export async function exportZip(folder: string): Promise<void> {
  try {
    const blob = await exportWorkspace(getActiveWorkspace()?.root_path, folder || undefined);
    triggerBlobDownload(blob, `${folder.split('/').pop() || 'workspace'}-export.zip`);
    showToast('Export complete');
  } catch (err) {
    showToast(messageOf(err, 'Export failed'));
  }
}

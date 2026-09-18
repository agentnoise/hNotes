/**
 * File picker utility — opens the native OS file picker via a hidden
 * `<input type="file">` element and returns the selected files.
 *
 * Uses a promise-based API so callers can `await` the user's selection.
 * The hidden input is created on demand and removed after selection,
 * so there are no lingering DOM elements.
 */

/** Options for the file picker. */
export interface FilePickerOptions {
  /** MIME types or extensions accepted by the file picker.
   *  Maps to the HTML `accept` attribute.
   *  Example: "image/*" or ".jpg,.jpeg,.png,.gif,.webp,.svg" */
  accept?: string;
  /** Whether multiple files can be selected. Default: false. */
  multiple?: boolean;
  /** Whether to allow directory selection (sets webkitdirectory attribute).
   *  When true, the picker opens a directory chooser instead of a file chooser.
   *  All files within the selected directory are returned with their
   *  `webkitRelativePath` set to preserve directory structure. */
  directory?: boolean;
}

/** Open the native OS file picker and return the selected files.
 *  Returns an empty array if the user cancels the dialog.
 *  Rejects only on unexpected errors (not on user cancellation). */
export function openFilePicker(options: FilePickerOptions = {}): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.style.display = 'none';

    if (options.accept) {
      input.accept = options.accept;
    }
    if (options.multiple) {
      input.multiple = true;
    }
    if (options.directory) {
      input.setAttribute('webkitdirectory', '');
    }

    let settled = false;

    const cleanup = () => {
      if (!settled) {
        settled = true;
        input.remove();
      }
    };

    input.addEventListener('change', () => {
      cleanup();
      const files = input.files ? Array.from(input.files) : [];
      resolve(files);
    });

    input.addEventListener('cancel', () => {
      cleanup();
      resolve([]);
    }, { once: true });

    document.body.appendChild(input);
    input.click();
  });
}

/** Detect whether a DragEvent represents an external file drag
 *  (files dragged from the OS) vs an internal application drag.
 *  External: dataTransfer has 'Files' type but NOT 'text/plain' (our internal drag data).
 *  Internal: dataTransfer has 'text/plain' (set by our handleDragStart). */
export function isExternalFileDrag(dataTransfer: DataTransfer): boolean {
  return dataTransfer.types.includes('Files') && !dataTransfer.types.includes('text/plain');
}

/** A File with an annotated relative path for import.
 *  When files are read from dropped directories via webkitGetAsEntry,
 *  we construct the full relative path (e.g. "myfolder/subdir/notes.md")
 *  and store it here since File.webkitRelativePath is read-only. */
export interface FileWithPath extends File {
  readonly _relativePath: string;
}

/**
 * Recursively read all files from a DataTransfer, including files inside
 * dropped directories. Uses the webkitGetAsEntry() API which returns
 * FileSystemEntry objects that can be traversed.
 *
 * When a folder is dragged from the OS, DataTransfer.files only contains
 * the folder entry itself (not its contents). webkitGetAsEntry() lets us
 * recursively enumerate all files within dropped directories.
 *
 * Each returned File object is annotated with a `_relativePath` property
 * preserving its path within the dropped directory structure.
 */
export async function readFilesFromDataTransfer(dataTransfer: DataTransfer): Promise<File[]> {
  const items = dataTransfer.items;
  if (!items || items.length === 0) return Array.from(dataTransfer.files);

  // Check if webkitGetAsEntry is available (all modern browsers support it)
  const firstEntry = items[0]?.webkitGetAsEntry?.();
  if (firstEntry === null || firstEntry === undefined) {
    return Array.from(dataTransfer.files);
  }

  const entries: (FileSystemEntry | null)[] = [];
  for (let i = 0; i < items.length; i++) {
    const entry = items[i].webkitGetAsEntry?.() ?? null;
    entries.push(entry);
  }

  const allFiles: File[] = [];
  const promises = entries.map((entry) => {
    // Skip null entries — there is no safe way to correlate
    // dataTransfer.items[i] with dataTransfer.files[i] since
    // non-file items (text, HTML) may occupy different indices.
    if (!entry) return Promise.resolve();
    return traverseEntry(entry, '', allFiles as FileWithPath[]);
  });

  await Promise.all(promises);
  return allFiles;
}

async function traverseEntry(
  entry: FileSystemEntry,
  path: string,
  results: FileWithPath[],
): Promise<void> {
  if (entry.isFile) {
    const fileEntry = entry as FileSystemFileEntry;
    const file = await new Promise<File>((resolve, reject) => {
      fileEntry.file(resolve, reject);
    });
    const relativePath = path ? path + file.name : file.name;
    const annotated = new File([file], relativePath, { type: file.type, lastModified: file.lastModified }) as FileWithPath;
    Object.defineProperty(annotated, '_relativePath', { value: relativePath, writable: false });
    results.push(annotated);
  } else if (entry.isDirectory) {
    const dirEntry = entry as FileSystemDirectoryEntry;
    const reader = dirEntry.createReader();
    const allEntries: FileSystemEntry[] = [];
    let batch: FileSystemEntry[];
    do {
      batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
        reader.readEntries(resolve, reject);
      });
      allEntries.push(...batch);
    } while (batch.length > 0);
    const dirPath = path + entry.name + '/';
    await Promise.all(allEntries.map((e) => traverseEntry(e, dirPath, results)));
  }
}

/** Extensions accepted by the standard "Import files" flow — markdown notes
 *  and PDF documents (§55; PDFs are a first-class file kind). Databases,
 *  whiteboards, and image assets come in via the SiYuan/all-files path. */
export const IMPORTABLE_EXTENSIONS = ['.md', '.markdown', '.pdf'] as const;

/** HTML `accept` string for the importable extensions. */
export const IMPORTABLE_ACCEPT = IMPORTABLE_EXTENSIONS.join(',');

/** Extract importable files (markdown + PDF) from a File[]. */
export function filterImportableFiles(files: File[]): File[] {
  return files.filter((f) => {
    const name = f.name.toLowerCase();
    return IMPORTABLE_EXTENSIONS.some((ext) => name.endsWith(ext));
  });
}

/** Trigger a browser download for a Blob by creating a temporary anchor element.
 *  Creates an object URL from the blob, sets it as the href of a temporary `<a>`
 *  element with the given filename, clicks it to trigger the download, then
 *  cleans up the element and revokes the URL. */
export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
# Import/Export UI

## Frontend Import Feature (v0.10.25–v0.10.29)

The frontend import feature allows users to import markdown files and folders into the hnotes workspace via menu actions or drag-and-drop.

### Entry Points

| Method                                        | Target Path          | Trigger                                        |
| --------------------------------------------- | -------------------- | ---------------------------------------------- |
| FileTree "+" menu → "📥 Import Files"         | `.` (workspace root) | File picker with `.md,.markdown` filter        |
| FileTree "+" menu → "📂 Import Folder"        | `.` (workspace root) | Directory picker (webkitdirectory)             |
| Folder context menu → "📥 Import Files Here"  | `node.path`          | File picker with `.md,.markdown` filter        |
| Folder context menu → "📂 Import Folder Here" | `node.path`          | Directory picker                               |
| Drag external files onto a folder node        | `node.path`          | Drop handler with `webkitGetAsEntry` traversal |
| Drag external files onto tree overlay         | `.` (workspace root) | Drop handler with `webkitGetAsEntry` traversal |

### Architecture

```
openFilePicker()          → File[] (with webkitRelativePath for directories)
readFilesFromDataTransfer() → FileWithPath[] (recursive directory traversal)
         ↓
startImport(files, targetPath, root?)
         ↓
filterMarkdownFiles() → .md/.markdown filter
         ↓
importNotes(files, targetPath, root) → FormData POST /api/v1/notes/import
         ↓
ImportModal.svelte (progress + results)
```

### Key Components

| Component      | File                            | Role                                                                                      |
| -------------- | ------------------------------- | ----------------------------------------------------------------------------------------- |
| Import store   | `stores/import.svelte.ts`       | State management: `isImporting`, `progress`, `imported`, `failed`, `error`, `showResults` |
| Import modal   | `components/ImportModal.svelte` | Displays progress bar and results summary                                                 |
| File picker    | `utils/filePicker.ts`           | `openFilePicker()` — native OS file/directory picker via `<input type="file">`            |
| Drag utilities | `utils/filePicker.ts`           | `isExternalFileDrag()` — distinguishes OS drag from internal drag                         |
|                |                                 | `readFilesFromDataTransfer()` — recursive directory read via `webkitGetAsEntry()`         |
|                |                                 | `filterMarkdownFiles()` — filters File[] to .md/.markdown only                            |
|                |                                 | `extractMarkdownFiles()` — filters DataTransfer FileList to .md/.markdown                 |
| Import API     | `api/client.ts`                 | `importNotes(files, targetPath, root?)` — multipart POST                                  |
| Types          | `types/index.ts`                | `ImportEntry`, `ImportFailure`, `ImportResponse`                                          |

### Drag-and-Drop Details

**Internal drag** (moving notes within the tree):

- `dataTransfer.types` contains `'text/plain'` (set by `handleDragStart`)
- Blue highlight (`.drag-over` class) on target folder

**External drag** (importing files from OS):

- `dataTransfer.types` contains `'Files'` but NOT `'text/plain'`
- Green highlight (`.drag-over-external` class) on target folder
- "Drop files to import" overlay on tree area when dragging over empty space

**Directory traversal for drag-and-drop:**

- `DataTransfer.files` does NOT enumerate folder contents — it only contains the folder entry itself
- `webkitGetAsEntry()` on `DataTransferItemList` returns `FileSystemEntry` objects that can be recursively traversed
- `readFilesFromDataTransfer()` uses `FileSystemFileEntry.file()` for files and `FileSystemDirectoryEntry.createReader().readEntries()` for directories
- Chrome returns max 100 entries per `readEntries()` call; the code loops until empty
- Each file is wrapped in a `FileWithPath` with `_relativePath` property since `File.webkitRelativePath` is read-only

### Backend Endpoint

`POST /api/v1/notes/import` — accepts multipart form with `target_path` text field and one or more file parts. See `documentation/import_api.md` for full details.

### CSS Custom Properties (Drag-and-Drop)

| Property                       | Light                      | Dark                       | Purpose                                       |
| ------------------------------ | -------------------------- | -------------------------- | --------------------------------------------- |
| `--color-drag-external`        | `rgba(16, 185, 129, 0.2)`  | `rgba(52, 211, 153, 0.25)` | Background for external file drop target      |
| `--color-drag-external-border` | `#10b981`                  | `#34d399`                  | Border/outline for external drop target       |
| `--color-drop-overlay-bg`      | `rgba(16, 185, 129, 0.08)` | `rgba(52, 211, 153, 0.1)`  | Background for "Drop files to import" overlay |
| `--color-drop-overlay-border`  | `#10b981`                  | `#34d399`                  | Border for overlay                            |
| `--color-drop-overlay-text`    | `#065f46`                  | `#6ee7b7`                  | Text color for overlay message                |

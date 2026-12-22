# Import/Export UI

## Frontend Import Feature (v0.10.25–v0.10.32)

The frontend import feature allows users to import markdown files and folders into the hnotes workspace via menu actions or drag-and-drop.

### Entry Points

| Method                                          | Target Path          | Trigger                                             |
| ----------------------------------------------- | -------------------- | --------------------------------------------------- |
| FileTree "+" menu → "📥 Import Files"           | `.` (workspace root) | File picker with `.md,.markdown` filter             |
| FileTree "+" menu → "📂 Import Folder"          | `.` (workspace root) | Directory picker (webkitdirectory)                  |
| FileTree "+" menu → "📦 Import from ZIP"        | `.` (workspace root) | File picker with `.zip` filter, client-side extract |
| FileTree "+" menu → "📤 Export as ZIP"          | `.` (workspace root) | `exportWorkspace()` — full workspace ZIP            |
| Folder context menu → "📥 Import Files Here"    | `node.path`          | File picker with `.md,.markdown` filter             |
| Folder context menu → "📂 Import Folder Here"   | `node.path`          | Directory picker                                    |
| Folder context menu → "📦 Import from ZIP Here" | `node.path`          | File picker with `.zip` filter, client-side extract |
| Folder context menu → "⬇️ Export as ZIP"        | `node.path`          | `exportWorkspace(root, path)` — folder ZIP          |
| Note context menu → "⬇️ Export Note"            | `node.path`          | `exportNote(path, root)` — raw .md download         |
| Folder ➕ menu → "📥 Import Files"              | `node.path`          | File picker with `.md,.markdown` filter             |
| Folder ➕ menu → "📂 Import Folder"             | `node.path`          | Directory picker                                    |
| Folder ➕ menu → "📦 Import from ZIP"           | `node.path`          | File picker with `.zip` filter, client-side extract |
| Folder ➕ menu → "⬇️ Export as ZIP"             | `node.path`          | `exportWorkspace(root, path)` — folder ZIP          |
| Drag external files onto a folder node          | `node.path`          | Drop handler with `webkitGetAsEntry` traversal      |
| Drag external files onto tree overlay           | `.` (workspace root) | Drop handler with `webkitGetAsEntry` traversal      |

### Architecture

```
openFilePicker()          → File[] (with webkitRelativePath for directories)
readFilesFromDataTransfer() → FileWithPath[] (recursive directory traversal)
ZIP file picker → extractMarkdownFiles() → File[] (from ZIP archive)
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
| ZIP extractor  | `utils/zipExtractor.ts`         | `extractMarkdownFiles()` — extracts .md/.markdown from ZIP archive (client-side)          |
|                |                                 | `extractAllFiles()` — extracts all non-hidden files from ZIP                              |
|                |                                 | `listZipEntries()` — lists entry names in a ZIP without extracting                        |
| Import API     | `api/client.ts`                 | `importNotes(files, targetPath, root?)` — multipart POST                                  |
| Export ZIP API | `api/client.ts`                 | `exportWorkspace(root?, path?)` — GET, returns ZIP Blob                                   |
| Export MD API  | `api/client.ts`                 | `exportNote(path, root?)` — GET, returns markdown text                                    |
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

### ZIP Import (v0.10.32)

Client-side ZIP extraction using [fflate](https://github.com/niccokunzmann/fflate) (~8KB gzipped). No backend ZIP dependency required.

**Flow:**

1. User picks a `.zip` file via `openFilePicker({ accept: '.zip' })`
2. ZIP is read as `ArrayBuffer` via `File.arrayBuffer()`
3. `extractMarkdownFiles(buffer)` decompresses the ZIP in-browser and returns `File[]` of `.md`/`.markdown` files
4. Files are passed to `startImport()` which forwards them to the backend like any other import

**Filtering:**

- `extractMarkdownFiles()` returns only `.md` and `.markdown` files
- Dot-prefixed paths (`.obsidian/`, `.git/`, `.siyuan/`, etc.) are automatically excluded — this handles ZIP exports from Obsidian, SiYuan, and similar tools without importing their metadata
- Directory entries (paths ending with `/`) are skipped

**Other ZIP utilities:**

- `extractAllFiles(buffer)` — returns all non-hidden files (images, JSON, etc.) — useful for future asset import
- `listZipEntries(buffer)` — returns entry names without extracting — useful for ZIP preview before import

### ZIP Export (v0.12.8/v0.10.34)

Backend `GET /api/v1/notes/export` provides two export formats: ZIP archive and raw markdown download.

**Backend:**

- Endpoint: `GET /api/v1/notes/export?format=<zip|md>&root=<workspace>&path=<subpath>`
- **ZIP mode** (`format=zip`, default):
  - Without `path`: exports entire workspace as a ZIP archive
  - With `path=<directory>`: exports all `.md`/`.markdown` files under that directory
  - With `path=<file.md>`: exports just that single file in a ZIP
  - Walks the directory, collecting `.md`/`.markdown` files, skipping dot-prefixed entries
  - Returns `Content-Type: application/zip` with `Content-Disposition: attachment; filename="<name>-export.zip"`
  - Supports `?root=` for workspace scoping
- **MD mode** (`format=md`):
  - `path` is required — the path to the note within the workspace
  - Returns raw markdown content with `Content-Type: text/markdown; charset=utf-8`
  - Returns `Content-Disposition: attachment; filename="<note.md>"`
  - Returns 400 if `path` is missing or points to a directory
  - Returns 400 if the file is not a `.md`/`.markdown` file
- Returns 400 for unsupported format values

**Frontend:**

- `exportWorkspace(root?, path?)` in `@api/client` — calls the ZIP endpoint, returns a `Blob`
- `exportNote(path, root?)` in `@api/client` — calls the MD endpoint, returns markdown text
- `handleExportZip(path?)` in `FileTree.svelte` — creates a download link via `URL.createObjectURL`, triggers download, then revokes the URL
- "📤 Export as ZIP" menu item in the FileTree "+" menu (whole workspace)
- "⬇️ Export Note" in note context menu — downloads raw `.md` file
- "⬇️ Export as ZIP" in folder context menu and ➕ menu — exports that folder's markdown files

// hnotes-frontend TypeScript interfaces
// Matches backend API v0.6.0 response/request schemas
// See documentation/api.md for full endpoint details

/** File/directory node in the hierarchical file tree */
export interface FileNode {
  name: string;
  path: string;
  is_dir: boolean;
  children: FileNode[] | null;
  modified?: number | null;
  created?: number | null;
  size?: number | null;
  /** Path to the folder's overview note (e.g., "projects/.projects.md").
   *  Only present on directory nodes. Null means no overview note exists yet. */
  overview_path?: string | null;
}

/** Trash entry returned when deleting a note/folder or listing trash */
export interface TrashEntry {
  id: string;
  original_path: string;
  is_dir: boolean;
  deleted_at: string;
}

/** Response from creating a new note or folder */
export interface CreateNoteResponse {
  path: string;
}

/** Response from updating a note's content */
export interface UpdateNoteResponse {
  path: string;
  modified: number;
}

/** Request body for moving/renaming a note or folder */
export interface MoveRequest {
  old_path: string;
  new_path: string;
}

/** Response from moving/renaming a note or folder */
export interface MoveResponse {
  path: string;
}

/** Request body for restoring a trash item */
export interface RestoreRequest {
  trash_id: string;
  target_path?: string;
}

/** Response from restoring a trash item */
export interface RestoreResponse {
  path: string;
}

/** Error response from the API */
export interface ApiError {
  error: string;
}

/** Tag with note count from the tag index */
export interface TagCount {
  tag: string;
  count: number;
}

/** Note info for a specific tag */
export interface TagNote {
  path: string;
  title: string;
}

/** Request body for creating a note or folder */
export interface CreateNoteRequest {
  path: string;
  content?: string;
  is_folder?: boolean;
}

/** Request body for updating a note */
export interface UpdateNoteRequest {
  content: string;
  expected_modified?: number;
}

/** A single CSS custom property with light and dark values */
export interface ThemeProperty {
  name: string;
  light: string;
  dark: string;
}

/** A user-created custom theme */
export interface CustomTheme {
  id: string;
  name: string;
  light: Record<string, string>;
  dark: Record<string, string>;
}

/** Summary of a custom theme returned by list endpoint */
export interface ThemeSummary {
  id: string;
  name: string;
  light_count: number;
  dark_count: number;
}

/** Active theme selection persisted by the backend */
export interface ActiveTheme {
  theme_id: string | null;
  mode: 'light' | 'dark';
}

/** Request body for creating a theme */
export interface CreateThemeRequest {
  name: string;
  light: Record<string, string>;
  dark: Record<string, string>;
}

/** Request body for updating a theme (partial) */
export interface UpdateThemeRequest {
  name?: string;
  light?: Record<string, string>;
  dark?: Record<string, string>;
}

/** Request body for setting active theme */
export interface SetActiveThemeRequest {
  theme_id: string | null;
  mode: 'light' | 'dark';
}

/** A named workspace with a root path and optional settings */
export interface Workspace {
  id: string;
  name: string;
  root_path: string;
  settings: Record<string, string>;
  created_at: number;
}

/** Request body for creating a workspace */
export interface CreateWorkspaceRequest {
  name: string;
  root_path: string;
  settings?: Record<string, string>;
}

/** Request body for updating a workspace (partial) */
export interface UpdateWorkspaceRequest {
  name?: string;
  root_path?: string;
  settings?: Record<string, string>;
}

/** Active workspace preference returned by GET /workspaces/active */
export interface ActiveWorkspace {
  workspace_id: string | null;
}

/** Single failure entry returned by batch operations */
export interface BatchFailure {
  path: string;
  error: string;
}

/** Response from POST /api/v1/batch/trash */
export interface BatchTrashResponse {
  succeeded: string[];
  failed: BatchFailure[];
}

/** Response from POST /api/v1/batch/move */
export interface BatchMoveResponse {
  succeeded: string[];
  failed: BatchFailure[];
}

/** Response from POST /api/v1/assets/upload */
export interface AssetUploadResponse {
  /** Relative path from the data root (or workspace root) to the uploaded file. */
  path: string;
}

/** A single asset in the list response from GET /api/v1/assets/list */
export interface AssetEntry {
  /** Relative path from the data root (or workspace root) to the asset file. */
  path: string;
  /** File name (last component of the path). */
  name: string;
  /** File size in bytes. */
  size: number;
}

/** Response from GET /api/v1/assets/list */
export interface AssetListResponse {
  assets: AssetEntry[];
}

/** Response from POST /api/v1/system/pick-directory */
export interface PickDirectoryResponse {
  /** Absolute path to the selected directory, or null if the user cancelled */
  path: string | null;
}

/** Search result from GET /api/v1/search */
export interface SearchResult {
  /** Relative path to the note */
  path: string;
  /** Human-readable title derived from filename */
  title: string;
  /** Snippet with &lt;mark&gt; highlighted match terms */
  snippet: string;
  /** Tantivy relevance score */
  score: number;
}

/** Response from GET /api/v1/search */
export interface SearchResponse {
  results: SearchResult[];
}

/** A single successfully imported file entry */
export interface ImportEntry {
  /** The original relative path as provided in the upload */
  original: string;
  /** The actual relative path after collision resolution */
  actual: string;
}

/** A single failed import entry */
export interface ImportFailure {
  /** The original relative path as provided in the upload */
  original: string;
  /** A user-facing error message */
  error: string;
}

/** Response from POST /api/v1/notes/import */
export interface ImportResponse {
  /** Files that were successfully imported */
  imported: ImportEntry[];
  /** Files that failed to import, with error messages */
  failed: ImportFailure[];
}

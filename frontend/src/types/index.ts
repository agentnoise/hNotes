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
  /** True if this is a .hnotesdb database file. False for notes and directories. */
  is_database?: boolean;
  /** True if this is a .whiteboard (Fabric.js) whiteboard file. False for notes,
   *  databases, and directories. */
  is_whiteboard?: boolean;
  /** True if this is a .wnote ("written note") file — a restricted
   *  whiteboard. Written notes reuse the whiteboard editor in a layout
   *  that swaps the dotted bg for ruled paper and hides shape / image
   *  / frame tools. */
  is_written_note?: boolean;
  /** True if this is a note with two headings or more. */
  has_headings?: boolean;
  /** True if this is a .pdf document (§55). Opens in the in-app PDF viewer. */
  is_pdf?: boolean;
  /** Per-object tile+glyph metadata (§11 redesign). `null`/absent means
   *  the item uses its default rendering: a grey folder-tile for folders,
   *  a chip-less quiet glyph for file leaves. */
  icon?: IconMeta | null;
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
export interface MoveResponse extends LinkReport {
  path: string;
}

/** What a move did to `[[links]]` elsewhere: paths of notes, databases and PDFs. */
export interface LinkReport {
  /** Links in these were pointed at the new path. */
  links_updated: string[];
  /** These still have a link that worked before the move and no longer does. */
  links_broken: string[];
}

/** A note, database or PDF comment that links to a file. */
export interface IncomingLink {
  path: string;
  /** The line with the link, or the first text of the database row. */
  text: string;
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
  /** Seconds until a rate-limit lockout ends. Present on 429 responses
   *  from /auth/login, /auth/setup, /auth/change-pincode. Absent on
   *  other 4xx/5xx responses. The frontend's `parseLoginError` reads
   *  this to drive the lock-screen countdown. */
  retry_after_seconds?: number;
  /** Stable machine-readable error code (e.g. `"MARKER_MISSING"`) used
   *  by the frontend to disambiguate 4xx variants without string-matching
   *  the human-readable `error` field. Optional — only emitted on
   *  endpoints that opt in. */
  code?: string;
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
  mode: 'light' | 'dark' | 'peaches' | 'midnight-mint' | 'ancient-bronze' | 'concrete-mahogany' | 'almanac-day' | 'almanac-night';
  /** Theme scope — controls whether themes apply globally or per-workspace.
   *  Persisted server-side so the toggle round-trips across machines. */
  scope: 'global' | 'per-workspace';
  /** Day/night toggle endpoints (preferred light + dark themes), persisted
   *  server-side for 'global' scope. Null = fall back to the built-in
   *  defaults. Under 'per-workspace' scope these live in workspace settings. */
  preferred_light?: string | null;
  preferred_dark?: string | null;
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
  mode: 'light' | 'dark' | 'peaches' | 'midnight-mint' | 'ancient-bronze' | 'concrete-mahogany' | 'almanac-day' | 'almanac-night';
}

/** A named workspace with a root path and optional settings */
export interface Workspace {
  id: string;
  name: string;
  root_path: string;
  settings: Record<string, string>;
  open_tabs?: string[] | null;
  active_tab?: string | null;
  created_at: number;
  /** Only on a create response that asked for starter folders: whether they
   *  were added (`false` when the folder wasn't empty). */
  starter_folders?: boolean;
}

/** Request body for creating a workspace.
 *
 *  When `initialize` is true and the target directory has no
 *  `.hnotes-workspace` sidecar, the backend writes one as part of the
 *  registration. Without `initialize`, a missing sidecar yields a 400
 *  response with `code: "MARKER_MISSING"`. The UI sends `initialize: true`
 *  because the choose-folder + name + create flow is itself the user's
 *  consent; API clients have to opt in explicitly. */
export interface CreateWorkspaceRequest {
  name: string;
  root_path: string;
  settings?: Record<string, string>;
  initialize?: boolean;
  /** §73 — start an empty folder with Inbox / Projects / Journal / Learning. */
  starter_folders?: boolean;
}

/** Request body for updating a workspace (partial). `initialize` has the
 *  same semantics as on create, but only applies when `root_path` is
 *  being changed. */
export interface UpdateWorkspaceRequest {
  name?: string;
  root_path?: string;
  settings?: Record<string, string>;
  open_tabs?: string[] | null;
  active_tab?: string | null;
  initialize?: boolean;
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
export interface BatchMoveResponse extends LinkReport {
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

/** Entry within a directory listing returned by /api/v1/system/list-directory */
export interface DirectoryEntry {
  name: string;
  is_dir: boolean;
}

/** Response from GET /api/v1/system/list-directory */
export interface ListDirectoryResponse {
  /** Canonical absolute path that was listed */
  path: string;
  /** Parent directory, or null when at the filesystem root */
  parent: string | null;
  entries: DirectoryEntry[];
}

/** Response from GET /api/v1/system/storage-check */
export interface StorageCheck {
  /** False when files in the folder are lost with the server's container. */
  kept: boolean;
  data_dir: string;
  data_dir_kept: boolean;
}

/** Request body for POST /api/v1/system/create-directory */
export interface CreateDirectoryRequest {
  parent: string;
  name: string;
}

/** Response from POST /api/v1/system/create-directory */
export interface CreateDirectoryResponse {
  /** Canonical absolute path of the newly-created directory */
  path: string;
}

/** §51 search mode. `hybrid` fuses lexical + semantic (RRF). */
export type SearchMode = 'lexical' | 'semantic' | 'hybrid';

/** Search result from GET /api/v1/search */
export interface SearchResult {
  /** Relative path to the note */
  path: string;
  /** Human-readable title derived from filename */
  title: string;
  /** Snippet with &lt;mark&gt; highlighted match terms */
  snippet: string;
  /** Relevance score (Tantivy BM25, cosine, or fused RRF depending on mode) */
  score: number;
  /** §51 — why this result surfaced. Absent on older/lexical-only responses. */
  match_type?: SearchMode;
  /** §51 — the matched passage, present on semantic/hybrid matches. */
  chunk_snippet?: string;
  /** For a PDF: the page that matched. Absent when its name did. */
  page?: number;
  /** For a PDF: the comment or highlight that matched. */
  anno?: string;
}

/** Response from GET /api/v1/search */
export interface SearchResponse {
  results: SearchResult[];
  /** New PDFs are still being read: a later search may find more. */
  reading_pdfs?: boolean;
  /** §51 — the mode actually used (may be `lexical` when semantic is off). */
  mode?: SearchMode;
}

/** A related-note neighbour from GET /api/v1/embeddings/related (§51). */
export interface RelatedNote {
  path: string;
  title: string;
  score: number;
  snippet: string;
}

/** Response from GET /api/v1/embeddings/status (§51). */
export interface EmbeddingsStatus {
  enabled: boolean;
  indexed: number;
  notes: number;
  model: string | null;
  dim: number | null;
  last_reindex: number | null;
}

/** §55 Phase 2 — a PDF annotation. Sticky notes carry a page-relative (0..1)
 *  position; highlights carry text quads (Phase 2b). Stored in a JSON sidecar
 *  per PDF. */
export interface PdfAnnotation {
  id: string;
  type: 'highlight' | 'note';
  /** 1-based page number. */
  page: number;
  /** Hex color. */
  color: string;
  /** Optional comment (markdown + wikilinks). */
  comment: string;
  created_at: number;
  updated_at: number;
  /** Highlights (Phase 2b): one or more page-normalized rects covering the
   *  selected text, each `[x0, y0, x1, y1]` with components 0..1 (survives
   *  zoom / re-render). One rect per line of the selection. */
  text_range?: { rects: number[][] };
  selected_text?: string;
  /** Sticky notes: page-relative position, each component 0..1. */
  position?: { x: number; y: number };
}

/** The per-PDF annotation sidecar document (§55). */
export interface PdfAnnotationsDoc {
  schema_version: number;
  pdf_path: string;
  annotations: PdfAnnotation[];
}

/** §62 — workspace git repo status. */
export interface GitStatus {
  initialized: boolean;
  dirty: boolean;
  changed: number;
  commits: number;
  head_summary: string | null;
  /** Commits ahead of origin (unpushed); 0 without a fetched upstream. */
  ahead: number;
  /** Commits behind origin (unpulled); reflects the last fetch. */
  behind: number;
}

/** One commit in a §62 history listing. */
export interface GitCommit {
  /** Short id (display). */
  id: string;
  /** Full id (for diff/restore requests). */
  full_id: string;
  summary: string;
  author: string;
  /** Unix epoch seconds. */
  timestamp: number;
}

/** Response from POST /api/v1/git/commit (§62). */
export interface GitCommitResponse {
  /** Short id of the new commit, or null when there was nothing to commit. */
  committed: string | null;
  status: GitStatus;
}

/** Remote config for a workspace (§62 Phase 2). The token is never returned. */
export interface GitRemoteInfo {
  /** The configured "origin" URL, or null. */
  url: string | null;
  /** HTTPS auth username (defaults to `git` server-side when unset). */
  username: string | null;
  /** Whether an encrypted push token is stored. */
  has_token: boolean;
}

/** Response from POST /api/v1/git/push (§62 Phase 2). */
export interface GitPushResponse {
  /** The branch that was pushed. */
  branch: string;
}

/** Response from POST /api/v1/git/pull (§62 Phase 2b/2c). */
export interface GitPullResponse {
  branch: string;
  /** False when already up to date. */
  changed: boolean;
  /** A last-writer-wins merge commit was created (local and remote diverged). */
  merged: boolean;
  /** Paths that conflicted — local kept, remote saved as `<path>.conflict`. */
  conflicts: string[];
  status: GitStatus;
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

// ============================================================
// Database types (In-Note Databases feature)
// ============================================================

/** Column type enum matching backend ColumnType */
export type ColumnType = 'text' | 'number' | 'select' | 'multi_select' | 'date' | 'checkbox' | 'url' | 'note_link';

/** A single column definition */
export interface ColumnDef {
  id: string;
  name: string;
  /** Matches ColumnType string values */
  type: ColumnType;
  /** Options for select and multi_select column types */
  options?: string[];
}

/** Sort configuration for a database view */
export interface SortConfig {
  column_id: string;
  direction: 'asc' | 'desc';
}

/** Filter configuration for a database view */
export interface FilterConfig {
  column_id: string;
  operator: string;
  value: unknown;
}

/** Database schema (name, columns, view settings) */
export interface DatabaseSchema {
  name: string;
  columns: ColumnDef[];
  default_view: string;
  /** False when the user said its rows aren't tasks. Older servers leave it out. */
  tasks?: boolean;
  sort?: SortConfig | null;
  filters: FilterConfig[];
}

/** A single row in a database */
export interface DatabaseRow {
  id: string;
  fields: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

/** A .hnotesdb database — schema + rows. Backed by SQLite on disk. */
export interface HnotesDatabase {
  schema: DatabaseSchema;
  rows: DatabaseRow[];
  created_at: string;
  updated_at: string;
}

/** Response from POST /api/v1/databases — includes the database plus its file path */
export interface CreateDatabaseResponse extends HnotesDatabase {
  /** Relative path without .hnotesdb extension, e.g. "projects/tracker" */
  path: string;
}

/** Request body for POST /api/v1/databases — create a new database */
export interface CreateDatabaseRequest {
  name: string;
  /** Target folder path relative to workspace root. Defaults to root. */
  path?: string;
  columns?: ColumnDefRequest[];
}

/** Request body for POST /api/v1/whiteboards — create a new .whiteboard file */
export interface CreateWhiteboardRequest {
  /** Human-readable name. Defaults to "Untitled Whiteboard" server-side. */
  name?: string;
  /** Folder path relative to workspace root. Defaults to root. */
  parent_path?: string;
}

/** Response from POST /api/v1/whiteboards — the created file's relative path */
export interface CreateWhiteboardResponse {
  /** Relative path including extension, e.g. "projects/my-whiteboard.whiteboard" */
  path: string;
}

/** Opaque whiteboard document JSON ({"kind":"whiteboard","fabric":{...}}).
 *  The frontend does not validate the internal Fabric.js schema,
 *  but the `kind` discriminator provides a basic sanity check on load. */
export type WhiteboardData = {
  kind: 'whiteboard';
  fabric: unknown;
  /** §46 — `[a, b, c, d, e, f]` viewport transform restored on load.
   *  Optional for boards saved before pan/zoom was added. */
  viewport?: number[];
  /** §58 — `'notebook'` for files served from the `.notebook` route,
   *  absent (= `'standard'`) for regular whiteboards. The editor
   *  uses this to switch into restricted notebook layout. */
  mode?: 'standard' | 'notebook';
};

/** Request body for POST /api/v1/written-notes — create a new .wnote file. */
export interface CreateWrittenNoteRequest {
  /** Human-readable name. Defaults to "Untitled Written Note" server-side. */
  name?: string;
  /** Folder path relative to workspace root. Defaults to root. */
  parent_path?: string;
}

/** Response from POST /api/v1/written-notes — the created file's relative path. */
export interface CreateWrittenNoteResponse {
  /** Relative path including extension, e.g. "projects/my-note.wnote". */
  path: string;
}

/** Written-note JSON shape — identical to a whiteboard, with
 *  `mode: 'notebook'` baked in by the create endpoint's template.
 *  The mode value is kept as the string "notebook" for backward
 *  compatibility with the editor's branching. Aliased so the API
 *  client stays free of `as` casts. */
export type WrittenNoteData = WhiteboardData;

/** Column definition in a create/update request */
export interface ColumnDefRequest {
  name: string;
  type: string;
  options?: string[];
}

/** Update fields for an existing column (used in update_columns) */
export interface ColumnUpdateRequest {
  options?: string[];
}

/** Request body for PUT /api/v1/databases/*path — update schema or rows */
export interface UpdateDatabaseRequest {
  name?: string;
  add_columns?: ColumnDefRequest[];
  rename_columns?: Record<string, string>;
  remove_columns?: string[];
  reorder_columns?: string[];
  update_columns?: Record<string, ColumnUpdateRequest>;
  default_view?: string;
  /** Whether the rows may count as tasks */
  tasks?: boolean;
  sort?: SortConfig | null;
  filters?: FilterConfig[];
  /** Batch row updates (optional, for multi-row updates in a single request) */
  row_updates?: RowUpdate[];
  /** Direct field values for a single-row PUT (PUT /databases/path/rows/row_id) */
  fields?: Record<string, unknown>;
}

/** A batch row update within an UpdateDatabaseRequest */
export interface RowUpdate {
  /** Row ID to update */
  row_id: string;
  /** Field values to update */
  fields: Record<string, unknown>;
}

/** Request body for POST /api/v1/databases/*path/rows — create a row */
export interface CreateRowRequest {
  fields?: Record<string, unknown>;
}

/** Request body for PUT /api/v1/databases/*path/rows/:row_id — update a row */
export interface UpdateRowRequest {
  fields: Record<string, unknown>;
}

/** Request body for POST /api/v1/databases/*path/reorder — reorder rows */
export interface ReorderRowsRequest {
  row_ids: string[];
}

/** A row as `rows/delete` returns it; `rows/restore` takes it back. */
export interface DeletedRow extends DatabaseRow {
  position: number;
}

/** Request body for POST /api/v1/databases/*path/query — embed dbquery.
 *  Single-source: omit `from`. Multi-source: `from` lists every `@from`
 *  entry the user wrote (literals or globs); the server expands them and
 *  unions rows across every matching database. `on_missing` controls what
 *  happens when one of the matched databases doesn't have a referenced
 *  `[Name]` column. */
export interface DbQueryRequest {
  sql: string;
  /** Multi-source `@from` entries. Empty/absent → single-source mode. */
  from?: string[];
  /** "skip" (default — drop the DB into `skipped`) or "error" (fail loudly). */
  on_missing?: 'skip' | 'error';
}

/** A single result column descriptor returned by the embed query endpoint.
 *  `col_id` and `type` are populated when the projected name matches a known
 *  column in the underlying database; otherwise they're null (e.g. for
 *  computed expressions like `1 + col_x` or aggregate results). */
export interface DbQueryColumn {
  name: string;
  col_id: string | null;
  type: ColumnType | null;
  /** Options for select/multi_select columns. Empty for other types and for
   *  computed expressions. */
  options: string[];
}

/** Response body for POST /api/v1/databases/*path/query.
 *  `editable` indicates the embedded view can offer inline cell edits.
 *  `injected_row_id` indicates `_row_id` was prepended to the projection by the
 *  backend (so the embed knows the first column is hidden plumbing).
 *  `sources` lists every database the query was actually run against (a
 *  single path in single-source mode; many in multi-source mode). `skipped`
 *  enumerates the matched databases that couldn't be queried — typically
 *  because they didn't have a referenced `[Name]` column. The frontend
 *  dispatches on `sources.length > 1` to render the source column. */
export interface DbQueryResponse {
  columns: DbQueryColumn[];
  rows: unknown[][];
  editable: boolean;
  injected_row_id: boolean;
  sources: string[];
  skipped: { path: string; reason: string }[];
}

/** §67 unified /query result — the database response shape plus a `source`
 *  discriminator (`notes` rows carry a hidden `_path` column for navigation;
 *  `database` rows may carry `_row_id` for editing). */
export interface UnifiedQueryResponse extends DbQueryResponse {
  source: 'notes' | 'database';
}

/** Supported dataviz chart types */
export type DatavizChartType = 'bar' | 'line' | 'pie' | 'scatter' | 'area' | 'table' | 'heatmap' | 'treemap';

/** Configuration parsed from a `dataviz` fenced code block */
export interface DatavizConfig {
  chart: DatavizChartType;
  x: string;
  y: string;
  [key: string]: string;
}

/** Returns true if a file path is a .hnotesdb database file */
export function isHnotesdb(path: string): boolean {
  return path.endsWith('.hnotesdb');
}

// ============================================================
// Template types (Templates feature)
// ============================================================

/** Template type matching backend TemplateType enum (lowercase) */
export type TemplateType = 'note' | 'database' | 'folder';

/** A single template entry returned by GET /api/v1/templates */
export interface TemplateEntry {
  name: string;
  path: string;
  type: TemplateType;
}

/** Response from GET /api/v1/templates */
export interface ListTemplatesResponse {
  notes: TemplateEntry[];
  databases: TemplateEntry[];
  folders: TemplateEntry[];
}

/** Request body for POST /api/v1/templates — create a template from an existing item */
export interface CreateTemplateRequest {
  source_path: string;
  source_type: TemplateType;
}

/** Response from POST /api/v1/templates — the created template metadata */
export interface CreateTemplateResponse {
  template: TemplateEntry;
}

/** Request body for POST /api/v1/templates/instantiate — create item from template */
export interface InstantiateTemplateRequest {
  template_path: string;
  name: string;
  parent_path?: string;
}

/** Response from POST /api/v1/templates/instantiate — the created item path */
export interface InstantiateTemplateResponse {
  path: string;
}

// ============================================================
// Type guards for ColumnType validation
// ============================================================

const VALID_COLUMN_TYPES: ColumnType[] = [
  'text', 'number', 'select', 'multi_select', 'date', 'checkbox', 'url', 'note_link',
];

/** Type guard: check if a string is a valid ColumnType */
export function isColumnType(value: string): value is ColumnType {
  return VALID_COLUMN_TYPES.includes(value as ColumnType);
}

/** Get the default value for a column type (matches backend default_value_for_type) */
export function defaultCellValue(columnType: ColumnType): unknown {
  switch (columnType) {
    case 'text': return '';
    case 'number': return 0;
    case 'select': return '';
    case 'multi_select': return [];
    case 'date': return '';
    case 'checkbox': return false;
    case 'url': return '';
    case 'note_link': return '';
    default: return '';
  }
}

// ============================================================
// Icon & Emoji Set types (Custom Icons feature)
// ============================================================

/** §11 redesign: tile+glyph metadata per object. Both fields nullable.
 *  Color names and glyph names are validated client-side via
 *  `@constants/iconGlyphs` allow-lists. */
export interface IconMeta {
  color: string | null;
  glyph: string | null;
}

/** Response from GET /api/v1/icons — flat path → IconMeta map. */
export interface IconsMap {
  [path: string]: IconMeta;
}

/** Response from PUT /api/v1/icons/*path — icon entry after set/remove. */
export interface IconEntry {
  path: string;
  icon: IconMeta | null;
}

/** Request body for PUT /api/v1/icons/*path */
export interface SetIconRequest {
  icon: IconMeta | null;
}

// ============================================================
// AI Integration types
// ============================================================

/** AI provider configuration stored server-side */
export interface AiConfig {
  provider: string | null;
  endpoint: string | null;
  model: string | null;
  /** API key for providers that require one (Anthropic). Plaintext on disk. */
  api_key?: string | null;
  options: Record<string, number | string> | null;
}

/** Model info returned by GET /api/v1/ai/models */
export interface ModelInfo {
  name: string;
  size?: number;
  modified_at?: string;
}

/** Conversation summary returned by list endpoint */
export interface ConversationSummary {
  id: string;
  title: string | null;
  model: string;
  created_at: number;
  updated_at: number;
}

/** Full conversation with messages */
export interface Conversation extends ConversationSummary {
  messages: Message[];
}

/** Chat message */
export interface Message {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  /** Reasoning text streamed alongside content. Surfaced from Anthropic's
   *  thinking blocks and from `<think>...</think>` tags in Ollama responses. */
  thinking?: string;
  token_count?: TokenCount;
  context_notes?: string[];
  tool_calls?: ToolCall[];
  /** Structured tool-call rounds for multi-step responses — present on freshly
   *  streamed assistant messages; absent on messages loaded from conversation history. */
  rounds?: ToolCallRound[];
}

/** Token count from provider */
export interface TokenCount {
  prompt: number;
  completion: number;
}

/** Tool call from LLM response */
export interface ToolCall {
  function: {
    name: string;
    arguments: Record<string, unknown> | null;
  };
}

/** Tool result from backend */
export interface ToolResult {
  name: string;
  success: boolean;
  result: Record<string, unknown>;
}

/** One round of tool calls + their results within a multi-step AI response */
export interface ToolCallRound {
  tool_calls: ToolCall[];
  tool_results: ToolResult[];
}

/** Chat chunk streamed via SSE */
export interface ChatChunk {
  role?: string;
  content?: string;
  /** Reasoning text (Anthropic thinking blocks / Ollama `<think>` tags).
   *  Empty/omitted when the chunk has no thinking content. */
  thinking?: string;
  done?: boolean;
  tool_calls?: ToolCall[];
  tool_results?: ToolResult[];
  token_count?: { prompt?: number; completion?: number };
  error?: string;
}

/** Request body for POST /api/v1/ai/chat */
export interface ChatRequestApi {
  conversation_id: string;
  content: string;
  context_notes?: string[];
  model?: string;
  /** §51 — request RAG retrieval of relevant note passages (semantic search
   *  must be enabled for the workspace; ignored otherwise). */
  use_rag?: boolean;
}

/** Request body for POST /api/v1/ai/conversations */
export interface CreateConversationRequest {
  model: string;
}

/** Request body for POST /api/v1/ai/complete */
export interface CompletionRequestApi {
  prompt: string;
  system?: string;
  selected_text?: string;
  model?: string;
}

/** Response from POST /api/v1/ai/complete */
export interface CompletionResponseApi {
  content: string;
  token_count?: { prompt?: number; completion?: number };
}

export type ApiKeyPermission = 'read' | 'write' | 'admin';

export interface ApiKeySummary {
  id: string;
  label: string;
  key_prefix: string;
  permissions: ApiKeyPermission[];
  created_at: string;
  expires_at?: string | null;
}

export interface ListApiKeysResponse {
  keys: ApiKeySummary[];
}

export interface CreateApiKeyRequest {
  label: string;
  permissions: ApiKeyPermission[];
  expires_at?: string | null;
}

export interface CreateApiKeyResponse {
  id: string;
  key: string;
}

export interface PluginSummary {
  id: string;
  name: string;
  version: string;
  description: string;
  enabled: boolean;
  status: 'enabled' | 'disabled' | string;
  has_server: boolean;
  has_client: boolean;
  /** §81 — installed before client model A and relies on client JS, which
   *  is no longer run: the plugin needs an update. */
  legacy_client?: boolean;
  /** §82 — its server WASM was built for the host interface before v1 and
   *  isn't run: the plugin needs an update. */
  legacy_server?: boolean;
}

export interface ListPluginsResponse {
  plugins: PluginSummary[];
}

/** §70 — a plugin as listed in the store registry. */
export interface RegistryPlugin {
  id: string;
  name: string;
  description: string;
  author: string;
  category: string;
  icon: string | null;
  /** Requested permissions, shown before install. */
  permissions: string[];
  latest: string;
  versions: RegistryVersion[];
}

export interface RegistryVersion {
  version: string;
  min_host: string | null;
  download: string;
  sha256: string;
}

/** §70 — response from GET /api/v1/plugin-registry. */
export interface PluginRegistryResponse {
  /** False when no registry source is configured. */
  configured: boolean;
  updated: string;
  plugins: RegistryPlugin[];
  /** Why nothing is listed (unreachable index, failed signature check). */
  error?: string;
}

export interface PluginDetailResponse {
  id: string;
  name: string;
  version: string;
  description: string;
  permissions: string[];
  enabled: boolean;
  status: string;
  has_server: boolean;
  has_client: boolean;
  /** §81 — see PluginSummary.legacy_client. */
  legacy_client?: boolean;
  /** §82 — see PluginSummary.legacy_server. */
  legacy_server?: boolean;
  /** The current workspace's (non-secret) settings. */
  settings: Record<string, string>;
  /** §79 — names of the secret settings saved for this workspace. */
  secrets_set?: string[];
  /** Server-side config — present when the plugin has a WASM module. */
  server?: { wasm: string; endpoints?: string[] };
  /** §81 — what the plugin adds to the app, declared in its manifest. */
  client?: PluginClientConfig;
  /** Setting *definitions* from the manifest. The Settings UI uses this to
   *  render an auto-form when the plugin doesn't ship a custom panel. */
  setting_defs?: PluginSettingDef[];
}

/** §81 client model A: declared in the manifest, run by hnotes. Commands and
 *  endpoint fences call the plugin's server; views are HTML files shown in a
 *  sandboxed frame. */
export interface PluginClientConfig {
  /** Before §81: client JS (no longer run). */
  js?: string;
  slash_commands?: PluginSlashCommandDef[];
  commands?: PluginCommandDef[];
  fences?: PluginFenceDef[];
  settings_view?: string;
  /** File types the plugin opens as a page (clicked in the file tree). */
  viewers?: PluginFileViewerDef[];
}

/** Open files with these extensions (no dot) in the plugin's sandboxed view. */
export interface PluginFileViewerDef {
  extensions: string[];
  view: string;
  /** What the file type is called, e.g. "3D model". */
  label?: string;
}

export interface PluginSlashCommandDef {
  id: string;
  label: string;
  description?: string;
  icon?: string;
  endpoint: string;
}

export interface PluginCommandDef {
  id: string;
  title: string;
  endpoint: string;
}

/** Exactly one of `endpoint` / `view`. */
export interface PluginFenceDef {
  language: string;
  endpoint?: string;
  view?: string;
}

export type PluginSettingType = 'string' | 'number' | 'boolean' | 'select' | 'list';

export interface PluginSettingDef {
  key: string;
  label: string;
  type: PluginSettingType;
  required?: boolean;
  /** Initial value if no stored setting exists. Boolean, number, or string. */
  default?: string | number | boolean | null;
  /** Choices for `type: "select"`. */
  options?: string[];
  /** §79 — kept on the server, never sent back (tokens, API keys). Keys
   *  `<key>:<suffix>` are items of it (one secret per list item). */
  secret?: boolean;
  /** §81 — the fields of each item of a `list` setting. The value is a JSON
   *  array of items with an `id`; a secret field of an item is the secret
   *  `<list>.<field>:<item id>`. */
  fields?: PluginSettingDef[];
}

// ── Auth (pincode + session) ──

export interface AuthStatusResponse {
  pincode_set: boolean;
  /** Whether the request's session cookie is currently valid. Optional for
   *  backward compatibility with older backends (treated as false). */
  authenticated?: boolean;
  /** Signed in with a PIN set before 0.63, when 4 digits were enough. */
  short_pin?: boolean;
}

export interface SetupPincodeRequest {
  pin: string;
}

export interface LoginRequest {
  pin: string;
  remember?: boolean;
}

export interface ChangePincodeRequest {
  current_pin: string;
  new_pin: string;
}

/** Response envelope returned by /auth/setup, /auth/login, /auth/logout,
 *  and /auth/change-pincode. The backend always returns { ok: true } on
 *  success; failure paths surface as ApiRequestError. */
export interface AuthResponse {
  ok: boolean;
}

/** §74 — POST /projects response. */
export interface CreateProjectResponse {
  /** The new project folder. */
  path: string;
  /** Its folder page (overview note). */
  page: string;
  /** True when the built-in Project template was created for this call. */
  template_created: boolean;
}

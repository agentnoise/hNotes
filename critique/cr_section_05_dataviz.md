# Code Review — Section 5: Dataviz/Diagram/Mindmap storage

**Reviewed:** 2026-06-02
**Scope:** `src/databases/*.rs` (3,479 LOC: mod/path_resolve/query/sqlite/storage) + `src/api/canvas_files.rs` (161 LOC) + `src/api/whiteboards.rs` (211 LOC) + `src/api/diagrams.rs` (211 LOC)
**Approach:** Strategic reads (skim for anti-patterns in 5 focus areas, deep-read suspicious areas)
**Severity:** P1 (critical) / P2 (important) / P3 (nice-to-have)

---

## Summary

The database layer is the strongest part of the codebase: SQLite is used correctly (WAL mode, foreign keys, per-transaction atomicity, parameterized queries, sqlparser AST validation, plus a defense-in-depth SQLite authorizer in `open_db_readonly`). The `quote_ident` helper correctly escapes identifiers per SQL standard. The "diff schema and apply via single transaction" pattern in `write_database_atomic` is the right way to do partial schema migration.

The biggest issues are:
1. **P1: Two `slug_from_name` implementations with different behavior** — `databases/mod.rs:173-195` and `canvas_files.rs:14-32` differ on how non-alphanumeric characters are treated (dropped vs replaced with hyphen). This causes subtle filename mismatches when a user creates a database called "test'foo" vs a whiteboard called "test'foo".
2. **P1: `walk_for_databases` opens every `.hnotesdb` file serially on every list call** — a workspace with 1000 databases blocks the call for as long as SQLite takes to open 1000 files.
3. **P2: No connection pooling** — every API request opens a new SQLite connection, sets pragmas, runs bootstrap. Wasted work on high-traffic databases.

---

## Findings

### Security

#### [P1-001] Two `slug_from_name` implementations with different behavior
**Status:** Open (cross-section; Section 1 noted the duplication)
**Files:** `src/databases/mod.rs:173-195`, `src/api/canvas_files.rs:14-32`
**Issue:** Same function name, different semantics:
- `databases/mod.rs:173-195`: Only space, `-`, and `_` become hyphens. Other characters are silently *dropped* (`result.push(ch)` is in the `is_alphanumeric` branch; the `else if` only matches those three chars).
- `canvas_files.rs:14-32`: ANY non-alphanumeric character becomes a hyphen.

Examples of differing output:
- `"test'foo"` → `databases` produces `"testfoo"`, `canvas_files` produces `"test-foo"`
- `"a.b.c"` → `databases` produces `"abc"`, `canvas_files` produces `"a-b-c"`
- `"foo!bar"` → `databases` produces `"foobar"`, `canvas_files` produces `"foo-bar"`

This means the same user-visible name produces different filenames depending on which API they use. A user creating a database called `"Q1 '25 Plan"` and a whiteboard with the same name will get files `q1-25-plan.hnotesdb` and `q1-25-plan.whiteboard` — OK, those match by coincidence. But `"Q1.25 Plan"` would produce `q125-plan.hnotesdb` and `q1-25-plan.whiteboard` — different!

**Fix:** Consolidate to one function. The canvas_files behavior (any non-alphanumeric → hyphen) is more user-friendly because it preserves word boundaries from punctuation. Move it to `databases/mod.rs` and have `canvas_files.rs` use it:
```rust
// In databases/mod.rs (existing or new util.rs)
pub fn slug_from_name(name: &str) -> String { ... }
// canvas_files.rs
use crate::databases::slug_from_name;
```

#### [P1-002] `walk_for_databases` opens every `.hnotesdb` file serially
**Status:** Open
**File:** `src/databases/storage.rs:585-626`
**Issue:** `list_databases` walks the entire workspace tree and for each `.hnotesdb` file calls `open_db_readonly` + runs a query to fetch the display name. This is serial (no parallelism) and unbounded. A workspace with 1000 databases will block the GET `/api/v1/databases` endpoint for as long as it takes to open and read 1000 SQLite files — easily several seconds on a slow disk.
**Fix:** Either:
- Cache the display names in a sidecar file (`.hnotesdb.meta` JSON with `{name, updated_at}`) that's written alongside the database
- Use a thread pool to parallelize the opens
- Skip the per-file `open_db_readonly` and just use the filename (the schema's `name` field requires the file to be opened, so this is the "lossy" option)

The first option is the right one — adds O(1) read for the cache file, no SQLite I/O for listing.

#### [P1-003] `walk_for_databases` silently skips files that fail to open
**Status:** Open
**File:** `src/databases/storage.rs:605, 611`
**Issue:** `if let Ok(conn) = open_db_readonly(&path)` and `if let Ok(name) = name` — both errors are swallowed. A user with a corrupt database has no way to find out it exists but is broken. The list shows the workspace as having fewer databases than it actually has.
**Fix:** Add a `skipped: Vec<DatabaseEntry>` field to `list_databases` (or a new `ListDatabasesResponse` that includes `{ entries, skipped: [{path, reason}] }`). Surface the broken databases in the API response.

#### [P1-004] `walk_for_databases` walks hidden directories
**Status:** Open
**File:** `src/databases/storage.rs:597-599`
**Issue:** The walker skips hidden files at the *file* level (`if file_name_str.starts_with('.') { continue; }`) but doesn't skip hidden *directories* the same way. A `.git` or `.trash` directory would have its files checked — though `is_dir()` then recurses, and the recursion only enters non-hidden directories, so this is actually correct. Let me re-read: line 593-602: read_dir → for each entry → check `file_name_str.starts_with('.')` → if so, continue (skip). So hidden files AND hidden directories are skipped. OK, this is fine. **Reclassifying as not-a-bug.**

#### [P2-001] `validate_row_id` allows special characters that may cause issues
**Status:** Open
**File:** `src/databases/storage.rs:97-117`
**Issue:** `id.contains("..")` blocks `..` but not other special chars. A row ID like `"a'b"` (apostrophe) is allowed. The SQL uses parameterized queries so SQL injection is prevented, but the row ID is also stored as a JSON value returned to the frontend. If the frontend uses it as a key in a URL or localStorage, special chars need URL-encoding.
**Fix:** Restrict row IDs to `[a-zA-Z0-9_-]` plus the `row_` prefix.

#### [P2-002] `Connection::open` can race with a partial file
**Status:** Open
**File:** `src/databases/sqlite.rs:42-47`
**Issue:** `open_db` does `Connection::open(path)` + `apply_pragmas` + `execute_batch(BOOTSTRAP)`. If the open succeeds but `execute_batch` fails (e.g., disk full mid-execute), the file is left with tables in inconsistent state. The `IF NOT EXISTS` guards prevent the most common case, but a partially-created `_hnotesdb_meta` table without `data` is possible.
**Fix:** Wrap the entire bootstrap in a transaction:
```rust
let tx = conn.transaction()?;
tx.execute_batch(BOOTSTRAP)?;
tx.commit()?;
```
Or detect and clean up the partial state on open.

#### [P2-003] `quote_ident` doesn't enforce identifier length
**Status:** Open
**File:** `src/databases/sqlite.rs:292-295`
**Issue:** `format!("\"{}\"", escaped)` — no length cap. SQL standard identifiers max at 128 bytes (or 30 in some implementations). SQLite is lax, but a malicious or buggy plugin could pass a 1MB string and bloat the SQL.
**Fix:** Cap at 128 bytes; reject longer with InvalidData.

#### [P2-004] `column_type_str` and `column_type_from_str` are not inverses for unknown types
**Status:** Open
**File:** `src/databases/sqlite.rs:182-211`
**Issue:** `column_type_str(ColumnType::Text)` returns `"text"`, `column_type_from_str("text")` returns `Ok(Text)`. But if a future `ColumnType::Foo` is added to the enum, `column_type_str` gets a new arm, but an old binary reading a file with type `"foo"` would fail. There's no migration path.
**Fix:** Document the on-disk format as append-only and require versioned schema migration when adding new column types.

#### [P3-001] `decode_cell` for `ValueRef::Blob` returns `Null` silently
**Status:** Open
**File:** `src/databases/sqlite.rs:286`
**Issue:** `(ValueRef::Blob(_)) => serde_json::Value::Null` — BLOB data is silently dropped. Schema doesn't allow BLOB columns, so this is defensive. But a user who somehow gets BLOB data in their database will see `null` with no error.
**Fix:** Add a `tracing::warn!` when BLOB is encountered, so it's visible in logs.

---

### DRY (Don't Repeat Yourself)

#### [P2-005] Three row-iteration patterns: `read_rows`, `read_single_row`, plus the inline iteration in `query_database`
**Status:** ✅ Closed 2026-06-09 (sprint8-section05-p2-005) — extracted shared projection helper between `read_rows` + `read_single_row`. The cr's third site was mis-classified.
**Files:** `src/databases/storage.rs:375-417` (`read_rows`), `src/databases/storage.rs:802-846` (`read_single_row`); cr's claimed third site at storage.rs:935-950 (inside `query_database`) was wrong
**Issue:** All three iterate SQLite row columns, skip `_row_id`/`_created_at`/`_updated_at`/`_position`, and decode cells via `col_type_map`. The logic is duplicated three times.
**Audit 2026-06-09:** Only two of the cr's three sites were genuine duplicates. `read_rows` (lines 392-409) and `read_single_row` (lines 823-840) had byte-for-byte identical inner loops — same column skipping, same `DatabaseRow { id, fields, created_at, updated_at }` projection, same `decode_cell` dispatch. **`query_database`'s inline iteration was NOT a third site of the same pattern**: it preserves `_row_id`/`_created_at`/`_updated_at` columns (users can SELECT them in custom SQL), uses `decode_cell_untyped` for unknown columns instead of skipping them, and returns positional `Vec<serde_json::Value>` arrays rather than `DatabaseRow` structs. Different output shape entirely; the cr conflated "iterates a SQLite row" with "projects into DatabaseRow."
**Resolution:** Extracted `fn project_row(row, names, col_type_map) -> io::Result<DatabaseRow>` and migrated both real callers. `read_rows` and `read_single_row` now differ only in iteration source (table scan via `SELECT * ORDER BY` vs single-row lookup via `WHERE _row_id = ?`) — exactly the cr's predicted shape. Net delta: helper +33 LOC, removed duplicated bodies -47 LOC (-14 net). 977/977 backend tests pass.

#### [P2-006] `validate_canvas_json` is duplicated logic for "kind" field check
**Status:** ✅ Closed 2026-06-07 — accepted as designed
**File:** `src/api/canvas_files.rs:63-76`
**Issue:** The function is small but it's used by both whiteboards and diagrams. The pattern of "parse JSON, check top-level kind field" could be a one-liner if inlined at each call site, but the abstraction is fine. The duplication concern is that the *frontend* (Section 11) probably also has a similar check.
**Fix:** The fix itself was "Document the contract; trust the abstraction." Audit 2026-06-07 confirmed: `validate_canvas_json` is the single backend implementation already, and after sprint7-canvas-diagram-dry the handlers in `whiteboards.rs` and `diagrams.rs` no longer need to invoke it directly — the shared `handle_get`/`handle_update` in `canvas_files.rs` own the call. Frontend has its own validation (separate trust domain). No code change needed; the entry was always a "watch for drift" note rather than an actionable refactor.

#### [P2-007] `slug_from_name` exists in 3 places (also P1-001)
**Status:** ✅ Closed (P1-E, Sprint 1)
**Files:** `src/databases/mod.rs:173`, `src/api/canvas_files.rs:14`, plus likely a similar function in `src/api/notes.rs` (need to check Section 6)
**Issue:** Three implementations of the same concept. Section 1 flagged this as the most-duplicated utility.
**Resolution:** P1-E (Sprint 1) extracted the canonical `slug_from_name` to `src/storage/helpers.rs:214`. Verified 2026-06-07: `src/databases/mod.rs:166` and `src/api/canvas_files.rs:32` both `pub use crate::storage::slug_from_name;` — they're re-exports, not duplicate implementations. The canonical helper is the single source.

#### [P2-008] `column_type_str` and `sqlite_affinity` both pattern-match `ColumnType`
**Status:** ✅ Closed 2026-06-09 (sprint8-section05-p2-008) — applied alternate impl-methods refactor, not the tuple shape the entry proposed
**Files:** `src/databases/sqlite.rs:168-179` and `src/databases/sqlite.rs:182-193`
**Issue:** Two functions pattern-match the same enum. Adding a new `ColumnType` variant requires updating both. Could be a single `ColumnType::to_sql_properties() -> (&str, &str)` returning `(column_type_str, sqlite_affinity)`.
**Audit 2026-06-09:** The drift framing is partially overstated — Rust's exhaustive `match` makes incomplete coverage a compile error, so the practical "adding a variant requires updating both" risk is enforced by the compiler, not a maintenance hazard. The cr's proposed `to_sql_properties() -> (&str, &str)` tuple shape was rejected as suboptimal: it forces tuple destructuring at every callsite, doesn't help the 2 standalone `column_type_str` callsites (storage.rs:923 JSON serialization, storage.rs:1094 test util), and conflates two semantically distinct mappings (wire identifier vs SQL affinity). Applied instead a `impl ColumnType` methods refactor: `storage_name()` (replaces `column_type_str`) + `sqlite_affinity()` (same name, now a method) — co-located on the type, semantically separate, idiomatic Rust. Also closed an unrelated test-gap surfaced during audit: `sqlite_affinity_maps_correctly` previously tested only 4 of 8 ColumnType variants (Number/Checkbox/Text/MultiSelect); expanded to all 8 (matching the existing exhaustive `storage_name_roundtrip` coverage). 7 production callsites + 2 import statements migrated mechanically (1:1 substitution). `column_type_from_str` left standalone as the inverse of `storage_name` — moving it to a method was out of scope.
**Resolution:** -29 LOC net across `mod.rs` (+33), `sqlite.rs` (-30), `storage.rs` (-2 import + 5 call substitutions), `templates/storage.rs` (-1 import + 2 call substitutions). 977/977 backend tests pass.

#### [P2-009] `apply_pragmas` and `install_readonly_authorizer` are init-time but called per-connection
**Status:** Open
**File:** `src/databases/sqlite.rs:156-160, 66-154`
**Issue:** Every call to `open_db` or `open_db_readonly` sets pragmas and installs the authorizer. For a request-rate-bound app, this is wasted work.
**Fix:** Use a connection pool (r2d2-sqlite) or a per-task cache.

#### [P2-010] `query_databases_multi` shares name-resolution with `query_database`
**Status:** ✅ Closed 2026-06-09 (sprint8-section05-p2-010) — extracted `prepare_db_query` helper
**Files:** `src/databases/storage.rs:872-894` (`query_database` prelude) and `src/databases/storage.rs:1031-1056` (`query_databases_multi` per-iteration prelude)
**Issue:** Both call `build_name_to_id` + `resolve_sql` + `read_columns` + `open_db_readonly`. The pattern is the same.
**Audit 2026-06-09:** The cr was right about the shared prelude (5 calls in sequence with same args). The divergent error handling (single-bubble via `?` vs per-step skip-or-bubble via the multi version's macro) was the main consideration — encapsulating those 5 calls into one helper means the multi caller wraps the *whole helper call* in `skip_or_bubble!`, which produces the same skip/bubble behavior because both error paths funnel through the macro's `err.to_string()` skip-reason / `format!("{} (in {})", err, db_path)` bubble-message. The previously-special-cased `resolve_sql` block (which emitted its String error as `io::Error::new(InvalidInput, msg)` separately) now goes through the same macro path — same end-user-visible error messages, verified by 977/977 tests passing.
**Refinement on cr's signature:** Returned `(Connection, HashMap<String, ColumnDef>, String)` (`col_lookup` directly, not the raw `columns: Vec<ColumnDef>` the cr suggested) — both callers immediately built the lookup, so doing it inside the helper avoids a duplicate rebuild step and shrinks the public surface.
**Resolution:** -23 LOC net (20 ins / 43 del). `query_database`'s 18-line prelude → 1-line helper call. `query_databases_multi`'s 26-line per-iteration prelude → 2-line helper call (via `skip_or_bubble!`). 977/977 backend tests pass.

---

### Efficiency

#### [P2-011] No SQLite connection pool
**Status:** Open
**File:** `src/databases/sqlite.rs:42-64` (no pool anywhere)
**Issue:** Every API request that touches a database opens a new connection, runs `apply_pragmas` + `execute_batch(BOOTSTRAP)`, executes the query, and drops the connection. For a 1000-row database with 100 req/sec, this is 100 opens/sec * (open + 2 pragmas + 4 CREATE IF NOT EXISTS) ≈ several seconds of wasted I/O per second.
**Fix:** Use `r2d2-sqlite` with a per-workspace pool. Or use a single shared connection per workspace (SQLite supports concurrent reads via WAL; writes serialize but are fast).

#### [P2-012] `list_databases` does no caching
**Status:** Open (also P1-002)
**File:** `src/databases/storage.rs:575-583`
**Issue:** Every call to `list_databases` walks the entire tree and opens every `.hnotesdb` file. If the frontend polls this every 5 seconds (e.g., for the database tree view), the cost is constant.
**Fix:** Cache in AppState with a 5-second TTL. Invalidate on create/delete.

#### [P2-013] `read_columns` is called multiple times per query
**Status:** Open
**File:** `src/databases/storage.rs:815` and similar
**Issue:** For `query_database`, `read_columns` is called once. For `query_databases_multi`, also once per DB. But `query_databases_multi` also has the inline column-resolution code (lines 1012-1033) that re-iterates the same columns. The iteration of `name_meta` is O(lookups), not O(columns), so this is fine.

#### [P2-014] `walk_for_databases` does no parallelism
**Status:** Open (same root cause as P1-002)
**Fix:** Use `rayon` or `tokio::task::spawn_blocking` + a channel.

#### [P2-015] `BOOTSTRAP_SQL` runs on every `open_db` call
**Status:** Open
**File:** `src/databases/sqlite.rs:45`
**Issue:** `conn.execute_batch(BOOTSTRAP_SQL)` runs the CREATE TABLE IF NOT EXISTS statements on every open. For an existing database, this is O(1) — SQLite sees the tables exist and returns. But it still requires a write transaction. With WAL mode this is fast, but it's still wasted work.
**Fix:** Check for the existence of `_hnotesdb_meta` first; only run bootstrap if missing. Or store a version marker in the file's first page and skip bootstrap if it's set.

#### [P2-016] `write_database_atomic` drops and re-inserts all rows
**Status:** Open (by design, but worth flagging)
**File:** `src/databases/storage.rs:506-509`
**Issue:** `tx.execute("DELETE FROM data", [])?; for (i, row) in db.rows.iter().enumerate() { insert_row(&tx, row, i as i64, ...)?; }` — for a database with 10,000 rows, this is 10,000 inserts in one transaction. The comment on line 504-505 says "Cheap for the workloads this app handles" but a 10K-row rewrite is 100ms+ of SQLite I/O.
**Fix:** Use per-row CRUD (`update_row`, `create_row`, `delete_row`) at the API layer. The wholesale rewrite is only needed for schema migrations.

#### [P3-002] `insert_row` allocates a `Vec<&dyn ToSql>` per row
**Status:** Open
**File:** `src/databases/storage.rs:551-552`
**Issue:** `let params_refs: Vec<&dyn rusqlite::ToSql> = values.iter().map(...).collect();` — small allocation per row, but multiplied by row count. For a 10K-row insert, that's 10K * (4 system cols + N data cols) * 8 bytes = several MB of allocations.
**Fix:** Use `rusqlite::params_from_iter` or a fixed-size array if columns are known.

#### [P3-003] `decode_cell` is called per cell per row
**Status:** Open (necessary)
**File:** `src/databases/sqlite.rs:260-288`
**Issue:** For 10K rows × 10 columns, that's 100K `match (ct, raw)` evaluations. Branch prediction will help, but the function isn't inlined. Marking `#[inline]` could help.

---

### Extensibility

#### [P2-017] `ColumnType` enum is hardcoded; adding a new type requires a migration
**Status:** Open
**File:** `src/databases/mod.rs:80-98`
**Issue:** Adding `ColumnType::Email` requires:
- Adding the variant
- Adding the `serde(rename = "email")` annotation
- Adding the `column_type_str` arm
- Adding the `column_type_from_str` arm
- Adding the `sqlite_affinity` arm
- Adding the `default_value_for_type` arm
- Adding the `encode_cell` and `decode_cell` arms
- Bumping `FORMAT_VERSION` if the storage format changes
- Writing a migration for existing databases

For an open-ended note-taking app, this is a lot of plumbing per new type. The `ColumnType::Url` exists but `Email` doesn't.
**Fix:** Use a `ColumnType` trait that plugins can implement externally, with a registry. Or: accept the boilerplate and document it as the cost of strict typing.

#### [P2-018] No "view" concept beyond default_view = "table" or "kanban"
**Status:** Open
**File:** `src/databases/mod.rs:49-51`
**Issue:** `default_view: String` is free-form. The frontend can render any value, but the backend doesn't validate that the view is one of the supported types. If the frontend adds "calendar" support, an old backend will just pass through the string. The "kanban" support must be checked by the frontend, not enforced by the backend.
**Fix:** Change `default_view` to an enum:
```rust
pub enum ViewType { Table, Kanban, Calendar, /* ... */ }
```

#### [P2-019] No database-level locking for concurrent writes
**Status:** Open (relies on SQLite's locking)
**File:** (implicit; SQLite handles this)
**Issue:** Two concurrent `update_row` calls on the same database use `open_db` + transaction. SQLite serializes writes via WAL, so this is safe. But the `validate_row_id` check before opening the connection is TOCTOU: two requests both check "row exists", both pass, then both try to UPDATE. SQLite's lock will serialize them, but the second sees "row updated" not "row not found". OK, this is fine.
**Fix:** None needed.

#### [P2-020] `find_available_filename` is documented as TOCTOU but not actually safe
**Status:** Open (different from P1-001 in Section 2)
**File:** `src/databases/storage.rs:258-271`
**Issue:** The comment (lines 250-257) claims "the existing behavior is safe in practice" because SQLite locks the file. But the caller (`create_database`) calls `find_available_filename`, then `open_db` which uses `Connection::open()` — `open` does NOT use `create_new(true)`, so it would *truncate and overwrite* an existing file. The race window:
1. Request A: `find_available_filename` returns `tracker.hnotesdb`
2. Request B: `find_available_filename` returns `tracker.hnotesdb` (no race, since A hasn't created it yet — but A's `find_available_filename` already returned)
3. Request A: `open_db` creates the file
4. Request B: `open_db` opens the file (truncates A's work!)

This is a real race. The comment is wrong.
**Fix:** Use `create_new(true)` semantics. Open the file with `OpenOptions::new().write(true).create_new(true).open(path)`. If this returns AlreadyExists, retry with `-2` suffix. Or use a UUID-based filename instead of "name-N".

#### [P2-021] `update_database` wholesale rewrites all rows (also P2-016)
**Status:** Open
**File:** `src/api/databases.rs:412-...`
**Issue:** The API layer's `update_database` calls `write_database_atomic`, which drops and re-inserts all rows. A schema-only change (rename a column) causes all 10K rows to be re-inserted. The per-row CRUD methods exist (`update_row`, `create_row`, `delete_row`) but aren't used by `update_database`.
**Fix:** Diff the desired vs current state at the API layer and call per-row CRUD for non-schema changes.

#### [P2-022] `walk_for_databases` doesn't read the `format_version` meta key
**Status:** Open
**File:** `src/databases/storage.rs:585-626`
**Issue:** If a future version of hnotes writes a `.hnotesdb` file with a different schema (e.g., v2), the v1 reader will try to read it and fail. The `format_version` exists in `_hnotesdb_meta` (line 188) but is never checked.
**Fix:** Read `format_version` in `walk_for_databases` and skip files with unknown versions, recording the reason in `skipped`.

---

### Theme Compliance

N/A — backend has no UI.

---

## Cross-Section Patterns

- **`slug_from_name` duplication** (Section 1 P2-001, Section 5 P1-001) — now confirmed with 3 implementations, with **different behavior** (not just different code). High priority to consolidate.
- **TOCTOU in unique path generation** (Section 2 P1-001, Section 5 P2-020) — same pattern, different mitigation needed (databases need create_new, canvas files need write_canvas_atomic retry).
- **No connection pooling** is a new pattern; doesn't appear in Sections 1-4 (those are stateless request handlers).
- **Per-file/per-database open in a loop** (Section 5 P1-002) — only `walk_for_databases` does this, but the `tree.rs` in storage also walks the entire tree on every list call (Section 2 P2-019).
- **Wal/SHM sidecar handling** (Section 5 P2 in `delete_database`) — same pattern as Section 2 trash sidecar detection.

## Recommended Fix Order

1. **P1-001**: Consolidate `slug_from_name` to one implementation. This is the highest-impact bug — different filenames for the same user input depending on which API.
2. **P1-002 / P1-003**: Fix `list_databases` to either cache the name lookup or use a sidecar metadata file. Adding `skipped` to the response is also important for UX.
3. **P2-020**: Fix `find_available_filename` race. Switch to `create_new(true)`.
4. **P2-011**: Add SQLite connection pool. Largest performance win.
5. **P2-001**: Restrict row ID chars.
6. **P2-009 / P2-015**: Cache prepared/initialized connections.
7. **P2-021**: Per-row CRUD in `update_database`.
8. **P2-018**: `ViewType` enum.

## Notes for Future Sections

- Section 6 (Tags/Themes/etc.) may reference `format_version` for theme file migrations.
- The `query_databases_multi` function is the closest thing to a "dataviz query" in the backend; the frontend's chart embeds (Section 11) will reference its `sources` and `skipped` fields.
- The schema-migration pattern in `write_database_atomic` is the model for any other file format that needs evolution (themes, settings, etc.).
- The `quote_ident` function is the gold standard for safe dynamic SQL in the codebase. Other dynamic SQL sites (if any) should use it.
- Plugin host functions `hnotes_query_database` and `hnotes_database_*` (Section 4) call into this module; any change to the API contract (e.g., adding a new return field) requires updating the host function wrapper.
- `MultiSelect` column type stores a JSON string in a TEXT column. This means SQLite's index doesn't help with array queries. For a "find rows where options include X" query, SQLite would do a full scan and JSON-parse each row. A future optimization could use a join table.

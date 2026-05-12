---
goal_id: backend-database-review
phase: Full
priority: P0
status: in_progress
owner_skill: hnotes-backend-review
depends_on: []
requirements_refs:
  - requirements.md#22-in-note-databases
  - requirements.md#22a-in-note-database-queries-dbquery-embeds
---

# Goal: Database Code Review — Security, DRY, Contract, Polish

## Objective

Systematically review all `.hnotesdb` database code (backend Rust + frontend TypeScript) for security vulnerabilities, code duplication, frontend-backend contract drift, naming consistency, error handling, and performance. Fix findings across 3 focused review rounds.

## Review Rounds

### Round 1: Security & Contract (P0)

- Verify all SQL injection paths are hardened
- Check `query.rs` parser edge cases (CASE with aggregates, CTEs, subqueries accessing internal tables)
- Confirm `open_db_readonly` + authorizer is watertight
- Fix frontend-backend type drift (`UpdateDatabaseRequest` missing `row_updates`/`fields`, `SortConfig.direction` unvalidated, `FilterConfig.operator` unvalidated)
- Decide on: should dbquery restrict access to `_hnotesdb_meta`/`_hnotesdb_columns`?
- Decide on: should there be a row result limit for dbquery?

### Round 2: DRY & Error Handling (P1)

- Extract `db_not_found()`, `resolve_and_require_db()`, `build_col_type_map()`, `decode_row_from_statement()` helpers
- Consolidate `upsert_meta`/`upsert_meta_in` into one function
- Unify validation: storage layer owns validation, API layer wraps `io::Error` → `AppError`
- Fix error message consistency (add `AppError::user()` where needed, ensure "row not found" vs "database not found" are distinguishable)

### Round 3: Naming, Connections, Polish (P2)

- Rename `read_database` → `get_database` (or standardize on storage verbs)
- Standardize parameter names (`path` vs `db_path`)
- Change `list_databases` to use `open_db_readonly`
- Consider adding a default `LIMIT` to dbquery results
- Document expected behavior for missing `default_view`, empty `direction`

## Audit Findings (Pre-Review)

### Security

| # | Severity | Finding |
|---|----------|---------|
| S1 | Medium | Queries against `_hnotesdb_meta` and `_hnotesdb_columns` internal tables are allowed — no access restriction |
| S2 | Low | `expr_contains_aggregate` misses `CASE`, `EXISTS`, and other expression forms — could incorrectly mark a query as editable |
| S3 | Low | No row limit on embed query results — potential DoS with large databases |
| S4 | OK | `quote_ident()` properly escapes all identifiers; column IDs are UUIDs, not user-controlled |
| S5 | OK | `open_db_readonly()` + authorizer is defense-in-depth for dbquery |
| S6 | OK | All data values use parameterized queries — no user input interpolated into SQL |

### Frontend-Backend Contract

| # | Severity | Finding |
|---|----------|---------|
| C1 | High | Frontend `UpdateDatabaseRequest` missing `row_updates` and `fields` fields |
| C2 | Low | `SortConfig.direction` is unvalidated `String` on backend — accepts any string, not just `"asc"`/`"desc"` |
| C3 | Low | `FilterConfig.operator` is unvalidated `string`/`String` on both sides |

### DRY / Code Duplication

| # | Severity | Finding |
|---|----------|---------|
| D1 | Medium | 6× duplicated "Database not found" error construction in storage.rs |
| D2 | Medium | 5× duplicated resolve-path + check-existence + Not Found pattern |
| D3 | Medium | 3× duplicated `col_type_map` construction |
| D4 | Medium | 2× near-identical row-decode loop (read_rows vs read_single_row) |
| D5 | Low | 2× near-identical `upsert_meta`/`upsert_meta_in` (same SQL, different receiver type) |
| D6 | Medium | Validation logic duplicated between storage.rs and databases.rs with slight behavioral differences |

### Error Handling

| # | Severity | Finding |
|---|----------|---------|
| E1 | Medium | All storage.rs errors go through `AppError::new()` — "row not found" vs "database not found" both become generic 404 |
| E2 | Medium | `reorder_columns` validation error lacks `AppError::user()`, detailed message lost to client |

### Naming / Connections / Performance

| # | Severity | Finding |
|---|----------|---------|
| N1 | Low | `read_database` (storage) vs `get_database` (API) — inconsistent verb |
| N2 | Low | `db_path` (API) vs `path` (storage) — inconsistent parameter name |
| N3 | Low | `list_databases` uses `open_db()` (read-write) for read-only name lookups |
| N4 | Low | No connection pooling (acceptable for workload) |
| N5 | Low | No WAL checkpoint after mutations |

## Tasks

### Round 1

- [x] Audit `query.rs` for SQL parser bypass edge cases
- [x] Audit `open_db_readonly()` authorizer coverage
- [x] Fix or document internal-table access policy for dbquery (DECISION: allow read-only access — it's a feature, not a bug)
- [x] Add row result limit to dbquery (500 rows, `DBQUERY_ROW_LIMIT`)
- [x] Fix `expr_contains_aggregate` to handle CASE/EXISTS
- [x] Fix frontend `UpdateDatabaseRequest` missing `row_updates` and `fields` fields
- [x] Add `SortConfig.direction` validation on backend (must be "asc" or "desc")
- [x] Run backend tests (`cargo test --all` + `cargo clippy -- -D warnings`)
- [x] Run frontend tests (`svelte-check` + `vitest`)
- [x] Bump version (backend 0.14.2)

### Round 2

- [x] Extract `db_not_found()`, `resolve_and_require_db()`, `build_col_type_map()`, `decode_row_from_statement()` (removed as dead code)
- [x] Consolidate `upsert_meta` (single function, Transaction derefs to Connection)
- [x] Unify validation between storage.rs and databases.rs (storage owns validation, API delegates)
- [x] Fix error message consistency (`From<io::Error>` preserves messages for 4xx; `AppError::user()` for InvalidInput in handlers)

### Round 3

- [x] Standardize function naming (`read_database` → `get_database`)
- [x] Standardize parameter naming (all `db_path: &str` consistently)
- [x] Change `list_databases` to use `open_db_readonly`
- [x] Document DBQUERY_ROW_LIMIT (application-level, not SQL LIMIT)
- [x] Documentation pass (context.md, databases_api.md changelog)

## Acceptance Criteria

- [x] Zero SQL injection vulnerabilities in dbquery endpoint
- [x] `open_db_readonly` authorizer blocks all mutation operations
- [x] Frontend-backend types are in sync (no missing fields)
- [x] Backend validates `SortConfig.direction` to only accept "asc" or "desc"
- [x] All backend tests pass (`cargo test --all`)
- [ ] All frontend tests pass (`vitest` + `svelte-check`)
- [x] No new clippy warnings
- [x] DRY violations reduced by extracting shared helpers
- [x] Error messages distinguish between "row not found" and "database not found"

## Out of Scope

- Migration system or schema versioning changes
- Connection pooling implementation
- Frontend component UI changes
- Tantivy search index code (separate concern)
- SiYuan import converter code

## Notes

- Pre-review audit completed 2025-05-12. Findings documented above.
- Backend v0.14.1, frontend v0.13.4 at time of audit.
- 432 backend tests, 1687 frontend tests.
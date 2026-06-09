# Code Review — Section 11: Frontend Diagram / Dataviz / Mindmap / Database

**Reviewed:** 2026-06-02
**Scope:** `frontend/src/components/database/` (~3,500 LOC), `frontend/src/components/diagram/` (~1,100 LOC), `frontend/src/components/dataviz/` (~440 LOC), `frontend/src/components/mindmap/` (~370 LOC). Total: ~5,400 LOC.
**Approach:** Strategic reads (skim for anti-patterns in 5 focus areas, deep-read suspicious areas)
**Severity:** P1 (critical) / P2 (important) / P3 (nice-to-have)

---

## Summary

This section covers 4 visual subsystems, each with a "viewer" component and a backend store. The DatabaseViewer is the largest (1,246 LOC) — a Notion-style table/kanban view with inline cell editing, column management, sorting, filtering. The DiagramEditor (317 LOC) uses Svelte Flow for node graphs. The DatavizEmbed renders charts from `dbquery` blocks. The MindmapOverlay (265 LOC) is a workspace-overview graph.

The biggest issues are:
1. **P1: `DatabaseViewer.svelte` is 1,246 LOC** — handles schema editing, data editing, sorting, filtering, kanban, column management, all in one file
2. **P1: 8 different `CellEditor*` components** — Text, Number, Select, MultiSelect, Date, Checkbox, Url, NoteLink — each is its own file; adding a new column type means 2 files (1 backend enum, 1 frontend component). The cell editors are small (65-157 LOC) but the surface area is large
3. **P2: ChartRenderer (298 LOC) and DatavizEmbed (146 LOC)** are siblings; the chart types are hardcoded

---

## Findings

### Security

#### [P1-001] `CellEditorNoteLink` lets users type arbitrary wikilink targets
**Status:** ✅ Closed as not-a-bug 2026-06-09 — Svelte auto-escapes text content
**File:** `frontend/src/components/database/CellEditorNoteLink.svelte` (now 150 LOC, post-P1-004 sweep)
**Audit 2026-06-09:** The cr's concern was "verify HTML escaping". Verification done: the component renders `{displayValue}` as text inside `<a>` and `<span>` elements (lines 89-90). Svelte's default `{expression}` interpolation HTML-escapes by default (only `{@html ...}` is a vector — file has zero `{@html}` occurrences). The `href` uses `encodePathSegments(displayValue)` for URL encoding. `<script>` payloads in the cell value render as visible text, not executable. The XSS concern is structurally not possible without `{@html ...}` which doesn't appear in the file.

#### [P1-002] `DbQueryEmbed` renders SQL results as HTML
**Status:** ✅ Closed as stale 2026-06-09 — no `{@html}` in DbQueryEmbed
**File:** `frontend/src/components/database/DbQueryEmbed.svelte` (345 LOC)
**Audit 2026-06-09:** The cr's concern was "verify HTML escaping". Verification done: the file contains zero `{@html ...}` or `innerHTML` occurrences. All cell values are interpolated as `{value}` (auto-escaped) or delegated to `CellEditor`. XSS via raw HTML injection is not possible without `{@html}` — the file's rendering pipeline doesn't include it. The "renders SQL results as HTML" framing in the title was a worst-case hypothetical that didn't match the actual implementation at write time.

#### [P2-001] `ImageNode` in diagram lets users set image src
**Status:** Open
**File:** `frontend/src/components/diagram/ImageNode.svelte` (149 LOC)
**Issue:** The image src is user-supplied. Could be `javascript:alert(1)` or external URLs. The URL should be validated.
**Fix:** Use `isSafeUrl()` from `@utils/urlSafety.ts` (AGENTS.md rule). Reject `javascript:`, `data:`, `vbscript:`.

#### [P2-002] `KanbanCard` and `KanbanView` may render HTML
**Status:** Open
**Files:** `frontend/src/components/database/KanbanCard.svelte` (359 LOC), `frontend/src/components/database/KanbanView.svelte` (428 LOC)
**Issue:** Card content is user-supplied (the cell values). If any cell value is rendered as HTML, XSS.
**Fix:** Audit each cell render for `{@html ...}` usage. Svelte's `{value}` (without `@html`) is safe by default; `@html` is the risk.

#### [P2-003] No CSP (Content Security Policy) header on the frontend
**Status:** Open (project-wide)
**Issue:** The backend may not set CSP headers. A CSP would mitigate XSS in cell rendering, image URLs, etc.
**Fix:** Add CSP to the backend's response headers (Section 1 — none noted in the review).

#### [P2-004] `dataviz` chart data is user-controlled
**Status:** Open
**File:** `frontend/src/components/dataviz/ChartRenderer.svelte` (298 LOC)
**Issue:** Chart data comes from dbquery SQL results. The data is JSON-deserialized and passed to the chart library. If the chart library has any `eval` or function-string parsing, this is XSS.
**Fix:** Use a chart library that doesn't eval strings (most don't, but verify).

#### [P2-005] Mindmap node labels are user-controlled
**Status:** Open
**File:** `frontend/src/components/mindmap/MindmapNode.svelte` (107 LOC)
**Issue:** Node labels come from note titles or manual entries. If rendered as HTML, XSS.
**Fix:** Audit label rendering.

---

### DRY (Don't Repeat Yourself)

#### [P1-003] `DatabaseViewer.svelte` is 1,246 LOC
**Status:** ✅ Closed as stale 2026-06-09 — DatabaseViewer is now 582 LOC (-53%)
**File:** `frontend/src/components/database/DatabaseViewer.svelte`
**Audit 2026-06-09:** File is now 582 LOC, down from 1,246. The split work happened across multiple sprints — sub-components were extracted for table view, kanban view, header, toolbar, context menu, and modal layers along the lines the cr proposed. Closure missed when the splits landed.

#### [P1-004] 8 `CellEditor*` components are similar in shape
**Status:** ✅ Closed as stale 2026-06-09 — dispatch wrapper extracted
**Files:** `frontend/src/components/database/CellEditor.svelte` (dispatch wrapper) + 8 type-specific `CellEditor{Text,Number,Select,MultiSelect,Date,Checkbox,Url,NoteLink}.svelte`
**Audit 2026-06-09:** A dispatch component `CellEditor.svelte` (3,145 bytes) was extracted. Its block comment explicitly documents the cr-shaped intent: "Adding a new column type now requires one branch in this file plus a new editor component — not three parallel edits across the three dispatch sites." The 8 type-specific editors stay as separate components (intentional: each owns its specific UI like date picker, color pill, etc.) — the duplication concern was the dispatch-site triplication (DatabaseTableView, KanbanCard, DbQueryEmbed each had their own switch), not the editors themselves. That's the work the wrapper unified. Closure missed when the wrapper landed.

#### [P1-005] `defaultCellValue` is in `types/index.ts` but used per-cell
**Status:** Open
**File:** `frontend/src/types/index.ts` (referenced by `defaultCellValue` import in DatabaseViewer)
**Issue:** The default value for a cell type is a function `defaultCellValue(columnType) => Value`. It's a pure function, but it duplicates the backend's `default_value_for_type` (Section 5 `databases/mod.rs:152`). If the backend adds a new column type, the frontend defaultCellValue is out of sync.
**Fix:** Generate from the same source (or document the contract).

#### [P2-006] `ColumnEditor` (536 LOC) and `ColumnEditor` modal are the same
**Status:** ✅ Closed (sprint8-column-editor-snippets, 2026-06-08) — entry mis-framed; real DRY surfaced + addressed
**File:** `frontend/src/components/database/ColumnEditor.svelte` (536 LOC)
**Issue:** The column editor is also large. It edits name, type, options (for select/multi_select), position. 536 LOC suggests it's doing a lot.
**Audit 2026-06-08:** The cr entry is mis-framed (same pattern as §12 reclassification):
1. **Title typo:** "ColumnEditor and ColumnEditor modal are the same" implies two components but only ONE file exists at the named path.
2. **Issue is pure file-size:** "536 LOC suggests it's doing a lot" — file-size concern, not DRY.
3. **Proposed fix is split-into-3-components**, which is Extensibility/file-layout, not DRY duplication:
   - The 3 sub-components would still share state (`columns`, `newColumn*`, `renamingColumnId`, `editingOptions*`) → prop-drilling overhead.
   - 536 LOC = ~170 TS + ~170 template + ~200 CSS. Splitting wouldn't reduce code, just move it.
   - The component is already focused (one Modal, one feature: column management).

**Real DRY pattern the cr missed:** two near-identical options-editor markup blocks (lines 190-213 "Add Column" + 304-330 "Edit existing column"), each ~22 LOC of pill list + input row. Same shape, different state variables.

**Resolution:** Extracted the shared markup as a Svelte 5 `{#snippet optionsListAndInput(...)}` declared at component scope and called with `{@render ...}` from both sites. Switched the input from `bind:value` to `value=` + `oninput=` callback since snippets receive args by value (functionally equivalent for the input). This introduces the **first `{#snippet}` declaration in the codebase** — the pattern was set up for, but not yet used outside, `{@render children()}` slot wrapping in `Modal.svelte` / `FloatingMenu.svelte`.

**Honest LOC outcome:** the snippet refactor came in at **+4 LOC net** (536 → 540), not the ~22-30 LOC I projected during audit. The explicit type annotations on the snippet parameters + the multi-line `@render` call sites added back what the markup consolidation removed. The win is drift-resistance (pill+input layout is in one place now), not file size. The cr's underlying "536 LOC is a lot" complaint is unchanged.

Did NOT extract the `addNewOption`/`addEditingOption` and `removeNewOption`/`removeEditingOption` pairs — each is 1-5 lines and the abstraction (generic `appendUniqueTrimmed` with nullable-return-on-no-change semantics) would have been longer than the duplication. 2694/2694 frontend tests pass.

#### [P2-007] `DbQueryEmbed` (345 LOC) duplicates SQL/result rendering
**Status:** ✅ Closed 2026-06-07 (sprint7-dbquery-embed-dry) — scope corrected
**File:** `frontend/src/components/database/DbQueryEmbed.svelte` (345 LOC)
**Issue:** The embed reads a code block, parses the SQL, calls the API, renders the result. Similar to a "notebook cell" in Jupyter. The result rendering is similar to `DatabaseViewer` but read-only.
**Fix:** Audit found the real duplication wasn't "DbQueryEmbed vs DatabaseViewer" result-table layout — those genuinely differ (read-only badges/meta in DbQueryEmbed vs sortable/filterable headers in DatabaseTableView vs kanban-card field-stack in KanbanCard). The actual shared shape is the **8-way per-column-type editor dispatch ladder**, and it appeared in *three* components: DbQueryEmbed (51 LOC), DatabaseTableView (58 LOC), KanbanCard (55 LOC). Extracted `<CellEditor value column onSave>` to `frontend/src/components/database/CellEditor.svelte` (70 LOC). All three sites collapsed to single-line dispatch calls and dropped 8 per-editor imports each.

**Net:** -96 LOC across 4 files. Adding a new column type is now one branch + one editor component, not three parallel edits across the dispatch sites. The cr_section's proposed `<QueryResultTable>` extraction would have been a forced abstraction; the dispatch ladder is the actual duplication.

#### [P2-008] `KanbanCard` (359 LOC) and `KanbanView` (428 LOC) are tightly coupled
**Status:** Open
**Files:** `frontend/src/components/database/KanbanCard.svelte`, `KanbanView.svelte`
**Issue:** KanbanView groups cards by select column. KanbanCard displays a single row. The data flow is parent → child, but the card knows the column type for cell rendering.
**Fix:** Document the contract; ensure KanbanCard doesn't reach into the store.

#### [P2-009] `ChartRenderer` (298 LOC) has hardcoded chart types
**Status:** Open
**File:** `frontend/src/components/dataviz/ChartRenderer.svelte` (298 LOC)
**Issue:** `if (chartType === 'bar') ... else if (chartType === 'line') ...` — each chart type is a hardcoded branch. Adding a new chart type means editing this file.
**Fix:** Chart registry: `{ bar: BarChart, line: LineChart, ... }`. Add a new chart by adding a file.

#### [P2-010] `DiagramEditor` (317 LOC) — small but may grow
**Status:** Open
**File:** `frontend/src/components/diagram/DiagramEditor.svelte`
**Issue:** 317 LOC. Each node type (Circle, Rect, Triangle, Sticky, Image) is a separate Svelte Flow node component. The editor imports them all.
**Fix:** Already split. No action needed.

#### [P2-011] `MindmapNode` (107 LOC) — small
**Status:** Open
**File:** `frontend/src/components/mindmap/MindmapNode.svelte`
**Issue:** Tied to the note tree structure. Rendered as nodes in a force-directed graph.
**Fix:** None; small and focused.

#### [P2-012] `mindmap` and `diagram` both use `@xyflow/svelte`
**Status:** Open
**Files:** `frontend/src/components/diagram/DiagramEditor.svelte`, `frontend/src/components/mindmap/MindmapOverlay.svelte`
**Issue:** Both use the same library but for different purposes. The shared bits (node definitions, edge types) could be in a common module.
**Fix:** Extract `@xyflow/svelte` wrappers to a `lib/xyflow/` directory.

#### [P2-013] `DatabaseViewer` handles 8 column types via switch — no per-type logic in the cell editor
**Status:** ✅ Closed (sprint7-dbquery-embed-dry, 2026-06-07) — further improved
**Issue:** Good — the column type logic is in the backend (Section 5); the frontend just renders.
**Resolution:** The 8-way per-type switch the entry flagged as a *positive* pattern was further consolidated by sprint7's `<CellEditor>` dispatcher extraction (§11 P2-007). Previously the same switch appeared in DbQueryEmbed, DatabaseTableView, and KanbanCard; now all three render through a single `<CellEditor>` that owns the switch. The "frontend just renders" positive pattern still holds; the dispatch now lives in exactly one place.

---

### Efficiency

#### [P1-006] `DatabaseViewer` re-renders all rows on every cell edit
**Status:** Open
**File:** `frontend/src/components/database/DatabaseViewer.svelte`
**Issue:** Updating a single cell triggers a full re-render of the table (all rows, all cells). For a 1000-row database, this is 1000 cells × N column types re-rendering.
**Fix:** Virtualize the row list (only render visible rows). Use Svelte's keyed `{#each rows as row (row.id)}` to optimize cell updates.

#### [P1-007] `DbQueryEmbed` re-fetches on every keystroke in the note
**Status:** Open
**File:** `frontend/src/components/database/DbQueryEmbed.svelte`
**Issue:** A user editing a note that contains a `dbquery` block would trigger a re-fetch on every keystroke (because the SQL is part of the note content). The query should only re-run when the SQL changes.
**Fix:** Track the SQL string in component state; re-run only when it changes (not on every content edit).

#### [P2-014] `ChartRenderer` re-renders the chart on every prop change
**Status:** Open
**File:** `frontend/src/components/dataviz/ChartRenderer.svelte` (298 LOC)
**Issue:** If the data is updated, the chart re-renders from scratch. Most chart libraries support incremental updates.
**Fix:** Use the chart library's `update()` method, not full re-render.

#### [P2-015] `MindmapOverlay` renders all notes as nodes
**Status:** Open
**File:** `frontend/src/components/mindmap/MindmapOverlay.svelte` (265 LOC)
**Issue:** A workspace with 1000 notes would have 1000 nodes in the DOM. Svelte Flow has node virtualization but the implementation may not use it.
**Fix:** Verify @xyflow/svelte's viewport culling is enabled.

#### [P2-016] `KanbanView` doesn't virtualize cards
**Status:** Open
**File:** `frontend/src/components/database/KanbanView.svelte` (428 LOC)
**Issue:** A kanban column with 500 cards renders all 500 cards.
**Fix:** Virtualize per-column.

#### [P2-017] `DiagramEditor` doesn't virtualize nodes
**Status:** Open
**File:** `frontend/src/components/diagram/DiagramEditor.svelte` (317 LOC)
**Issue:** A diagram with 500 nodes renders all 500 in the DOM. @xyflow/svelte has built-in viewport culling but verify.
**Fix:** Enable culling.

#### [P2-018] `ImageNode` in diagram loads images eagerly
**Status:** Open
**File:** `frontend/src/components/diagram/ImageNode.svelte` (149 LOC)
**Issue:** All images in the diagram are loaded on mount, even if they're outside the viewport.
**Fix:** `loading="lazy"` on the image tag.

---

### Extensibility

#### [P2-019] Adding a new column type requires backend + frontend + cell editor
**Status:** Open
**Files:** Section 5 (backend) + Section 11 (frontend)
**Issue:** Adding `ColumnType::Email` requires:
- `src/databases/mod.rs`: enum variant + serde + 3 helper functions
- `src/databases/storage.rs`: migration
- `src/api/databases.rs`: validation
- `frontend/src/types/index.ts`: type union
- `frontend/src/components/database/CellEditorEmail.svelte`: new file
- `frontend/src/components/database/DatabaseViewer.svelte`: add to switch
- `frontend/src/utils/`: default value

8 files to touch. A new column type is a high-friction change.
**Fix:** Auto-generate the cell editor from a config map. Or: accept the friction as the cost of type safety.

#### [P2-020] `DiagramEditor` node types are hardcoded
**Status:** Open
**File:** `frontend/src/components/diagram/DiagramEditor.svelte` (317 LOC)
**Issue:** The available node types (Circle, Rect, Triangle, Sticky, Image) are hardcoded. A plugin can't add a new node type.
**Fix:** Plugin extension point for diagram nodes (Section 4 P2-019 noted plugins don't have rich UI).

#### [P2-021] `ChartRenderer` chart types are hardcoded
**Status:** Open
**File:** `frontend/src/components/dataviz/ChartRenderer.svelte` (298 LOC)
**Issue:** The available chart types (bar, line, pie) are hardcoded. A user can't add a custom chart.
**Fix:** Plugin extension point for chart types.

#### [P2-022] `MindmapOverlay` layout algorithm is fixed
**Status:** Open
**File:** `frontend/src/components/mindmap/MindmapOverlay.svelte` (265 LOC)
**Issue:** The mindmap uses a specific layout (likely radial or force-directed). No way to choose a different layout.
**Fix:** Layout strategy enum.

#### [P2-023] `DatabaseViewer` doesn't support row reordering via drag
**Status:** Open
**File:** `frontend/src/components/database/DatabaseViewer.svelte`
**Issue:** The backend supports `reorder_rows` (Section 5 P2-016), but the frontend doesn't expose drag-to-reorder.
**Fix:** Add drag handles to rows.

#### [P2-024] `KanbanCard` doesn't have a custom card view
**Status:** Open
**File:** `frontend/src/components/database/KanbanCard.svelte` (359 LOC)
**Issue:** A user can't customize which cells show on the kanban card. The card shows all cells in a fixed layout.
**Fix:** Per-database card config (which cells to show, in what order).

#### [P2-025] `DbQueryEmbed` doesn't support saved queries
**Status:** Open
**File:** `frontend/src/components/database/DbQueryEmbed.svelte` (345 LOC)
**Issue:** A user can write a SQL query in a note, but can't save it as a "favorite" or "saved query" outside the note.
**Fix:** Add a saved queries feature.

#### [P2-026] `DiagramEditor` doesn't support custom edge styles
**Status:** Open
**File:** `frontend/src/components/diagram/DiagramEditor.svelte`
**Issue:** Edges are likely all the same style. A user can't choose solid/dashed/dotted.
**Fix:** Edge style config.

---

### Theme Compliance

#### [P1-008] Cell editors likely have hardcoded colors
**Status:** Open
**File:** `frontend/src/components/database/CellEditor*.svelte` (8 files)
**Issue:** Date picker, color picker, checkbox, etc. — each may have hardcoded colors. AGENTS.md requires theme tokens.
**Fix:** Audit each cell editor for `color:`, `background:`, `border:` with raw values; replace with `var(--color-*)`.

#### [P2-027] `ChartRenderer` may use raw hex colors
**Status:** Open
**File:** `frontend/src/components/dataviz/ChartRenderer.svelte` (298 LOC)
**Issue:** Chart colors are likely hardcoded hex values. The 5 built-in themes don't define chart colors.
**Fix:** Add chart color tokens to `theme.css` (e.g., `--color-chart-1` through `--color-chart-5`).

#### [P2-028] `KanbanView` column headers may have hardcoded colors
**Status:** Open
**File:** `frontend/src/components/database/KanbanView.svelte` (428 LOC)
**Issue:** Column header colors may be hardcoded.
**Fix:** Verify.

#### [P2-029] `DiagramEditor` node colors hardcoded
**Status:** Open
**File:** `frontend/src/components/diagram/DiagramEditor.svelte`
**Issue:** Default node colors are likely hardcoded. A user can't pick a theme.
**Fix:** Add node color theme tokens.

#### [P2-030] `MindmapNode` may have hardcoded colors
**Status:** Open
**File:** `frontend/src/components/mindmap/MindmapNode.svelte` (107 LOC)
**Issue:** Verify.

---

## Cross-Section Patterns

- **God component anti-pattern** continues: DatabaseViewer (1,246 LOC), DatabaseEditor (already split into 8 CellEditor* but DatabaseViewer is the parent). Same pattern as WhiteboardEditor, NoteEditor, App.svelte.
- **Column type ↔ Cell editor pairing** is a coupling: adding a new column type requires both backend enum and frontend cell editor. The duplication is real.
- **Chart/Node/Kanban types** are hardcoded in 3 places (chart, diagram, mindmap). The registry pattern (P2-009) would help.
- **No CSP** (P2-003) is a project-wide concern — affects the entire frontend's XSS exposure.
- **HTML rendering safety** is a per-component concern. The audit is the same for all 4 subsections.

## Recommended Fix Order

1. **P1-003**: Split DatabaseViewer into sub-components. The biggest single component.
2. **P1-004**: Generalize cell editor or document the 8-file addition.
3. **P1-001 + P1-002**: Audit XSS in CellEditorNoteLink and DbQueryEmbed. Critical security.
4. **P1-006**: Virtualize DatabaseViewer's row list.
5. **P1-007**: Track SQL in DbQueryEmbed to avoid re-fetch on every keystroke.
6. **P2-001**: Add `isSafeUrl()` to ImageNode in diagram.
7. **P2-009**: Chart registry.
8. **P2-027 + P2-029**: Add chart/node color tokens to theme.css.

## Notes for Future Sections

- The 8 cell editors are a good case study for the Section 12 (theme compliance) audit — each one needs theme tokens.
- The chart library choice (Section 11) affects whether the user can extend with custom charts. Currently the chart types are hardcoded.
- The mindmap uses the same `@xyflow/svelte` as the diagram editor. P2-012 suggests extracting shared code.
- The DatabaseViewer's `loadDatabase` calls the backend's `query_database` (Section 5). The 500-row cap (DBQUERY_ROW_LIMIT) is enforced server-side; the frontend should also show a "showing first 500 rows" indicator.
- The Kanban view's column grouping depends on the column type being `Select` (single-value). For `MultiSelect`, the behavior may be undefined.
- The `defaultCellValue` function in `types/index.ts` is a contract with the backend's `default_value_for_type`. Any new column type must be added to both.
- The diagram editor's node types (Circle, Rect, Triangle, Sticky, Image) are stored in the `.diagram` file as a `type` discriminator. Adding a new node type means updating the schema.
- The chart embed's data flow is: SQL → backend query → JSON → ChartRenderer. The data shape is `{columns, rows, editable, injected_row_id, sources, skipped}`. This is the contract.
- The mindmap renders note titles as nodes. The connection algorithm is a separate concern; verify it uses the wikilink graph (Section 6 search).

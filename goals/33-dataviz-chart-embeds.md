# Goal 33: Dataviz — Chart Embeds for Databases

**Section:** §33
**Depends on:** In-note databases (Phase 3)
**Blocks:** None
**Status:** ✅ Shipped (frontend v0.22.0)

## Objective

Add inline chart visualization embedded in notes via `dataviz` fenced code blocks, querying `.hnotesdb` databases and rendering results as charts. Mirrors the `dbquery` embed pattern end-to-end.

## Stack

| Component | Technology | Purpose |
|-----------|-----------|---------|
| Chart rendering | `chart.js` (npm) | All 8 chart types |
| Heatmap plugin | `chartjs-chart-matrix` | Heatmap chart type |
| Treemap plugin | `chartjs-chart-treemap` | Treemap chart type |
| SQL generation | Pure TypeScript | Config → SQL conversion |
| Config parsing | Pure TypeScript | Parse fence key-value pairs |
| TipTap extension | `svelte-tiptap` (existing) | SvelteNodeViewRenderer |
| API client | `@api/client` (existing) | Reuses `queryDatabase()` |
| Reactive store | Svelte 5 runes (existing) | `dbRevisions` subscription |

## No Backend Changes

All data flows through the existing `POST /api/v1/databases/:path/query` endpoint. The frontend generates SQL from the chart config and sends it to the same `DbQueryRequest`/`DbQueryResponse` pipeline.

## Sub-Goals

### 33A: Utilities — Config parser + SQL generator
- [x] Create `frontend/src/utils/datavizConfig.ts`
  - `parseDatavizFence(body)` — extracts `-- @from` path + YAML-like key-value config
  - `generateDatavizSQL(config)` — converts chart config to SQL SELECT
  - `DatavizConfig` type: `{ chart: DatavizChartType, x: string, y: string, [key: string]: string }`
  - `DatavizChartType` union: `'bar' | 'line' | 'pie' | 'scatter' | 'area' | 'table' | 'heatmap' | 'treemap'`
- [x] Create `frontend/src/utils/datavizConfig.test.ts` (27 tests)
  - Parse: valid config, missing `@from`, missing chart type, invalid chart type, extra keys
  - SQL: all 8 chart types, `y: Count` aggregation, explicit columns, table wildcard

### 33B: Types
- [x] Add `DatavizConfig`, `DatavizChartType` to `frontend/src/types/index.ts`
- [x] Reuses existing `DbQueryResponse` for API responses — no new request/response types

### 33C: Chart renderer component
- [x] Install npm deps: `chart.js`, `chartjs-chart-matrix`, `chartjs-chart-treemap`
- [x] Create `frontend/src/components/dataviz/ChartRenderer.svelte`
  - Props: `{ chartType: DatavizChartType, data: DbQueryResponse }`
  - Maps `DbQueryResponse` columns/rows to Chart.js data structures per chart type
  - Chart.js lifecycle: create on mount, update on data change, destroy on unmount
  - Theme-aware: reads CSS custom properties for axis/grid colors
  - `table` type renders HTML table (no Chart.js)
  - Responsive: `responsive: true, maintainAspectRatio: false`

### 33D: DatavizEmbed component
- [x] Create `frontend/src/components/dataviz/DatavizEmbed.svelte`
  - Props: `{ path: string, config: DatavizConfig }`
  - Calls `queryDatabase(path, generateDatavizSQL(config), root)`
  - Reactive re-fetch on `getDbRevision(path)` changes
  - Header bar: path + chart type badge + row count
  - Error states: query error, empty results, invalid config
  - Follows `DbQueryEmbed.svelte` layout pattern

### 33E: TipTap extension + Node View
- [x] Create `frontend/src/components/database/CodeBlockNodeView.svelte` (replaces DbQueryNodeView)
  - Handles `language === 'dbquery'` and `language === 'dataviz'`
  - Renders `<DatavizEmbed>` for dataviz blocks, `<DbQueryEmbed>` for dbquery blocks
  - Plain code block fallback for all other languages
- [x] Update `frontend/src/utils/dbqueryNodeExtension.ts` → exports `CodeBlockWithEmbeds`
  - `DbqueryAwareCodeBlock` kept as deprecated alias

### 33F: Markdown renderer + NoteViewer hydration
- [x] Update `frontend/src/utils/markdown.ts`
  - Added `langKey === 'dataviz'` branch in `code()` renderer
  - Renders `<div data-dataviz-embed data-dataviz-path="..." data-dataviz-config="...">`
  - Added `data-dataviz-embed`, `data-dataviz-path`, `data-dataviz-config` to DOMPurify allowlists
- [x] Update `frontend/src/components/NoteViewer.svelte`
  - `hydrateEmbeds()` replaces `hydrateDbqueryEmbeds()` — handles both dbquery and dataviz
  - `querySelectorAll('[data-dataviz-embed]')` → mount `DatavizEmbed` with parsed config

### 33G: Slash command
- [x] Add `/Data Viz` slash command to `SLASH_COMMANDS` in `slashCommandItems.ts`
  - Placed after existing `Database Query` command
  - Template: `-- @from path/to/database\nchart: bar\nx: Column1\ny: Count`
  - Inserts `codeBlock` with `language: 'dataviz'`
- [x] Add test coverage in `slashCommandItems.test.ts` (3 new tests)

### 33H: Tests
- [x] `datavizConfig.test.ts` — 27 tests (parser + SQL generator)
- [x] `slashCommandItems.test.ts` — updated count + 3 new filter tests
- [x] `npx svelte-check --threshold error` — 0 errors
- [x] `npx vitest run` — 2268 tests passing

## Version
- Frontend: v0.22.0
- Backend: no change
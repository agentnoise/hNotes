---
goal_id: goal-16a-backend-workspace-api
phase: Middle
priority: P2
status: in_progress
owner_skill: hnotes-backend-dev
depends_on: [backend-mvp-api-endpoints]
requirements_refs:
  - requirements.md#4-workspaces
  - requirements.md#active-workspace-selection
---

# Goal 16a: Backend Workspace API

## Objective
Implement workspace management API endpoints that allow users to create, read, update, and delete named workspaces, each with a display name, root path, and optional settings. Also provide an active workspace preference endpoint so the frontend can persist and retrieve the selected workspace across sessions and devices.

## Tasks
1. Create `Workspace` struct in `src/storage/types.rs` with fields: `id` (String/UUID), `name` (String), `root_path` (String), `settings` (optional HashMap for theme preference, etc.), `created_at` (u64).
2. Create `src/storage/workspace.rs` module with CRUD operations for workspaces stored in `data/.workspaces.json`.
3. Add workspace API endpoints in `src/api/workspace.rs`:
   - `GET /api/v1/workspaces` — List all workspaces.
   - `POST /api/v1/workspaces` — Create a new workspace (body: `{name, root_path, settings?}`).
   - `PUT /api/v1/workspaces/{id}` — Update workspace name, root path, or settings.
   - `DELETE /api/v1/workspaces/{id}` — Delete a workspace (does not delete files on disk).
   - `GET /api/v1/workspaces/active` — Return the currently active workspace preference (workspace ID or 404 if none set).
   - `PUT /api/v1/workspaces/active` — Set the active workspace preference (body: `{workspace_id}`).
4. Register workspace routes in `src/api/mod.rs`.
5. Pass workspace store via `AppState` to the API handlers.
6. Write unit tests for workspace CRUD operations, active preference endpoints, and API integration.
7. Document the workspace API in `documentation/workspace_api.md`.
8. Bump version in `Cargo.toml`.

## Acceptance Criteria
- [ ] `GET /api/v1/workspaces` returns 200 with a JSON array of workspaces, each containing `id`, `name`, `root_path`, `settings`, `created_at`.
- [ ] `POST /api/v1/workspaces` with `{name, root_path}` returns 201 with the created workspace.
- [ ] `POST /api/v1/workspaces` with empty `name` or empty `root_path` returns 400 Bad Request.
- [ ] `PUT /api/v1/workspaces/{id}` updates the workspace and returns 200 with the updated workspace.
- [ ] `DELETE /api/v1/workspaces/{id}` returns 204 No Content.
- [ ] `DELETE /api/v1/workspaces/{id}` for non-existent workspace returns 404 Not Found.
- [ ] `GET /api/v1/workspaces/active` returns 200 with `{workspace_id: string}` when a preference is set.
- [ ] `GET /api/v1/workspaces/active` returns 404 when no active workspace preference exists.
- [ ] `PUT /api/v1/workspaces/active` with `{workspace_id}` returns 204 No Content.
- [ ] `PUT /api/v1/workspaces/active` with empty or non-existent `workspace_id` returns 400 Bad Request.
- [ ] Workspace configuration persists across server restarts (stored in `.workspaces.json`).
- [ ] Active workspace preference persists across server restarts (stored in `.workspaces.json`).
- [ ] Deleting a workspace does NOT delete files on disk.
- [ ] All existing tests continue to pass.

## Out of Scope
- File tree scoped to workspace root (handled in Goal 16c).
- Workspace-specific theme application (frontend reads workspace settings, applies theme — handled in Goal 16b/16c).
- Workspace permissions or sharing (single-user app for Phase 2).
- Multiple users or per-user workspace isolation.

## Notes
- Workspaces are persisted in `data/.workspaces.json` as a simple JSON file containing both the workspace list and the active preference. This is sufficient for a single-user app in Phase 2.
- The existing file tree endpoint (`GET /api/v1/files`) should accept an optional `root` query parameter to scope the tree to a workspace root directory; this is covered in Goal 16c.
- Consider default workspace creation on first start if `.workspaces.json` does not exist.

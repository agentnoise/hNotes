---
goal_id: goal-16e-frontend-workspace-crud-api
phase: Middle
priority: P2
status: shipped
owner_skill: hnotes-frontend-dev
depends_on: [goal-16a-backend-workspace-api]
requirements_refs:
  - requirements.md#7-workspaces
---

# Goal 16e: Frontend Workspace CRUD API Layer

## Objective
Add `createWorkspace`, `updateWorkspace`, and `deleteWorkspace` API methods to the frontend workspace client so that workspace management UIs (settings section, switcher shortcuts) can perform full CRUD on workspaces. The backend endpoints already exist for all three operations — this goal adds the missing frontend API methods and store actions.

## Tasks
1. Add `createWorkspace(name: string, rootPath: string, settings?: Record<string, string>)` to `frontend/src/api/workspace.ts` — sends `POST /api/v1/workspaces` with JSON body `{name, root_path, settings}` and returns the created `Workspace` object.
2. Add `updateWorkspace(id: string, updates: {name?: string, root_path?: string, settings?: Record<string, string>})` to `frontend/src/api/workspace.ts` — sends `PUT /api/v1/workspaces/{id}` with JSON body of the partial update and returns the updated `Workspace` object.
3. Add `deleteWorkspace(id: string)` to `frontend/src/api/workspace.ts` — sends `DELETE /api/v1/workspaces/{id}` and resolves on 204 success.
4. Add `WorkspaceUpdatePayload` and `CreateWorkspaceRequest` types to `frontend/src/types/index.ts`.
5. Add `createWorkspace`, `updateWorkspace`, and `deleteWorkspace` store actions to `workspaceStore.svelte.ts`:
   - `createWorkspace(name, rootPath, settings?)`: calls the API, refreshes the workspace list from the backend, optionally sets the new workspace as active, and triggers a tree reload.
   - `updateWorkspace(id, updates)`: calls the API, refreshes the workspace list from the backend, and if the updated workspace is the active one, triggers a tree reload.
   - `deleteWorkspace(id)`: calls the API. If the deleted workspace was active, falls back to the first remaining workspace (or null if none remain). Refreshes the list and triggers a tree reload if the active workspace changed.
6. Write unit tests for `createWorkspace`, `updateWorkspace`, and `deleteWorkspace` in `frontend/src/api/workspace.test.ts`.
7. Write unit tests for the store actions (create refreshes list, delete falls back, update refreshes if active).
8. Bump frontend version in `package.json`.

## Acceptance Criteria
- [ ] `createWorkspace("My Notes", "my-notes")` sends `POST /api/v1/workspaces` with `{name: "My Notes", root_path: "my-notes"}` and returns the created `Workspace`.
- [ ] `updateWorkspace("ws-id", {name: "Renamed"})` sends `PUT /api/v1/workspaces/ws-id` with `{name: "Renamed"}` and returns the updated `Workspace`.
- [ ] `deleteWorkspace("ws-id")` sends `DELETE /api/v1/workspaces/ws-id` and resolves successfully on 204.
- [ ] Store `createWorkspace` action: after successful API call, the workspace list is refreshed from the backend and the new workspace can be found by name in the list.
- [ ] Store `createWorkspace` action with `setActive=true`: after creation, `getActiveWorkspaceId()` returns the new workspace's ID and the file tree is reloaded with the new root path.
- [ ] Store `updateWorkspace` action: if the updated workspace is the active one, the tree reloads with the updated root path. If not active, no tree reload occurs.
- [ ] Store `deleteWorkspace` action: if the deleted workspace was active, `getActiveWorkspaceId()` returns the first remaining workspace's ID (or null if list is empty), and the tree reloads.
- [ ] Store `deleteWorkspace` action: if the deleted workspace was not active, the active workspace stays the same and no tree reload occurs.
- [ ] All API error responses (400, 404, 409) are surfaced as rejected promises with useful error messages.
- [ ] All existing tests continue to pass (`npm test`).

## Out of Scope
- Workspace management UI components (Goal 16f handles the settings section and switcher integration).
- Changing the active workspace from this goal (the `setActiveWorkspace` store action already exists — this goal adds CRUD only).
- Backend changes (all endpoints already exist).

## Notes
- The backend already validates: empty name/root_path → 400, duplicate name → 409, non-existent workspace → 404. The frontend should handle these gracefully.
- After mutations, the store should always refresh the full list from `GET /api/v1/workspaces` rather than appending/removing locally, to avoid stale state.
- The `createWorkspace` store action should accept an optional `setActive` parameter (default `true`) so the settings UI can create a workspace without immediately switching to it if desired.
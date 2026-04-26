---
goal_id: goal-16d-backend-workspace-default-provisioning
phase: Middle
priority: P1
status: shipped
owner_skill: hnotes-backend-dev
depends_on: [goal-16a-backend-workspace-api]
requirements_refs:
  - requirements.md#7-workspaces
---

# Goal 16d: Auto-Provision Default Workspace on First Run

## Objective
When the backend starts and finds an empty workspaces config (no `.workspaces.json` file or an empty workspace list), it should automatically create a default workspace named "hnotes" with root path "Documents". This ensures the workspace switcher dropdown always has at least one workspace to display, rather than showing an empty dropdown and "No workspace" label.

## Tasks
1. Modify `WorkspaceManager::new()` (or add a post-initialization step in `main.rs`) to check if `workspaces` is empty after loading the config and, if so, create a default workspace with `name: "hnotes"`, `root_path: "Documents"`, and an empty `settings` map.
2. Automatically set the default workspace as the active workspace preference when it is auto-provisioned.
3. Persist the auto-provisioned workspace to disk immediately (the `.workspaces.json` file).
4. Log an informational message when auto-provisioning occurs (e.g., `"No workspaces found; created default workspace 'hnotes'"`).
5. Add a backend test verifying that a fresh `WorkspaceManager` with no config file auto-creates the "hnotes" workspace and sets it active.
6. Add a backend test verifying that an existing workspaces config is NOT overwritten (no auto-provisioning when workspaces already exist).
7. Bump version in `Cargo.toml`.
8. Document the auto-provisioning behavior in `documentation/workspace_api.md` or equivalent.

## Acceptance Criteria
- [ ] On first startup with no `.workspaces.json` file, `GET /api/v1/workspaces` returns an array containing exactly one workspace with `name: "hnotes"` and `root_path: "Documents"`.
- [ ] On first startup with no `.workspaces.json` file, `GET /api/v1/workspaces/active` returns `{workspace_id: "<id>"}` matching the default workspace's ID (not 404).
- [ ] The `.workspaces.json` file is created on disk with the default workspace after auto-provisioning.
- [ ] If `.workspaces.json` already exists with one or more workspaces, no additional workspace is auto-created (existing data is preserved).
- [ ] The server logs an informational message when auto-provisioning a default workspace.
- [ ] Backend test: fresh `WorkspaceManager` creates default workspace → `config().workspaces.len() == 1` and `config().workspaces[0].name == "hnotes"`.
- [ ] Backend test: existing workspaces are preserved → `WorkspaceManager::from_config(data_dir, existing_config)` does not add a default workspace.
- [ ] All existing backend tests continue to pass (`cargo test`).

## Out of Scope
- Frontend workspace creation UI (separate goal: `frontend-workspace-create-ui`).
- Changing the default workspace name or root path via config file (future enhancement).
- Deleting or renaming the default workspace via API (already supported by existing CRUD endpoints).

## Notes
- The default workspace `root_path: "Documents"` matches the existing data directory structure (`data/Documents/` is where notes are stored).
- The default workspace name "hnotes" should NOT be hardcoded as a magic string in business logic — it should be a named constant in the workspace module (e.g., `DEFAULT_WORKSPACE_NAME` and `DEFAULT_WORKSPACE_ROOT_PATH`).
- Auto-provisioning should happen inside `WorkspaceManager::new()` after `load_config()` returns an empty config, so that the workspace is available before any API handler runs.
- This is a P1 fix because without it, the workspace switcher dropdown is completely empty and non-functional for new installations.
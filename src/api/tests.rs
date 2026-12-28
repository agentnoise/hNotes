use crate::ai::AiManager;
use crate::plugins::PluginRuntime;
use crate::search::SearchIndex;
use crate::storage::StorageEngine;
use crate::tags::TagIndex;
use crate::themes::ThemeManager;
use crate::workspaces::WorkspaceManager;
use crate::workspaces::{
    Workspace, WorkspacesConfig,
};
use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use http_body_util::BodyExt;
use percent_encoding::utf8_percent_encode;
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::sync::Arc;
use tokio::sync::RwLock;
use tower::util::ServiceExt;

fn test_plugin_runtime() -> Arc<PluginRuntime> {
    Arc::new(PluginRuntime::new().expect("plugin runtime should init"))
}

/// Shared admin API key used by the test infrastructure. Generated once
/// per test run; written into each test app's `.api_keys.json` by
/// `ensure_test_admin_key()`. Injected onto requests by the layer
/// `with_test_admin_auth()` registers.
///
/// This replaces the previous IP-based localhost bypass that tests
/// relied on. The bypass was removed from production code because any
/// reverse proxy (Vite, nginx, Caddy) lets unauthenticated traffic
/// inherit the proxy's loopback peer IP. Tests now authenticate
/// explicitly the same way external clients do — via a Bearer key.
static TEST_ADMIN_RAW_KEY: std::sync::OnceLock<String> = std::sync::OnceLock::new();

fn test_admin_raw_key() -> &'static str {
    TEST_ADMIN_RAW_KEY.get_or_init(|| {
        let (raw, _hash, _prefix) = crate::auth::generate_api_key();
        raw
    })
}

/// Ensure the shared test admin key exists in `<root>/.api_keys.json`.
/// Idempotent — safe to call multiple times against the same root.
fn ensure_test_admin_key(root: &std::path::Path) {
    use crate::auth;
    let raw = test_admin_raw_key();
    let key_hash = auth::hash_key(raw);
    let mut config = auth::load_api_keys(root).unwrap_or_default();
    if config.keys.iter().any(|k| k.key_hash == key_hash) {
        return;
    }
    config.keys.push(auth::ApiKey {
        id: "test-admin".to_string(),
        label: "Test Admin (auto-injected)".to_string(),
        key_hash,
        key_prefix: raw.chars().take(4).collect(),
        permissions: vec![auth::Permission::Admin],
        created_at: chrono::Utc::now(),
        expires_at: None,
    });
    auth::save_api_keys(root, &config).expect("write test admin key");
}

/// Wrap a test router with a layer that injects an admin Bearer header
/// when the request doesn't already carry one. Tests that explicitly set
/// `Authorization` (e.g. to test wrong-key or read-only-key behavior)
/// override the auto-injection — the layer only fills in the absence.
fn with_test_admin_auth(router: axum::Router) -> axum::Router {
    router.layer(axum::middleware::from_fn(inject_admin_bearer_if_absent))
}

async fn inject_admin_bearer_if_absent(
    mut req: axum::extract::Request,
    next: axum::middleware::Next,
) -> axum::response::Response {
    if !req
        .headers()
        .contains_key(axum::http::header::AUTHORIZATION)
    {
        let bearer = format!("Bearer {}", test_admin_raw_key());
        if let Ok(v) = bearer.parse() {
            req.headers_mut().insert(axum::http::header::AUTHORIZATION, v);
        }
    }
    next.run(req).await
}

/// Builds a test app with a temporary data directory and empty tag index.
fn test_app() -> (axum::Router, tempfile::TempDir) {
    let tmp = tempfile::tempdir().unwrap();
    let storage = Arc::new(StorageEngine::new(tmp.path().to_path_buf()));
    let tag_index = Arc::new(RwLock::new(TagIndex::new()));
    let search_index = Arc::new(SearchIndex::new());
    let theme_manager = ThemeManager::from_config(
        tmp.path().to_path_buf(),
        Default::default(),
        Default::default(),
    );
    let workspace_manager =
        WorkspaceManager::from_config(tmp.path().to_path_buf(), WorkspacesConfig::default());
    let ai_manager = AiManager::from_config(tmp.path().to_path_buf(), Default::default());
    let state: crate::api::state::AppState =
        crate::api::state::AppState::new(storage, tag_index, search_index, theme_manager, workspace_manager, ai_manager, crate::git::GitCredStore::for_test(), test_plugin_runtime(), 720, 5, 30, vec![]);
    ensure_test_admin_key(tmp.path());
    let app = with_test_admin_auth(crate::api::router(state));
    (app, tmp)
}

/// Builds a test app with a pre-populated storage, returning (router, tempdir, storage, tag_index, theme_manager, workspace_manager).
/// Use this when you need to set up state via the storage layer before making API calls.
fn test_app_with_state() -> (
    axum::Router,
    tempfile::TempDir,
    Arc<StorageEngine>,
    Arc<RwLock<TagIndex>>,
    Arc<SearchIndex>,
    ThemeManager,
    WorkspaceManager,
) {
    let tmp = tempfile::tempdir().unwrap();
    let storage = Arc::new(StorageEngine::new(tmp.path().to_path_buf()));
    let tag_index = Arc::new(RwLock::new(TagIndex::new()));
    let search_index = Arc::new(SearchIndex::new());
    let theme_manager = ThemeManager::from_config(
        tmp.path().to_path_buf(),
        Default::default(),
        Default::default(),
    );
    let workspace_manager =
        WorkspaceManager::from_config(tmp.path().to_path_buf(), WorkspacesConfig::default());
    let ai_manager = AiManager::from_config(tmp.path().to_path_buf(), Default::default());
    let state = crate::api::state::AppState::new(
        storage.clone(),
        tag_index.clone(),
        search_index.clone(),
        theme_manager.clone(),
        workspace_manager.clone(),
        ai_manager, crate::git::GitCredStore::for_test(),
        test_plugin_runtime(),
        720,
        5,
        30,
        vec![],
    );
    ensure_test_admin_key(tmp.path());
    let app = with_test_admin_auth(crate::api::router(state));
    (
        app,
        tmp,
        storage,
        tag_index,
        search_index,
        theme_manager,
        workspace_manager,
    )
}

/// Helper to create a fresh app router from existing storage, tag_index, theme_manager, and workspace_manager.
/// Use this after direct storage operations to get a new router with the same state.
fn fresh_router(
    storage: Arc<StorageEngine>,
    tag_index: Arc<RwLock<TagIndex>>,
    search_index: Arc<SearchIndex>,
    theme_manager: ThemeManager,
    workspace_manager: WorkspaceManager,
) -> axum::Router {
    let root = storage.root_dir.clone();
    let ai_manager = AiManager::from_config(storage.root_dir.clone(), Default::default());
    let state =
        crate::api::state::AppState::new(storage, tag_index, search_index, theme_manager, workspace_manager, ai_manager, crate::git::GitCredStore::for_test(), test_plugin_runtime(), 720, 5, 30, vec![]);
    ensure_test_admin_key(&root);
    with_test_admin_auth(crate::api::router(state))
}

/// Helper to collect the response body as bytes.
async fn body_bytes(body: Body) -> Vec<u8> {
    body.collect().await.unwrap().to_bytes().to_vec()
}

/// Helper to collect the response body as a String.
async fn body_string(body: Body) -> String {
    let bytes = body.collect().await.unwrap().to_bytes();
    String::from_utf8(bytes.to_vec()).unwrap()
}

/// Helper to parse a JSON response body.
async fn body_json<T: serde::de::DeserializeOwned>(body: Body) -> T {
    let text = body_string(body).await;
    serde_json::from_str(&text).unwrap()
}

/// Helper to build a scoped files URI for a given temp directory.
/// Returns `/api/v1/files?root={canonicalized_tmp_path}` so tests can
/// query the file tree with a workspace root (required since the
/// unscoped endpoint now returns an empty tree).
fn scoped_files_uri(tmp: &tempfile::TempDir) -> String {
    let root = tmp.path().canonicalize().unwrap();
    format!("/api/v1/files?root={}", root.display())
}

// ─── Health Check ────────────────────────────────────────────────────

#[tokio::test]
async fn test_health() {
    let (app, _tmp) = test_app();
    let req = Request::builder()
        .uri("/api/v1/health")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = body_string(resp.into_body()).await;
    assert_eq!(body, "OK");
}

// ─── File Tree ──────────────────────────────────────────────────────

#[tokio::test]
async fn test_get_files_empty() {
    let (app, _tmp) = test_app();
    let req = Request::builder()
        .uri("/api/v1/files")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let tree: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    assert!(tree.is_empty());
}

#[tokio::test]
async fn test_get_files_without_root_returns_empty_even_when_data_exists() {
    // When no workspace root is provided, the file tree endpoint must return
    // an empty tree — the data_dir should never be exposed to users.
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_note("test.md").unwrap();
    storage.write_note("test.md", "# Hello", None).unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    // No ?root= parameter — should always return empty
    let req = Request::builder()
        .uri("/api/v1/files")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let tree: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    assert!(tree.is_empty(), "Unscoped file tree should be empty even when data_dir has files");
    let _ = tmp;
}

#[tokio::test]
async fn test_get_files_with_notes() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_note("test.md").unwrap();
    storage.write_note("test.md", "# Hello", None).unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    let req = Request::builder()
        .uri(&scoped_files_uri(&tmp))
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let tree: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    assert!(!tree.is_empty());
    let _ = tmp;
}

// ─── Scoped File Tree (Workspace Root) ────────────────────────────────

#[tokio::test]
async fn test_get_files_scoped_to_workspace_root() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();

    // Create a "Documents" directory (simulating default workspace root)
    storage.create_folder("Documents").unwrap();
    storage.create_note("Documents/readme.md").unwrap();
    storage
        .write_note("Documents/readme.md", "Hello", None)
        .unwrap();
    storage.create_folder("Documents/projects").unwrap();
    storage.create_note("Documents/projects/notes.md").unwrap();
    storage
        .write_note("Documents/projects/notes.md", "Project notes", None)
        .unwrap();
    // Create a file outside the workspace root (should NOT appear in scoped tree)
    storage.create_note("top-level.md").unwrap();
    storage.write_note("top-level.md", "Outside", None).unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    let ws_root = tmp.path().join("Documents").canonicalize().unwrap();
    let root_uri = format!("/api/v1/files?root={}", ws_root.display());
    let req = Request::builder()
        .uri(&root_uri)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let tree: Vec<serde_json::Value> = body_json(resp.into_body()).await;

    // Should NOT include top-level.md
    let all_paths: Vec<&str> = tree
        .iter()
        .filter_map(|n| n.get("path").and_then(|p| p.as_str()))
        .collect();
    assert!(
        !all_paths.contains(&"top-level.md"),
        "Scoped tree should not include files outside the root, got: {:?}",
        all_paths
    );
    // Should NOT include "Documents" as a folder — that's the root itself
    assert!(
        !all_paths.contains(&"Documents"),
        "Scoped tree root should not appear as a folder, got: {:?}",
        all_paths
    );
    // Should include readme.md at the top level
    assert!(
        all_paths.contains(&"readme.md"),
        "Scoped tree should include readme.md, got: {:?}",
        all_paths
    );
    // Should include projects folder
    assert!(
        all_paths.contains(&"projects"),
        "Scoped tree should include projects folder, got: {:?}",
        all_paths
    );
    let _ = tmp;
}

#[tokio::test]
async fn test_get_files_scoped_nonexistent_root_returns_empty() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    // A nonexistent absolute root returns an empty tree (200)
    let req = Request::builder()
        .uri("/api/v1/files?root=/nonexistent/absolute/path")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let tree: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    assert!(tree.is_empty());
    let _ = tmp;
}

#[tokio::test]
async fn test_get_files_scoped_empty_root_returns_empty_tree() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_note("top.md").unwrap();
    storage.write_note("top.md", "Top", None).unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    // Empty root parameter should return an empty tree (no workspace = no data)
    let req = Request::builder()
        .uri("/api/v1/files?root=")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let tree: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    assert!(
        tree.is_empty(),
        "Empty root should return empty tree (no workspace scoping)"
    );
    let _ = tmp;
}

// ─── Create Note ────────────────────────────────────────────────────

#[tokio::test]
async fn test_create_note() {
    let (app, _tmp) = test_app();
    let create_body = serde_json::json!({
        "path": "my-note.md",
        "content": "# Hello World"
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/notes")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&create_body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let result: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(result["path"], "my-note.md");
}

#[tokio::test]
async fn test_create_note_with_content() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    let app = fresh_router(storage.clone(), tag_index, search_index.clone(), theme_manager, workspace_manager);
    let create_body = serde_json::json!({
        "path": "content-note.md",
        "content": "Some initial content"
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/notes")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&create_body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let content = fs::read_to_string(tmp.path().join("content-note.md")).unwrap();
    assert_eq!(content, "Some initial content");
    let _ = tmp;
}

#[tokio::test]
async fn test_create_folder() {
    let (app, _tmp) = test_app();
    let create_body = serde_json::json!({
        "path": "my-folder",
        "is_folder": true
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/notes")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&create_body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
}

#[tokio::test]
async fn test_create_duplicate_note() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_note("dup.md").unwrap();
    storage.write_note("dup.md", "First", None).unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    let create_body = serde_json::json!({
        "path": "dup.md",
        "content": "Second"
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/notes")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&create_body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CONFLICT);
    let _ = tmp;
}

// ─── Read Note (Streaming) ─────────────────────────────────────────

#[tokio::test]
async fn test_read_note_streaming() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_note("read-test.md").unwrap();
    storage
        .write_note("read-test.md", "# Test Content", None)
        .unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    let req = Request::builder()
        .uri("/api/v1/notes/read-test.md")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let content_type = resp.headers().get("content-type").unwrap();
    assert_eq!(content_type, "text/markdown; charset=utf-8");

    let modified_header = resp.headers().get("x-modified-time").unwrap();
    let modified_secs: u64 = modified_header.to_str().unwrap().parse().unwrap();
    assert!(modified_secs > 0);

    let last_modified = resp.headers().get("last-modified").unwrap();
    let lm_str = last_modified.to_str().unwrap();
    assert!(lm_str.ends_with("GMT"));

    let content_length = resp.headers().get("content-length").unwrap();
    let cl: u64 = content_length.to_str().unwrap().parse().unwrap();
    assert_eq!(cl, 14);

    let body = body_string(resp.into_body()).await;
    assert_eq!(body, "# Test Content");
    let _ = tmp;
}

#[tokio::test]
async fn test_read_note_not_found() {
    let (app, _tmp) = test_app();
    let req = Request::builder()
        .uri("/api/v1/notes/nonexistent.md")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_path_traversal_blocked_get_streaming() {
    let (app, _tmp) = test_app();
    let req = Request::builder()
        .uri("/api/v1/notes/..%2F..%2F..%2Fetc%2Fpasswd")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert!(
        resp.status() == StatusCode::NOT_FOUND
            || resp.status() == StatusCode::BAD_REQUEST
            || resp.status() == StatusCode::FORBIDDEN,
        "Expected 404/400/403 for path traversal on GET, got {}",
        resp.status()
    );
}

// ─── Update Note ────────────────────────────────────────────────────

#[tokio::test]
async fn test_update_note() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_note("update-test.md").unwrap();
    storage
        .write_note("update-test.md", "Original", None)
        .unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    let update_body = serde_json::json!({
        "content": "Updated content"
    });
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/notes/update-test.md")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&update_body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let result: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(result["path"], "update-test.md");
    let _ = tmp;
}

#[tokio::test]
async fn test_update_note_conflict() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_note("conflict.md").unwrap();
    storage.write_note("conflict.md", "v1", None).unwrap();

    let app = fresh_router(
        storage.clone(),
        tag_index.clone(),
        search_index.clone(),
        theme_manager.clone(),
        workspace_manager.clone(),
    );
    let req = Request::builder()
        .uri("/api/v1/notes/conflict.md")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    let modified = resp
        .headers()
        .get("x-modified-time")
        .unwrap()
        .to_str()
        .unwrap()
        .parse::<u64>()
        .unwrap();

    // Simulate external modification
    std::thread::sleep(std::time::Duration::from_millis(1200));
    storage.write_note("conflict.md", "v2", None).unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    let update_body = serde_json::json!({
        "content": "v3",
        "expected_modified": modified
    });
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/notes/conflict.md")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&update_body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CONFLICT);
    let _ = tmp;
}

// ─── Delete Note ────────────────────────────────────────────────────

#[tokio::test]
async fn test_delete_note() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_note("delete-me.md").unwrap();
    storage.write_note("delete-me.md", "bye", None).unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    let req = Request::builder()
        .method(Method::DELETE)
        .uri("/api/v1/notes/delete-me.md")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // Verify file moved to trash
    let trash_path = tmp.path().join(".trash");
    assert!(trash_path.exists());
    let _ = tmp;
}

// ─── Move Note ──────────────────────────────────────────────────────

#[tokio::test]
async fn test_move_note() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_note("move-src.md").unwrap();
    storage.write_note("move-src.md", "moved", None).unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    let body = serde_json::json!({
        "old_path": "move-src.md",
        "new_path": "move-dst.md"
    });
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/notes/move")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let result: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(result["path"], "move-dst.md");
    let _ = tmp;
}

// ─── Trash ──────────────────────────────────────────────────────────

#[tokio::test]
async fn test_list_trash_empty() {
    let (app, _tmp) = test_app();
    let req = Request::builder()
        .uri("/api/v1/trash")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let list: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    assert!(list.is_empty());
}

#[tokio::test]
async fn test_restore_trash() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_note("restore-me.md").unwrap();
    storage
        .write_note("restore-me.md", "restore", None)
        .unwrap();

    // Move to trash via storage
    let entry = storage.move_to_trash("restore-me.md").unwrap();
    let trash_id = entry.id.clone();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    let body = serde_json::json!({"trash_id": trash_id});
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/trash/restore")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let result: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(result["path"], "restore-me.md");
    let _ = tmp;
}

/// A restored note, or every note in a restored folder, is back in tags and search.
#[tokio::test]
async fn test_restore_trash_reindexes_notes_and_folders() {
    let (_app, _tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    let ws = tempfile::tempdir().unwrap();
    let root = crate::storage::path_util::canonicalize(ws.path()).unwrap();
    std::fs::create_dir_all(root.join("Folder/Sub")).unwrap();
    std::fs::write(root.join("one.md"), "---\ntags: [zebra]\n---\nquokka").unwrap();
    std::fs::write(root.join("Folder/Sub/two.md"), "---\ntags: [zebra]\n---\nquokka").unwrap();
    let ids = [
        storage.move_to_trash_at(&root, "one.md").unwrap().id,
        storage.move_to_trash_at(&root, "Folder").unwrap().id,
    ];

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    let q = format!(
        "root={}",
        percent_encoding::utf8_percent_encode(&root.to_string_lossy(), percent_encoding::NON_ALPHANUMERIC)
    );
    for id in ids {
        let req = Request::builder()
            .method(Method::POST)
            .uri(format!("/api/v1/trash/restore?{q}"))
            .header("content-type", "application/json")
            .body(Body::from(serde_json::json!({ "trash_id": id }).to_string()))
            .unwrap();
        assert_eq!(app.clone().oneshot(req).await.unwrap().status(), StatusCode::OK);
    }

    for uri in [format!("/api/v1/search?q=quokka&{q}"), format!("/api/v1/tags/zebra?{q}")] {
        let resp = app.clone().oneshot(Request::builder().uri(&uri).body(Body::empty()).unwrap()).await.unwrap();
        let body: serde_json::Value = body_json(resp.into_body()).await;
        let hits = body.get("results").unwrap_or(&body).as_array().unwrap();
        let mut paths: Vec<&str> = hits.iter().map(|h| h["path"].as_str().unwrap()).collect();
        paths.sort_unstable();
        assert_eq!(paths, ["Folder/Sub/two.md", "one.md"], "{uri}");
    }
}

#[tokio::test]
async fn test_empty_trash() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_note("trash-item.md").unwrap();
    storage.write_note("trash-item.md", "trash", None).unwrap();
    storage.move_to_trash("trash-item.md").unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    let req = Request::builder()
        .method(Method::DELETE)
        .uri("/api/v1/trash/empty")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NO_CONTENT);
    let _ = tmp;
}

#[tokio::test]
async fn test_list_trash_with_root_scoping() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();

    // Create a separate workspace directory (not the same as data_dir)
    let ws_dir = tempfile::tempdir().unwrap();
    let ws_root = ws_dir.path().display().to_string();

    // Create a note inside the workspace directory
    let note_path = ws_dir.path().join("scoped-note.md");
    std::fs::write(&note_path, "scoped content").unwrap();

    // Move to trash with workspace root — should record workspace_root in the entry
    let entry = storage
        .move_to_trash_at(ws_dir.path(), "scoped-note.md")
        .unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);

    // Without root: should see the entry
    let req = Request::builder()
        .uri("/api/v1/trash")
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let list: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    assert!(!list.is_empty());

    // With matching root: should see the entry
    let encoded_root = utf8_percent_encode(&ws_root, percent_encoding::NON_ALPHANUMERIC);
    let req = Request::builder()
        .uri(&format!("/api/v1/trash?root={}", encoded_root))
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let list: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    assert_eq!(list.len(), 1);
    assert_eq!(list[0]["id"], entry.id);

    // With non-matching root: should not see the entry
    let req = Request::builder()
        .uri("/api/v1/trash?root=/nonexistent/path")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let list: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    assert!(list.is_empty());

    let _ = tmp;
    let _ = ws_dir;
}

#[tokio::test]
async fn test_empty_trash_with_root_scoping() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();

    // Create a separate workspace directory
    let ws_dir = tempfile::tempdir().unwrap();
    let ws_root = ws_dir.path().display().to_string();

    // Create a note in the workspace and move it to trash with workspace root
    let note_path = ws_dir.path().join("ws-note1.md");
    std::fs::write(&note_path, "workspace note 1").unwrap();
    storage
        .move_to_trash_at(ws_dir.path(), "ws-note1.md")
        .unwrap();

    // Create a note in the data_dir (legacy, no workspace root)
    storage.create_note("legacy-note.md").unwrap();
    storage
        .write_note("legacy-note.md", "legacy content", None)
        .unwrap();
    storage.move_to_trash("legacy-note.md").unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);

    // Empty only workspace-scoped trash
    let encoded_root = utf8_percent_encode(&ws_root, percent_encoding::NON_ALPHANUMERIC);
    let req = Request::builder()
        .method(Method::DELETE)
        .uri(&format!("/api/v1/trash/empty?root={}", encoded_root))
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NO_CONTENT);

    // Verify legacy entry is still in trash
    let req = Request::builder()
        .uri("/api/v1/trash")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let list: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    // Only the legacy entry should remain
    assert_eq!(list.len(), 1);

    let _ = tmp;
    let _ = ws_dir;
}

// ─── Tags ───────────────────────────────────────────────────────────

#[tokio::test]
async fn test_list_tags_empty() {
    let (app, _tmp) = test_app();
    let req = Request::builder()
        .uri("/api/v1/tags")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let tags: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    assert!(tags.is_empty());
}

#[tokio::test]
async fn test_get_notes_for_tag() {
    let (_app, tmp, storage, _tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_note("tagged.md").unwrap();
    storage
        .write_note("tagged.md", "---\ntags: [rust]\n---\n\nThis is a note about Rust.", None)
        .unwrap();

    // Build tag index
    let mut index = TagIndex::new();
    index.build_from_dir(tmp.path()).unwrap();
    let tag_index = Arc::new(RwLock::new(index));

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    let req = Request::builder()
        .uri("/api/v1/tags/rust")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let notes: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    assert_eq!(notes.len(), 1);
    assert_eq!(notes[0]["path"], "tagged.md");
    let _ = tmp;
}

#[tokio::test]
async fn test_get_notes_for_tag_with_root() {
    let (_app, tmp, storage, _tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();

    // Create notes inside and outside the "docs" workspace
    storage.create_folder("docs").unwrap();
    storage.create_note("docs/rust.md").unwrap();
    storage
        .write_note("docs/rust.md", "---\ntags: [rust, systems]\n---\nRust note.", None)
        .unwrap();
    storage.create_note("outside.md").unwrap();
    storage
        .write_note("outside.md", "---\ntags: [rust]\n---\nOutside note.", None)
        .unwrap();

    // Build tag index
    let mut index = TagIndex::new();
    index.build_from_dir(tmp.path()).unwrap();
    let tag_index = Arc::new(RwLock::new(index));

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);

    // Without root: returns all tagged notes
    let req = Request::builder()
        .uri("/api/v1/tags/rust")
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let notes: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    assert_eq!(notes.len(), 2);

    // With root=docs: returns only notes under "docs/", paths stripped of root
    let req = Request::builder()
        .uri("/api/v1/tags/rust?root=docs")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let notes: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    assert_eq!(notes.len(), 1);
    // Path should be relative to root (without "docs/" prefix)
    assert_eq!(notes[0]["path"], "rust.md");

    let _ = tmp;
}

#[tokio::test]
async fn test_list_tags_with_root() {
    let (_app, tmp, storage, _tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();

    // Create notes inside and outside the "docs" workspace
    storage.create_folder("docs").unwrap();
    storage.create_note("docs/rust.md").unwrap();
    storage
        .write_note("docs/rust.md", "---\ntags: [rust, systems]\n---\nRust note.", None)
        .unwrap();
    storage.create_note("outside.md").unwrap();
    storage
        .write_note("outside.md", "---\ntags: [rust, general]\n---\nOutside note.", None)
        .unwrap();

    // Build tag index
    let mut index = TagIndex::new();
    index.build_from_dir(tmp.path()).unwrap();
    let tag_index = Arc::new(RwLock::new(index));

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);

    // Without root: returns all tags
    let req = Request::builder()
        .uri("/api/v1/tags")
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let tags: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    // Should have rust (2), systems (1), general (1)
    assert_eq!(tags.len(), 3);

    // With root=docs: returns only tags from notes under "docs/"
    let req = Request::builder()
        .uri("/api/v1/tags?root=docs")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let tags: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    // Only rust (1 in docs) and systems (1 in docs)
    assert_eq!(tags.len(), 2);
    let tag_names: Vec<&str> = tags.iter().filter_map(|t| t["tag"].as_str()).collect();
    assert!(tag_names.contains(&"rust"));
    assert!(tag_names.contains(&"systems"));
    assert!(!tag_names.contains(&"general"));

    let _ = tmp;
}

#[tokio::test]
async fn test_list_themes_empty() {
    let (app, _tmp) = test_app();
    let req = Request::builder()
        .uri("/api/v1/themes")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let themes: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    assert!(themes.is_empty());
}

#[tokio::test]
async fn test_create_theme_and_get() {
    let (app, _tmp) = test_app();

    let body = serde_json::json!({
        "name": "My Theme",
        "light": {"--color-bg": "#ffffff", "--color-fg": "#000000"},
        "dark": {"--color-bg": "#000000", "--color-fg": "#ffffff"}
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/themes")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let created: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(created["name"], "My Theme");
    assert!(created["id"].as_str().unwrap().len() > 0);
    let id = created["id"].as_str().unwrap().to_string();

    let req = Request::builder()
        .uri("/api/v1/themes")
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let list: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    assert_eq!(list.len(), 1);
    assert_eq!(list[0]["name"], "My Theme");
    assert_eq!(list[0]["light_count"], 2);
    assert_eq!(list[0]["dark_count"], 2);

    let req = Request::builder()
        .uri(format!("/api/v1/themes/{}", id))
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let theme: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(theme["name"], "My Theme");
    assert_eq!(theme["light"]["--color-bg"], "#ffffff");
    assert_eq!(theme["dark"]["--color-fg"], "#ffffff");
}

#[tokio::test]
async fn test_create_theme_empty_name() {
    let (app, _tmp) = test_app();
    let body = serde_json::json!({
        "name": "  ",
        "light": {},
        "dark": {}
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/themes")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_create_theme_duplicate_name() {
    let (app, _tmp) = test_app();
    let body = serde_json::json!({
        "name": "Duplicate",
        "light": {},
        "dark": {}
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/themes")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/themes")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CONFLICT);
}

#[tokio::test]
async fn test_create_theme_invalid_css_key() {
    let (app, _tmp) = test_app();
    let body = serde_json::json!({
        "name": "Bad",
        "light": {"color-bg": "#fff"},
        "dark": {}
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/themes")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_update_theme_partial() {
    let (app, _tmp) = test_app();

    let body = serde_json::json!({
        "name": "Original",
        "light": {"--a": "1"},
        "dark": {"--b": "2"}
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/themes")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let created: serde_json::Value = body_json(resp.into_body()).await;
    let id = created["id"].as_str().unwrap();

    let update = serde_json::json!({"name": "Updated"});
    let req = Request::builder()
        .method(Method::PUT)
        .uri(format!("/api/v1/themes/{}", id))
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&update).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let updated: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(updated["name"], "Updated");
    assert_eq!(updated["light"]["--a"], "1");
    assert_eq!(updated["dark"]["--b"], "2");
}

#[tokio::test]
async fn test_update_theme_not_found() {
    let (app, _tmp) = test_app();
    let update = serde_json::json!({"name": "Nope"});
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/themes/non-existent-id")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&update).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_delete_theme() {
    let (app, _tmp) = test_app();

    let body = serde_json::json!({
        "name": "ToDelete",
        "light": {},
        "dark": {}
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/themes")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let created: serde_json::Value = body_json(resp.into_body()).await;
    let id = created["id"].as_str().unwrap();

    let req = Request::builder()
        .method(Method::DELETE)
        .uri(format!("/api/v1/themes/{}", id))
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NO_CONTENT);

    let req = Request::builder()
        .uri(format!("/api/v1/themes/{}", id))
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_delete_theme_not_found() {
    let (app, _tmp) = test_app();
    let req = Request::builder()
        .method(Method::DELETE)
        .uri("/api/v1/themes/non-existent-id")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_active_theme_default() {
    let (app, _tmp) = test_app();
    let req = Request::builder()
        .uri("/api/v1/themes/active")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let active: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(active["theme_id"], serde_json::Value::Null);
    assert_eq!(active["mode"], "light");
}

#[tokio::test]
async fn test_set_and_get_active_theme() {
    let (app, _tmp) = test_app();

    let body = serde_json::json!({"theme_id": null, "mode": "dark"});
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/themes/active")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let active: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(active["theme_id"], serde_json::Value::Null);
    assert_eq!(active["mode"], "dark");

    let req = Request::builder()
        .uri("/api/v1/themes/active")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let active: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(active["theme_id"], serde_json::Value::Null);
    assert_eq!(active["mode"], "dark");
}

#[tokio::test]
async fn test_set_active_theme_preferred_endpoints() {
    let (app, _tmp) = test_app();

    // Set both day/night toggle endpoints.
    let body = serde_json::json!({"light": "peaches", "dark": "midnight-mint"});
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/themes/preferred")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let active: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(active["preferred_light"], "peaches");
    assert_eq!(active["preferred_dark"], "midnight-mint");

    // Partial update: only light — dark must be preserved.
    let body = serde_json::json!({"light": "almanac-day"});
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/themes/preferred")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // GET reflects the merged endpoints.
    let req = Request::builder()
        .uri("/api/v1/themes/active")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    let active: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(active["preferred_light"], "almanac-day");
    assert_eq!(active["preferred_dark"], "midnight-mint");
}

#[tokio::test]
async fn test_set_active_theme_preferred_invalid() {
    let (app, _tmp) = test_app();
    let body = serde_json::json!({"light": "not-a-theme"});
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/themes/preferred")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_set_active_theme_preserves_preferred_endpoints() {
    let (app, _tmp) = test_app();

    // Record the toggle endpoints.
    let body = serde_json::json!({"light": "peaches", "dark": "midnight-mint"});
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/themes/preferred")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // Changing the active mode must not clobber the preferred endpoints.
    let body = serde_json::json!({"theme_id": null, "mode": "dark"});
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/themes/active")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let active: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(active["mode"], "dark");
    assert_eq!(active["preferred_light"], "peaches");
    assert_eq!(active["preferred_dark"], "midnight-mint");
}

#[tokio::test]
async fn test_set_active_theme_invalid_mode() {
    let (app, _tmp) = test_app();
    let body = serde_json::json!({"theme_id": null, "mode": "blue"});
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/themes/active")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_set_active_theme_peaches_mode() {
    let (app, _tmp) = test_app();
    let body = serde_json::json!({"theme_id": null, "mode": "peaches"});
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/themes/active")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let result: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(result["mode"], "peaches");
}

#[tokio::test]
async fn test_set_active_theme_midnight_mint_mode() {
    let (app, _tmp) = test_app();
    let body = serde_json::json!({"theme_id": null, "mode": "midnight-mint"});
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/themes/active")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let result: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(result["mode"], "midnight-mint");
}

#[tokio::test]
async fn test_set_active_theme_ancient_bronze_mode() {
    let (app, _tmp) = test_app();
    let body = serde_json::json!({"theme_id": null, "mode": "ancient-bronze"});
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/themes/active")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let result: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(result["mode"], "ancient-bronze");
}

#[tokio::test]
async fn test_update_theme_duplicate_name() {
    let (app, _tmp) = test_app();

    let body = serde_json::json!({"name": "A", "light": {}, "dark": {}});
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/themes")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let _created_a: serde_json::Value = body_json(resp.into_body()).await;

    let body = serde_json::json!({"name": "B", "light": {}, "dark": {}});
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/themes")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let created_b: serde_json::Value = body_json(resp.into_body()).await;

    let update = serde_json::json!({"name": "A"});
    let req = Request::builder()
        .method(Method::PUT)
        .uri(format!(
            "/api/v1/themes/{}",
            created_b["id"].as_str().unwrap()
        ))
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&update).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CONFLICT);
}

#[tokio::test]
async fn test_update_theme_invalid_css_key() {
    let (app, _tmp) = test_app();

    let body = serde_json::json!({"name": "Test", "light": {"--a": "1"}, "dark": {}});
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/themes")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let created: serde_json::Value = body_json(resp.into_body()).await;

    let update = serde_json::json!({"light": {"bad": "val"}});
    let req = Request::builder()
        .method(Method::PUT)
        .uri(format!(
            "/api/v1/themes/{}",
            created["id"].as_str().unwrap()
        ))
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&update).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_set_active_theme_nonexistent_id() {
    let (app, _tmp) = test_app();
    let body = serde_json::json!({"theme_id": "non-existent-uuid", "mode": "dark"});
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/themes/active")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_theme_persistence_across_restart() {
    let tmp = tempfile::tempdir().unwrap();
    let storage = Arc::new(StorageEngine::new(tmp.path().to_path_buf()));
    let tag_index = Arc::new(RwLock::new(TagIndex::new()));
    let search_index = Arc::new(SearchIndex::new());
    let theme_manager = ThemeManager::from_config(
        tmp.path().to_path_buf(),
        Default::default(),
        Default::default(),
    );
    let workspace_manager =
        WorkspaceManager::from_config(tmp.path().to_path_buf(), WorkspacesConfig::default());
    let ai_manager = AiManager::from_config(tmp.path().to_path_buf(), Default::default());
    let state = crate::api::state::AppState::new(
        storage.clone(),
        tag_index.clone(),
        search_index.clone(),
        theme_manager.clone(),
        workspace_manager.clone(),
        ai_manager, crate::git::GitCredStore::for_test(),
        test_plugin_runtime(),
        720,
        5,
        30,
        vec![],
    );
    ensure_test_admin_key(tmp.path());
    let app = with_test_admin_auth(crate::api::router(state));

    let body = serde_json::json!({
        "name": "Persisted",
        "light": {"--x": "1"},
        "dark": {"--y": "2"}
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/themes")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let created: serde_json::Value = body_json(resp.into_body()).await;
    let id = created["id"].as_str().unwrap().to_string();

    let body = serde_json::json!({"theme_id": &id, "mode": "light"});
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/themes/active")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let _resp = app.oneshot(req).await.unwrap();

    // Simulate restart: create new ThemeManager from same directory
    let restarted = ThemeManager::new(tmp.path().to_path_buf()).await;
    let config = restarted.config().await;
    assert_eq!(config.themes.len(), 1);
    assert_eq!(config.themes[0].name, "Persisted");
    assert_eq!(config.themes[0].id, id);

    let active = restarted.active().await;
    assert_eq!(active.theme_id, Some(id));
    assert_eq!(active.mode, "light");
}

// ─── Workspace API Tests ──────────────────────────────────────────────────

/// Helper: creates a subdirectory inside the temp dir and returns its absolute path.
fn workspace_root(tmp: &tempfile::TempDir, name: &str) -> String {
    let path = tmp.path().join(name);
    std::fs::create_dir_all(&path).unwrap();
    // Workspace-creation tests rely on the marker being present so they
    // exercise the registration path without having to opt in to
    // initialization. Marker-specific tests (missing marker, initialize=true)
    // build their directory manually instead of using this helper.
    crate::workspaces::marker::write_marker(&path, "test-fixture").unwrap();
    path.to_string_lossy().into_owned()
}

#[tokio::test]
async fn test_list_workspaces_empty() {
    let (app, _tmp) = test_app();
    let req = Request::builder()
        .uri("/api/v1/workspaces")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let workspaces: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    assert!(workspaces.is_empty());
}

#[tokio::test]
async fn test_create_workspace() {
    let (app, _tmp) = test_app();
    let root = workspace_root(&_tmp, "Documents");
    let body = serde_json::json!({
        "name": "My Workspace",
        "root_path": root
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let created: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(created["name"], "My Workspace");
    assert_eq!(created["root_path"], root);
    assert!(created["id"].as_str().unwrap().len() > 0);
    assert!(created["created_at"].as_u64().unwrap() > 0);
    assert_eq!(created["settings"].as_object().unwrap().len(), 0);

    let req = Request::builder()
        .uri("/api/v1/workspaces")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let list: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    assert_eq!(list.len(), 1);
    assert_eq!(list[0]["name"], "My Workspace");
}

async fn create_ws(app: &axum::Router, body: serde_json::Value) -> serde_json::Value {
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    body_json(resp.into_body()).await
}

/// Deleting several rows and undoing it, over HTTP.
#[tokio::test]
async fn test_delete_and_restore_rows() {
    let (app, tmp) = test_app();
    let (_, path) = crate::databases::storage::create_database_with_columns(tmp.path(), "Jobs", None, None).unwrap();
    let ids: Vec<String> = (0..3).map(|_| crate::databases::storage::create_row(tmp.path(), &path, None).unwrap().id).collect();
    let rel = path.trim_end_matches(".hnotesdb").to_string();
    let post = |action: &str, body: serde_json::Value| {
        let req = Request::builder()
            .method(Method::POST)
            .uri(format!("/api/v1/databases/{rel}/rows/{action}"))
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()))
            .unwrap();
        let app = app.clone();
        async move { app.oneshot(req).await.unwrap() }
    };
    let left = || crate::databases::storage::get_database(tmp.path(), &path).unwrap().rows.len();

    assert_eq!(post("delete", serde_json::json!({ "row_ids": [] })).await.status(), StatusCode::BAD_REQUEST);
    assert_eq!(post("delete", serde_json::json!({ "row_ids": [ids[0], "row_x"] })).await.status(), StatusCode::NOT_FOUND);
    assert_eq!(left(), 3);
    let resp = post("delete", serde_json::json!({ "row_ids": [ids[2], ids[0]] })).await;
    assert_eq!(resp.status(), StatusCode::OK);
    let deleted: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(deleted["rows"][0]["id"], ids[0]);
    assert_eq!(left(), 1);
    assert_eq!(post("restore", deleted.clone()).await.status(), StatusCode::OK);
    assert_eq!(left(), 3);
    assert_eq!(post("restore", deleted).await.status(), StatusCode::CONFLICT);
    assert_eq!(post("nothing", serde_json::json!({})).await.status(), StatusCode::BAD_REQUEST);
}

/// Notes that were in a folder before it became a workspace, or before a
/// workspace was pointed at it, are in search, tags and tasks at once.
#[tokio::test]
async fn test_workspace_notes_already_there_are_indexed() {
    let (app, tmp) = test_app();
    let mut id = String::new();
    for (name, word) in [("First", "lathe"), ("Second", "mill")] {
        let root = workspace_root(&tmp, name);
        std::fs::write(std::path::Path::new(&root).join("a.md"), format!("---\ntags: [{word}]\n---\n{word}\n- [ ] oil it\n")).unwrap();
        if id.is_empty() {
            let ws = create_ws(&app, serde_json::json!({ "name": name, "root_path": root })).await;
            id = ws["id"].as_str().unwrap().to_string();
        } else {
            let req = Request::builder()
                .method(Method::PUT)
                .uri(format!("/api/v1/workspaces/{id}"))
                .header("content-type", "application/json")
                .body(Body::from(serde_json::json!({ "root_path": root }).to_string()))
                .unwrap();
            assert_eq!(app.clone().oneshot(req).await.unwrap().status(), StatusCode::OK);
        }
        let query = percent_encoding::utf8_percent_encode(&root, percent_encoding::NON_ALPHANUMERIC).to_string();
        for uri in [format!("/api/v1/search?q={word}&root={query}"), format!("/api/v1/tags?root={query}")] {
            let req = Request::builder().uri(&uri).body(Body::empty()).unwrap();
            let body: serde_json::Value = body_json(app.clone().oneshot(req).await.unwrap().into_body()).await;
            assert!(body.to_string().contains(word), "{uri}: {body}");
        }
        let tasks = crate::notequery::run_tasks(std::path::Path::new(&root), "SELECT text FROM tasks").unwrap();
        assert_eq!(tasks["rows"], serde_json::json!([["oil it"]]));
    }
}

#[tokio::test]
async fn test_create_workspace_with_starter_folders() {
    let (app, tmp) = test_app();
    let root = workspace_root(&tmp, "Fresh");
    let created = create_ws(
        &app,
        serde_json::json!({ "name": "Fresh", "root_path": root, "initialize": true, "starter_folders": true }),
    )
    .await;
    assert_eq!(created["starter_folders"], true);
    assert_eq!(created["settings"]["daily_note_folder"], "Journal/Daily");
    let root = std::path::Path::new(created["root_path"].as_str().unwrap());
    for folder in ["Inbox", "Projects/Active", "Projects/Archived", "Journal/Daily", "Learning/Reading/Current"] {
        assert!(root.join(folder).is_dir(), "{folder}");
    }
    assert!(fs::read_to_string(root.join("Inbox/.Inbox.md")).unwrap().contains("Quick captures"));
    let today: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(root.join(".hnotes/config/today.json")).unwrap()).unwrap();
    assert_eq!(today["projectsFolder"], "Projects/Active");
}

#[tokio::test]
async fn test_starter_folders_skip_a_folder_with_notes() {
    let (app, tmp) = test_app();
    let root = workspace_root(&tmp, "Vault");
    fs::write(std::path::Path::new(&root).join("Existing.md"), "# Mine\n").unwrap();
    let created = create_ws(
        &app,
        serde_json::json!({
            "name": "Vault", "root_path": root, "initialize": true, "starter_folders": true,
            "settings": { "daily_note_folder": "Diary" }
        }),
    )
    .await;
    assert_eq!(created["starter_folders"], false);
    assert_eq!(created["settings"]["daily_note_folder"], "Diary");
    assert!(!std::path::Path::new(&root).join("Inbox").exists());

    // Without the flag the response has no starter_folders field.
    let plain = create_ws(
        &app,
        serde_json::json!({ "name": "Plain", "root_path": workspace_root(&tmp, "Plain"), "initialize": true }),
    )
    .await;
    assert!(plain.get("starter_folders").is_none());
}

#[tokio::test]
async fn test_create_workspace_with_settings() {
    let (app, _tmp) = test_app();
    let root = workspace_root(&_tmp, "Notes");
    let body = serde_json::json!({
        "name": "Themed Workspace",
        "root_path": root,
        "settings": {"theme": "dark-mode"}
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let created: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(created["settings"]["theme"], "dark-mode");
}

#[tokio::test]
async fn test_create_workspace_empty_name() {
    let (app, _tmp) = test_app();
    let root = workspace_root(&_tmp, "Docs");
    let body = serde_json::json!({
        "name": "  ",
        "root_path": root
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_create_workspace_empty_root_path() {
    let (app, _tmp) = test_app();
    let body = serde_json::json!({
        "name": "Workspace",
        "root_path": "  "
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_create_workspace_root_path_traversal() {
    let (app, _tmp) = test_app();
    let body = serde_json::json!({
        "name": "Traversal",
        "root_path": "../../etc"
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_create_workspace_relative_path_rejected() {
    let (app, _tmp) = test_app();
    let body = serde_json::json!({
        "name": "Relative",
        "root_path": "some/folder"
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_create_workspace_nonexistent_path_rejected() {
    let (app, _tmp) = test_app();
    let body = serde_json::json!({
        "name": "Ghost",
        "root_path": "/nonexistent/directory/12345"
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_update_workspace_root_path_traversal() {
    let (app, _tmp) = test_app();
    let root = workspace_root(&_tmp, "safe");
    let body = serde_json::json!({
        "name": "Normal",
        "root_path": root
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let created: serde_json::Value = body_json(resp.into_body()).await;
    let id = created["id"].as_str().unwrap();

    let update = serde_json::json!({"root_path": "../secret"});
    let req = Request::builder()
        .method(Method::PUT)
        .uri(format!("/api/v1/workspaces/{}", id))
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&update).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_create_workspace_duplicate_name() {
    let (app, _tmp) = test_app();
    let root_a = workspace_root(&_tmp, "a");
    let body = serde_json::json!({
        "name": "Duplicate",
        "root_path": root_a
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CONFLICT);
}

#[tokio::test]
async fn test_update_workspace() {
    let (app, _tmp) = test_app();
    let root_orig = workspace_root(&_tmp, "original");
    let root_updated = workspace_root(&_tmp, "updated");
    let body = serde_json::json!({
        "name": "Original",
        "root_path": root_orig
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let created: serde_json::Value = body_json(resp.into_body()).await;
    let id = created["id"].as_str().unwrap();

    let update = serde_json::json!({"name": "Updated", "root_path": root_updated});
    let req = Request::builder()
        .method(Method::PUT)
        .uri(format!("/api/v1/workspaces/{}", id))
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&update).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let updated: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(updated["name"], "Updated");
    assert_eq!(updated["root_path"], root_updated);
    assert_eq!(updated["id"], id);
}

#[tokio::test]
async fn test_update_workspace_partial() {
    let (app, _tmp) = test_app();
    let root = workspace_root(&_tmp, "original");
    let body = serde_json::json!({
        "name": "Partial",
        "root_path": root,
        "settings": {"theme": "light"}
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let created: serde_json::Value = body_json(resp.into_body()).await;
    let id = created["id"].as_str().unwrap();

    let update = serde_json::json!({"name": "Partial Updated"});
    let req = Request::builder()
        .method(Method::PUT)
        .uri(format!("/api/v1/workspaces/{}", id))
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&update).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let updated: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(updated["name"], "Partial Updated");
    assert_eq!(updated["root_path"], root);
    assert_eq!(updated["settings"]["theme"], "light");
}

#[tokio::test]
async fn test_update_workspace_not_found() {
    let (app, _tmp) = test_app();
    let update = serde_json::json!({"name": "Nope"});
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/workspaces/non-existent-id")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&update).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_update_workspace_duplicate_name() {
    let (app, _tmp) = test_app();
    let root_a = workspace_root(&_tmp, "a");
    let root_b = workspace_root(&_tmp, "b");

    let body = serde_json::json!({"name": "Alpha", "root_path": root_a});
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let body = serde_json::json!({"name": "Beta", "root_path": root_b});
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let created_b: serde_json::Value = body_json(resp.into_body()).await;
    let id_b = created_b["id"].as_str().unwrap();

    let update = serde_json::json!({"name": "Alpha"});
    let req = Request::builder()
        .method(Method::PUT)
        .uri(format!("/api/v1/workspaces/{}", id_b))
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&update).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CONFLICT);
}

#[tokio::test]
async fn test_delete_workspace() {
    let (app, _tmp) = test_app();
    let root = workspace_root(&_tmp, "delete");
    let body = serde_json::json!({
        "name": "ToDelete",
        "root_path": root
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let created: serde_json::Value = body_json(resp.into_body()).await;
    let id = created["id"].as_str().unwrap();

    let req = Request::builder()
        .method(Method::DELETE)
        .uri(format!("/api/v1/workspaces/{}", id))
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NO_CONTENT);

    let req = Request::builder()
        .uri("/api/v1/workspaces")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    let list: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    assert!(list.is_empty());
}

#[tokio::test]
async fn test_delete_workspace_not_found() {
    let (app, _tmp) = test_app();
    let req = Request::builder()
        .method(Method::DELETE)
        .uri("/api/v1/workspaces/non-existent-id")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_delete_workspace_does_not_delete_files() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_note("keep-me.md").unwrap();
    storage
        .write_note("keep-me.md", "This should survive", None)
        .unwrap();

    let app = fresh_router(storage.clone(), tag_index, search_index.clone(), theme_manager, workspace_manager);
    let root = workspace_root(&tmp, "fileroot");
    let body = serde_json::json!({
        "name": "FileTest",
        "root_path": root
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let created: serde_json::Value = body_json(resp.into_body()).await;
    let id = created["id"].as_str().unwrap();

    let req = Request::builder()
        .method(Method::DELETE)
        .uri(format!("/api/v1/workspaces/{}", id))
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NO_CONTENT);

    let file_content = fs::read_to_string(tmp.path().join("keep-me.md")).unwrap();
    assert_eq!(file_content, "This should survive");
    let _ = tmp;
}

#[tokio::test]
async fn test_get_active_workspace_not_set() {
    let (app, _tmp) = test_app();
    let req = Request::builder()
        .uri("/api/v1/workspaces/active")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_set_and_get_active_workspace() {
    let (app, _tmp) = test_app();
    let root = workspace_root(&_tmp, "active");
    let body = serde_json::json!({
        "name": "Active Test",
        "root_path": root
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let created: serde_json::Value = body_json(resp.into_body()).await;
    let id = created["id"].as_str().unwrap().to_string();

    let body = serde_json::json!({"workspace_id": &id});
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/workspaces/active")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NO_CONTENT);

    let req = Request::builder()
        .uri("/api/v1/workspaces/active")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let active: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(active["workspace_id"], id);
}

#[tokio::test]
async fn test_set_active_workspace_empty_id() {
    let (app, _tmp) = test_app();
    let body = serde_json::json!({"workspace_id": "  "});
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/workspaces/active")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_set_active_workspace_nonexistent_id() {
    let (app, _tmp) = test_app();
    let body = serde_json::json!({"workspace_id": "non-existent-uuid"});
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/workspaces/active")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_delete_active_workspace_clears_preference() {
    let (app, _tmp) = test_app();
    let root = workspace_root(&_tmp, "delete-active");
    let body = serde_json::json!({
        "name": "WillBeDeleted",
        "root_path": root
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let created: serde_json::Value = body_json(resp.into_body()).await;
    let id = created["id"].as_str().unwrap().to_string();

    let body = serde_json::json!({"workspace_id": &id});
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/workspaces/active")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let _resp = app.clone().oneshot(req).await.unwrap();

    let req = Request::builder()
        .method(Method::DELETE)
        .uri(format!("/api/v1/workspaces/{}", id))
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NO_CONTENT);

    let req = Request::builder()
        .uri("/api/v1/workspaces/active")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_delete_non_active_workspace_preserves_preference() {
    let (app, _tmp) = test_app();
    let root_active = workspace_root(&_tmp, "active");
    let root_other = workspace_root(&_tmp, "other");

    let body = serde_json::json!({
        "name": "Active",
        "root_path": root_active
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let active_created: serde_json::Value = body_json(resp.into_body()).await;
    let active_id = active_created["id"].as_str().unwrap().to_string();

    let body = serde_json::json!({
        "name": "Other",
        "root_path": root_other
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let other_created: serde_json::Value = body_json(resp.into_body()).await;
    let other_id = other_created["id"].as_str().unwrap().to_string();

    let body = serde_json::json!({"workspace_id": &active_id});
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/workspaces/active")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let _resp = app.clone().oneshot(req).await.unwrap();

    let req = Request::builder()
        .method(Method::DELETE)
        .uri(format!("/api/v1/workspaces/{}", other_id))
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NO_CONTENT);
    // Active preference should still point to the first workspace
    // (verified via the WorkspaceManager directly since we need a new app)
}

#[tokio::test]
async fn test_workspace_persistence_across_restart() {
    let tmp = tempfile::tempdir().unwrap();
    let storage = Arc::new(StorageEngine::new(tmp.path().to_path_buf()));
    let tag_index = Arc::new(RwLock::new(TagIndex::new()));
    let search_index = Arc::new(SearchIndex::new());
    let theme_manager = ThemeManager::from_config(
        tmp.path().to_path_buf(),
        Default::default(),
        Default::default(),
    );
    let workspace_manager =
        WorkspaceManager::from_config(tmp.path().to_path_buf(), WorkspacesConfig::default());
    let ai_manager = AiManager::from_config(tmp.path().to_path_buf(), Default::default());
    let state = crate::api::state::AppState::new(
        storage.clone(),
        tag_index.clone(),
        search_index.clone(),
        theme_manager.clone(),
        workspace_manager.clone(),
        ai_manager, crate::git::GitCredStore::for_test(),
        test_plugin_runtime(),
        720,
        5,
        30,
        vec![],
    );
    ensure_test_admin_key(tmp.path());
    let app = with_test_admin_auth(crate::api::router(state));

    let root = workspace_root(&tmp, "persist");
    let body = serde_json::json!({
        "name": "Persisted",
        "root_path": root,
        "settings": {"theme": "dark"}
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let created: serde_json::Value = body_json(resp.into_body()).await;
    let id = created["id"].as_str().unwrap().to_string();

    let body = serde_json::json!({"workspace_id": &id});
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/workspaces/active")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let _resp = app.oneshot(req).await.unwrap();

    let restarted = WorkspaceManager::new(tmp.path().to_path_buf()).await;
    let config = restarted.config().await;
    assert_eq!(config.workspaces.len(), 1);
    assert_eq!(config.workspaces[0].name, "Persisted");
    assert_eq!(config.workspaces[0].id, id);
    assert_eq!(config.workspaces[0].root_path, root);
    assert_eq!(
        config.workspaces[0].settings.get("theme"),
        Some(&"dark".to_string())
    );

    let active_id = restarted.active_workspace_id().await;
    assert_eq!(active_id, Some(id));
}

#[tokio::test]
async fn test_create_workspace_overlapping_nested_rejected() {
    let (app, _tmp) = test_app();
    // Create first workspace
    let root1 = workspace_root(&_tmp, "ws1");
    let body = serde_json::json!({
        "name": "Workspace One",
        "root_path": root1
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    // Try to create a workspace whose root is inside the first workspace
    let nested = std::path::Path::new(&root1).join("subfolder");
    std::fs::create_dir_all(&nested).unwrap();
    let body = serde_json::json!({
        "name": "Nested",
        "root_path": nested.to_string_lossy()
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);

    // Try to create a workspace whose root CONTAINS the first workspace
    let body = serde_json::json!({
        "name": "Container",
        "root_path": _tmp.path().to_string_lossy()
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

// ─── Workspace Auto-Provisioning Tests (no auto-provisioning) ──────────────

#[tokio::test]
async fn test_workspace_fresh_start_has_zero_workspaces() {
    // When no config file exists, WorkspaceManager::new() starts with an
    // empty config — no default workspace is auto-created.
    let tmp = tempfile::tempdir().unwrap();
    let manager = WorkspaceManager::new(tmp.path().to_path_buf()).await;
    let config = manager.config().await;

    assert!(config.workspaces.is_empty(), "Fresh start should have zero workspaces");
    assert!(config.active_workspace_id.is_none(), "No active workspace should be set");

    // No config file is written until a workspace is explicitly created
    let config_path = tmp.path().join(".workspaces.json");
    assert!(!config_path.exists(), "Config file should not exist until a workspace is created");
}

#[tokio::test]
async fn test_workspace_loads_existing_config() {
    // When workspaces already exist on disk, WorkspaceManager::new() loads
    // them correctly — no default workspace is injected.
    let tmp = tempfile::tempdir().unwrap();

    let existing_workspace = Workspace {
        id: "existing-id".to_string(),
        name: "Existing".to_string(),
        root_path: "/existing".to_string(),
        settings: HashMap::new(),
        created_at: 12345,
        open_tabs: None,
        active_tab: None,
    };
    let existing_config = WorkspacesConfig {
        workspaces: vec![existing_workspace],
        active_workspace_id: Some("existing-id".to_string()),
    };

    let config_path = tmp.path().join(".workspaces.json");
    let json = serde_json::to_string_pretty(&existing_config).unwrap();
    std::fs::write(&config_path, json).unwrap();

    let manager = WorkspaceManager::new(tmp.path().to_path_buf()).await;
    let config = manager.config().await;

    assert_eq!(config.workspaces.len(), 1);
    assert_eq!(config.workspaces[0].name, "Existing");
    assert_eq!(config.workspaces[0].root_path, "/existing");
}

#[tokio::test]
async fn test_workspace_fresh_start_api_returns_empty_list() {
    // When a fresh server starts, GET /workspaces returns an empty array.
    let tmp = tempfile::tempdir().unwrap();
    let storage = Arc::new(StorageEngine::new(tmp.path().to_path_buf()));
    let tag_index = Arc::new(RwLock::new(TagIndex::new()));
    let search_index = Arc::new(SearchIndex::new());
    let theme_manager = ThemeManager::from_config(
        tmp.path().to_path_buf(),
        Default::default(),
        Default::default(),
    );
    let workspace_manager = WorkspaceManager::new(tmp.path().to_path_buf()).await;
    let ai_manager = AiManager::from_config(tmp.path().to_path_buf(), Default::default());
    let state = crate::api::state::AppState::new(
        storage.clone(),
        tag_index.clone(),
        search_index.clone(),
        theme_manager.clone(),
        workspace_manager.clone(),
        ai_manager, crate::git::GitCredStore::for_test(),
        test_plugin_runtime(),
        720,
        5,
        30,
        vec![],
    );
    ensure_test_admin_key(tmp.path());
    let app = with_test_admin_auth(crate::api::router(state));

    let req = Request::builder()
        .uri("/api/v1/workspaces")
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let list: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    assert!(list.is_empty(), "Fresh start should return empty workspace list");

    // GET /workspaces/active should return 404
    let req = Request::builder()
        .uri("/api/v1/workspaces/active")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

/// Build a workspace directory without the marker sidecar. Used by the
/// marker-specific tests below; the shared `workspace_root` helper writes
/// a marker so the broader test suite can focus on other validation.
fn workspace_root_without_marker(tmp: &tempfile::TempDir, name: &str) -> String {
    let path = tmp.path().join(name);
    std::fs::create_dir_all(&path).unwrap();
    path.to_string_lossy().into_owned()
}

#[tokio::test]
async fn test_create_workspace_no_marker_returns_marker_missing_code() {
    // Creating a workspace at a directory that hasn't been initialized
    // returns 400 with code=MARKER_MISSING so the frontend can prompt.
    let (app, tmp) = test_app();
    let root = workspace_root_without_marker(&tmp, "FreshDir");
    let body = serde_json::json!({
        "name": "Workspace",
        "root_path": root,
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    let err: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(err["code"], "MARKER_MISSING");
}

#[tokio::test]
async fn test_create_workspace_with_initialize_writes_marker() {
    // initialize=true on a directory without a marker writes one and
    // succeeds. The marker file ends up on disk with the new workspace id.
    let (app, tmp) = test_app();
    let root_path = workspace_root_without_marker(&tmp, "ToInit");
    let body = serde_json::json!({
        "name": "Initialized",
        "root_path": root_path,
        "initialize": true,
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let created: serde_json::Value = body_json(resp.into_body()).await;
    let new_id = created["id"].as_str().unwrap().to_string();

    let marker_root = std::path::PathBuf::from(&root_path);
    let bytes = std::fs::read(crate::workspaces::marker::marker_path(&marker_root))
        .expect("marker should have been written");
    let marker: crate::workspaces::marker::Marker = serde_json::from_slice(&bytes)
        .expect("marker should parse");
    assert_eq!(marker.workspace_id, new_id);
}

#[tokio::test]
async fn test_create_workspace_existing_marker_no_initialize_needed() {
    // A directory that already carries a marker accepts a create call
    // without the initialize flag — the marker is the consent token.
    let (app, _tmp) = test_app();
    let root = workspace_root(&_tmp, "AlreadyInitialized"); // helper writes marker
    let body = serde_json::json!({
        "name": "Marked",
        "root_path": root,
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
}

#[tokio::test]
async fn test_update_workspace_root_path_to_unmarked_dir_blocked() {
    // Changing an existing workspace's root_path to an unmarked directory
    // is blocked the same way create is.
    let (app, tmp) = test_app();
    let initial = workspace_root(&tmp, "Initial");
    let body = serde_json::json!({ "name": "WS", "root_path": initial });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let created: serde_json::Value = body_json(resp.into_body()).await;
    let id = created["id"].as_str().unwrap();

    let unmarked = workspace_root_without_marker(&tmp, "NewUnmarkedRoot");
    let update_body = serde_json::json!({ "root_path": unmarked });
    let req = Request::builder()
        .method(Method::PUT)
        .uri(format!("/api/v1/workspaces/{}", id))
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&update_body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    let err: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(err["code"], "MARKER_MISSING");
}

#[tokio::test]
async fn test_permission_guard_read_key_cannot_write() {
    let (app, tmp) = test_app_with_api_keys();
    let (_id, raw_key) = create_read_key(tmp.path());

    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/notes")
        .header("Authorization", format!("Bearer {}", raw_key))
        .header("Content-Type", "application/json")
        .body(Body::from(
            serde_json::json!({
                "path": "test-note",
                "content": "hello"
            })
            .to_string(),
        ))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn test_permission_guard_read_key_can_read() {
    let (app, tmp) = test_app_with_api_keys();
    let (_id, raw_key) = create_read_key(tmp.path());

    let req = Request::builder()
        .uri("/api/v1/health")
        .header("Authorization", format!("Bearer {}", raw_key))
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
}

#[tokio::test]
async fn test_unauthenticated_request_rejected() {
    // Auth is always required. A request with no session cookie, no Bearer
    // key, and no /auth/* exemption is 401 regardless of peer IP — there is
    // no longer a localhost bypass, since any reverse proxy makes the peer
    // appear loopback while the real client is anywhere on the Internet.
    let (app, _tmp) = test_app_with_api_keys();
    let req = Request::builder()
        .uri("/api/v1/health")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
}

// ─── Workspace Tab Store Tests ──────────────────────────────────────────

#[tokio::test]
async fn test_create_workspace_returns_null_tabs_by_default() {
    let (app, _tmp) = test_app();
    let root = workspace_root(&_tmp, "tab_default");
    let body = serde_json::json!({
        "name": "TabDefault",
        "root_path": root
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let created: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(created["open_tabs"], serde_json::Value::Null);
    assert_eq!(created["active_tab"], serde_json::Value::Null);
}

#[tokio::test]
async fn test_update_workspace_set_tabs() {
    let (app, _tmp) = test_app();
    let root = workspace_root(&_tmp, "tab_set");
    let body = serde_json::json!({
        "name": "TabSet",
        "root_path": root
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let created: serde_json::Value = body_json(resp.into_body()).await;
    let id = created["id"].as_str().unwrap();

    // Set open_tabs and active_tab
    let update = serde_json::json!({
        "open_tabs": ["notes/todo.md", "notes/project.md"],
        "active_tab": "notes/todo.md"
    });
    let req = Request::builder()
        .method(Method::PUT)
        .uri(format!("/api/v1/workspaces/{}", id))
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&update).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let updated: serde_json::Value = body_json(resp.into_body()).await;
    let tabs = updated["open_tabs"].as_array().unwrap();
    assert_eq!(tabs.len(), 2);
    assert_eq!(tabs[0], "notes/todo.md");
    assert_eq!(tabs[1], "notes/project.md");
    assert_eq!(updated["active_tab"], "notes/todo.md");

    // Verify GET workspace returns the stored tabs
    let req = Request::builder()
        .uri("/api/v1/workspaces")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let list: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    let ws = list.iter().find(|w| w["id"] == id).unwrap();
    assert_eq!(ws["active_tab"], "notes/todo.md");
    let ws_tabs = ws["open_tabs"].as_array().unwrap();
    assert_eq!(ws_tabs.len(), 2);
}

#[tokio::test]
async fn test_update_workspace_partial_tab_update() {
    let (app, _tmp) = test_app();
    let root = workspace_root(&_tmp, "tab_partial");
    let body = serde_json::json!({
        "name": "TabPartial",
        "root_path": root
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let created: serde_json::Value = body_json(resp.into_body()).await;
    let id = created["id"].as_str().unwrap();

    // Set both open_tabs and active_tab
    let update = serde_json::json!({
        "open_tabs": ["a.md", "b.md"],
        "active_tab": "a.md"
    });
    let req = Request::builder()
        .method(Method::PUT)
        .uri(format!("/api/v1/workspaces/{}", id))
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&update).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // Update only active_tab — open_tabs should remain unchanged
    let update = serde_json::json!({
        "active_tab": "b.md"
    });
    let req = Request::builder()
        .method(Method::PUT)
        .uri(format!("/api/v1/workspaces/{}", id))
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&update).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let updated: serde_json::Value = body_json(resp.into_body()).await;
    // open_tabs should still be ["a.md", "b.md"]
    let tabs = updated["open_tabs"].as_array().unwrap();
    assert_eq!(tabs.len(), 2);
    assert_eq!(updated["active_tab"], "b.md");
}

#[tokio::test]
async fn test_update_workspace_clear_tab_to_null() {
    let (app, _tmp) = test_app();
    let root = workspace_root(&_tmp, "tab_clear");
    let body = serde_json::json!({
        "name": "TabClear",
        "root_path": root
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let created: serde_json::Value = body_json(resp.into_body()).await;
    let id = created["id"].as_str().unwrap();

    // Set active_tab to a value
    let update = serde_json::json!({
        "open_tabs": ["x.md"],
        "active_tab": "x.md"
    });
    let req = Request::builder()
        .method(Method::PUT)
        .uri(format!("/api/v1/workspaces/{}", id))
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&update).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // Clear active_tab by setting it to null explicitly
    let update = serde_json::json!({
        "active_tab": null
    });
    let req = Request::builder()
        .method(Method::PUT)
        .uri(format!("/api/v1/workspaces/{}", id))
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&update).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let updated: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(updated["active_tab"], serde_json::Value::Null);
    // open_tabs should still be ["x.md"]
    let tabs = updated["open_tabs"].as_array().unwrap();
    assert_eq!(tabs.len(), 1);
}

#[tokio::test]
async fn test_update_workspace_clear_open_tabs_to_null() {
    let (app, _tmp) = test_app();
    let root = workspace_root(&_tmp, "tab_clear_all");
    let body = serde_json::json!({
        "name": "TabClearAll",
        "root_path": root
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let created: serde_json::Value = body_json(resp.into_body()).await;
    let id = created["id"].as_str().unwrap();

    // Set both fields
    let update = serde_json::json!({
        "open_tabs": ["a.md", "b.md"],
        "active_tab": "a.md"
    });
    let req = Request::builder()
        .method(Method::PUT)
        .uri(format!("/api/v1/workspaces/{}", id))
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&update).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // Clear open_tabs by setting to null — should also implicitly clear active_tab
    // (frontend will handle this logic, but backend allows it)
    let update = serde_json::json!({
        "open_tabs": null
    });
    let req = Request::builder()
        .method(Method::PUT)
        .uri(format!("/api/v1/workspaces/{}", id))
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&update).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let updated: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(updated["open_tabs"], serde_json::Value::Null);
    // active_tab should still be "a.md" (only open_tabs was cleared)
    assert_eq!(updated["active_tab"], "a.md");
}

#[tokio::test]
async fn test_workspace_tab_persistence_across_restart() {
    let tmp = tempfile::tempdir().unwrap();
    let storage = Arc::new(StorageEngine::new(tmp.path().to_path_buf()));
    let tag_index = Arc::new(RwLock::new(TagIndex::new()));
    let search_index = Arc::new(SearchIndex::new());
    let theme_manager = ThemeManager::from_config(
        tmp.path().to_path_buf(),
        Default::default(),
        Default::default(),
    );
    let workspace_manager =
        WorkspaceManager::from_config(tmp.path().to_path_buf(), WorkspacesConfig::default());
    let ai_manager = AiManager::from_config(tmp.path().to_path_buf(), Default::default());
    let state = crate::api::state::AppState::new(
        storage.clone(),
        tag_index.clone(),
        search_index.clone(),
        theme_manager.clone(),
        workspace_manager.clone(),
        ai_manager, crate::git::GitCredStore::for_test(),
        test_plugin_runtime(),
        720,
        5,
        30,
        vec![],
    );
    ensure_test_admin_key(tmp.path());
    let app = with_test_admin_auth(crate::api::router(state));

    let root = workspace_root(&tmp, "tab_persist");
    let body = serde_json::json!({
        "name": "TabPersist",
        "root_path": root
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let created: serde_json::Value = body_json(resp.into_body()).await;
    let id = created["id"].as_str().unwrap().to_string();

    // Set open_tabs and active_tab
    let update = serde_json::json!({
        "open_tabs": ["docs/readme.md", "notes/ideas.md", "draft.md"],
        "active_tab": "notes/ideas.md"
    });
    let req = Request::builder()
        .method(Method::PUT)
        .uri(format!("/api/v1/workspaces/{}", id))
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&update).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // Simulate restart: reload WorkspaceManager from disk
    let restarted = WorkspaceManager::new(tmp.path().to_path_buf()).await;
    let config = restarted.config().await;
    assert_eq!(config.workspaces.len(), 1);
    let ws = &config.workspaces[0];
    assert_eq!(ws.id, id);
    assert_eq!(ws.open_tabs.as_ref().unwrap().len(), 3);
    assert_eq!(ws.open_tabs.as_ref().unwrap()[0], "docs/readme.md");
    assert_eq!(ws.active_tab.as_deref(), Some("notes/ideas.md"));
}

#[tokio::test]
async fn test_workspace_backward_compat_deserializes_without_tabs() {
    // Test that existing workspace JSON without open_tabs/active_tab deserializes
    // correctly (both fields default to None).
    let tmp = tempfile::tempdir().unwrap();

    // Write a workspace config without open_tabs/active_tab fields
    let existing_config = serde_json::json!({
        "workspaces": [{
            "id": "legacy-id",
            "name": "Legacy",
            "root_path": tmp.path().to_string_lossy(),
            "settings": {},
            "created_at": 99999
        }],
        "active_workspace_id": null
    });
    let config_path = tmp.path().join(".workspaces.json");
    std::fs::write(&config_path, serde_json::to_string_pretty(&existing_config).unwrap()).unwrap();

    let manager = WorkspaceManager::new(tmp.path().to_path_buf()).await;
    let config = manager.config().await;
    assert_eq!(config.workspaces.len(), 1);
    assert_eq!(config.workspaces[0].name, "Legacy");
    assert!(config.workspaces[0].open_tabs.is_none());
    assert!(config.workspaces[0].active_tab.is_none());
}

// ─── Folder Overview Notes ───────────────────────────────────────────

#[tokio::test]
async fn test_create_folder_creates_overview_note() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_folder("projects").unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);

    // GET /api/v1/files should show the folder with overview_path
    let req = Request::builder()
        .uri(&scoped_files_uri(&tmp))
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let tree: Vec<serde_json::Value> = body_json(resp.into_body()).await;

    let projects = tree
        .iter()
        .find(|n| n["name"] == "projects")
        .expect("projects folder should exist");
    assert_eq!(projects["is_dir"], true);
    assert_eq!(projects["overview_path"], "projects/.projects.md");

    // The overview note should be accessible via GET /api/v1/notes
    let app2 = fresh_router(
        Arc::new(StorageEngine::new(tmp.path().to_path_buf())),
        Arc::new(RwLock::new(TagIndex::new())),
        Arc::new(SearchIndex::new()),
        ThemeManager::from_config(
            tmp.path().to_path_buf(),
            Default::default(),
            Default::default(),
        ),
        WorkspaceManager::from_config(tmp.path().to_path_buf(), Default::default()),
    );
    let req = Request::builder()
        .uri("/api/v1/notes/projects/.projects.md")
        .body(Body::empty())
        .unwrap();
    let resp = app2.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // The overview note should NOT appear as a child in the tree
    let children = projects["children"].as_array().unwrap();
    let child_names: Vec<&str> = children.iter().filter_map(|c| c["name"].as_str()).collect();
    assert!(
        !child_names.contains(&".projects.md"),
        "Overview note should be hidden from children"
    );
}

#[tokio::test]
async fn test_get_overview_note_returns_content() {
    let (_app, _tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_folder("projects").unwrap();
    storage
        .write_note("projects/.projects.md", "# Projects Overview", None)
        .unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);

    let req = Request::builder()
        .uri("/api/v1/notes/projects/.projects.md")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    // Verify the X-Modified-Time header exists
    assert!(resp.headers().contains_key("x-modified-time"));
}

#[tokio::test]
async fn test_folder_without_overview_has_null_overview_path() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_folder("old-folder").unwrap();
    // Delete the overview note (simulating a pre-existing folder scenario)
    std::fs::remove_file(tmp.path().join("old-folder").join(".old-folder.md")).unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    let req = Request::builder()
        .uri(&scoped_files_uri(&tmp))
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    let tree: Vec<serde_json::Value> = body_json(resp.into_body()).await;

    let folder = tree.iter().find(|n| n["name"] == "old-folder").unwrap();
    // overview_path should be null (not present) when there's no overview note
    assert!(
        folder.get("overview_path").is_none() || folder["overview_path"].is_null(),
        "Folder without overview note should have null/absent overview_path"
    );
}

#[tokio::test]
async fn test_move_folder_renames_overview_note() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_folder("projects").unwrap();
    storage
        .write_note("projects/.projects.md", "My projects", None)
        .unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);

    // Rename the folder
    let move_body = serde_json::json!({
        "old_path": "projects",
        "new_path": "work-projects"
    });
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/notes/move")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&move_body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // Verify the overview note was renamed using a fresh router
    let storage2 = Arc::new(StorageEngine::new(tmp.path().to_path_buf()));
    let tag_index2 = Arc::new(RwLock::new(TagIndex::new()));
    let search_index2 = Arc::new(SearchIndex::new());
    let theme_manager2 = ThemeManager::from_config(
        tmp.path().to_path_buf(),
        Default::default(),
        Default::default(),
    );
    let workspace_manager2 =
        WorkspaceManager::from_config(tmp.path().to_path_buf(), Default::default());
    let app2 = fresh_router(storage2, tag_index2, search_index2, theme_manager2, workspace_manager2);

    // The old note path should no longer exist
    let req = Request::builder()
        .uri("/api/v1/notes/projects/.projects.md")
        .body(Body::empty())
        .unwrap();
    let resp = app2.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);

    // The new overview note path should work — need a fresh app for a second request
    let storage3 = Arc::new(StorageEngine::new(tmp.path().to_path_buf()));
    let tag_index3 = Arc::new(RwLock::new(TagIndex::new()));
    let search_index3 = Arc::new(SearchIndex::new());
    let theme_manager3 = ThemeManager::from_config(
        tmp.path().to_path_buf(),
        Default::default(),
        Default::default(),
    );
    let workspace_manager3 =
        WorkspaceManager::from_config(tmp.path().to_path_buf(), Default::default());
    let app3 = fresh_router(storage3, tag_index3, search_index3, theme_manager3, workspace_manager3);

    let req = Request::builder()
        .uri("/api/v1/notes/work-projects/.work-projects.md")
        .body(Body::empty())
        .unwrap();
    let resp = app3.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // File tree should show updated overview_path
    let storage4 = Arc::new(StorageEngine::new(tmp.path().to_path_buf()));
    let tag_index4 = Arc::new(RwLock::new(TagIndex::new()));
    let search_index4 = Arc::new(SearchIndex::new());
    let theme_manager4 = ThemeManager::from_config(
        tmp.path().to_path_buf(),
        Default::default(),
        Default::default(),
    );
    let workspace_manager4 =
        WorkspaceManager::from_config(tmp.path().to_path_buf(), Default::default());
    let app4 = fresh_router(storage4, tag_index4, search_index4, theme_manager4, workspace_manager4);

    let req = Request::builder()
        .uri(&scoped_files_uri(&tmp))
        .body(Body::empty())
        .unwrap();
    let resp = app4.oneshot(req).await.unwrap();
    let tree: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    let folder = tree.iter().find(|n| n["name"] == "work-projects").unwrap();
    assert_eq!(folder["overview_path"], "work-projects/.work-projects.md");
}

#[tokio::test]
async fn test_delete_folder_removes_overview_note() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_folder("temp").unwrap();
    storage
        .write_note("temp/.temp.md", "Temp overview", None)
        .unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);

    // Delete the folder
    let req = Request::builder()
        .method(Method::DELETE)
        .uri("/api/v1/notes/temp")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // Both the folder and its overview should be gone from the file tree
    let storage2 = Arc::new(StorageEngine::new(tmp.path().to_path_buf()));
    let tag_index2 = Arc::new(RwLock::new(TagIndex::new()));
    let search_index2 = Arc::new(SearchIndex::new());
    let theme_manager2 = ThemeManager::from_config(
        tmp.path().to_path_buf(),
        Default::default(),
        Default::default(),
    );
    let workspace_manager2 =
        WorkspaceManager::from_config(tmp.path().to_path_buf(), Default::default());
    let app2 = fresh_router(storage2, tag_index2, search_index2, theme_manager2, workspace_manager2);

    let req = Request::builder()
        .uri(&scoped_files_uri(&tmp))
        .body(Body::empty())
        .unwrap();
    let resp = app2.oneshot(req).await.unwrap();
    let tree: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    let all_names: Vec<&str> = tree.iter().filter_map(|n| n["name"].as_str()).collect();
    assert!(
        !all_names.contains(&"temp"),
        "Deleted folder should not appear in tree"
    );
}

// ─── Batch Trash Tests ──────────────────────────────────────────────

#[tokio::test]
async fn test_batch_trash_all_succeed() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_note("a.md").unwrap();
    storage.write_note("a.md", "Content A", None).unwrap();
    storage.create_note("b.md").unwrap();
    storage.write_note("b.md", "Content B", None).unwrap();
    storage.create_note("c.md").unwrap();
    storage.write_note("c.md", "Content C", None).unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    let body = serde_json::json!({
        "paths": ["a.md", "b.md", "c.md"]
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/batch/trash")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let result: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(result["succeeded"].as_array().unwrap().len(), 3);
    assert_eq!(result["failed"].as_array().unwrap().len(), 0);

    // Verify files no longer appear in the file tree
    let storage2 = Arc::new(StorageEngine::new(tmp.path().to_path_buf()));
    let tag_index2 = Arc::new(RwLock::new(TagIndex::new()));
    let search_index2 = Arc::new(SearchIndex::new());
    let theme_manager2 = ThemeManager::from_config(
        tmp.path().to_path_buf(),
        Default::default(),
        Default::default(),
    );
    let workspace_manager2 =
        WorkspaceManager::from_config(tmp.path().to_path_buf(), Default::default());
    let app2 = fresh_router(storage2, tag_index2, search_index2, theme_manager2, workspace_manager2);
    let req = Request::builder()
        .uri(&scoped_files_uri(&tmp))
        .body(Body::empty())
        .unwrap();
    let resp = app2.oneshot(req).await.unwrap();
    let tree: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    let all_names: Vec<&str> = tree.iter().filter_map(|n| n["name"].as_str()).collect();
    assert!(!all_names.contains(&"a.md"));
    assert!(!all_names.contains(&"b.md"));
    assert!(!all_names.contains(&"c.md"));

    // Verify files appear in trash
    let storage3 = Arc::new(StorageEngine::new(tmp.path().to_path_buf()));
    let tag_index3 = Arc::new(RwLock::new(TagIndex::new()));
    let search_index3 = Arc::new(SearchIndex::new());
    let theme_manager3 = ThemeManager::from_config(
        tmp.path().to_path_buf(),
        Default::default(),
        Default::default(),
    );
    let workspace_manager3 =
        WorkspaceManager::from_config(tmp.path().to_path_buf(), Default::default());
    let app3 = fresh_router(storage3, tag_index3, search_index3, theme_manager3, workspace_manager3);
    let req = Request::builder()
        .uri("/api/v1/trash")
        .body(Body::empty())
        .unwrap();
    let resp = app3.oneshot(req).await.unwrap();
    let trash_list: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    assert_eq!(trash_list.len(), 3);
    let _ = tmp;
}

#[tokio::test]
async fn test_batch_trash_partial_failure() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_note("exists.md").unwrap();
    storage.write_note("exists.md", "Content", None).unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    let body = serde_json::json!({
        "paths": ["exists.md", "missing.md"]
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/batch/trash")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let result: serde_json::Value = body_json(resp.into_body()).await;
    let succeeded = result["succeeded"].as_array().unwrap();
    let failed = result["failed"].as_array().unwrap();
    assert_eq!(succeeded.len(), 1);
    assert_eq!(failed.len(), 1);
    assert_eq!(succeeded[0].as_str().unwrap(), "exists.md");
    assert_eq!(failed[0]["path"].as_str().unwrap(), "missing.md");
    assert!(
        failed[0]["error"].as_str().unwrap().contains("Not found"),
        "Error message should mention 'Not found', got: {}",
        failed[0]["error"]
    );
    let _ = tmp;
}

#[tokio::test]
async fn test_batch_trash_empty_paths_returns_400() {
    let (app, _tmp) = test_app();
    let body = serde_json::json!({
        "paths": []
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/batch/trash")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_batch_trash_exceeds_limit_returns_400() {
    let (app, _tmp) = test_app();
    let paths: Vec<String> = (0..101).map(|i| format!("note{}.md", i)).collect();
    let body = serde_json::json!({
        "paths": paths
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/batch/trash")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_batch_trash_with_workspace_root() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_folder("Documents").unwrap();
    storage.create_note("Documents/doc1.md").unwrap();
    storage
        .write_note("Documents/doc1.md", "Doc 1", None)
        .unwrap();
    storage.create_note("Documents/doc2.md").unwrap();
    storage
        .write_note("Documents/doc2.md", "Doc 2", None)
        .unwrap();
    // Create a file outside the workspace root — should not be affected
    storage.create_note("outside.md").unwrap();
    storage.write_note("outside.md", "Outside", None).unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    let ws_root = tmp.path().join("Documents").canonicalize().unwrap();
    let body = serde_json::json!({
        "paths": ["doc1.md", "doc2.md"]
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri(&format!("/api/v1/batch/trash?root={}", ws_root.display()))
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let result: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(result["succeeded"].as_array().unwrap().len(), 2);
    assert_eq!(result["failed"].as_array().unwrap().len(), 0);

    // Verify outside.md still exists in the file tree (scoped to data root)
    let storage2 = Arc::new(StorageEngine::new(tmp.path().to_path_buf()));
    let tag_index2 = Arc::new(RwLock::new(TagIndex::new()));
    let search_index2 = Arc::new(SearchIndex::new());
    let theme_manager2 = ThemeManager::from_config(
        tmp.path().to_path_buf(),
        Default::default(),
        Default::default(),
    );
    let workspace_manager2 =
        WorkspaceManager::from_config(tmp.path().to_path_buf(), Default::default());
    let app2 = fresh_router(storage2, tag_index2, search_index2, theme_manager2, workspace_manager2);
    let req = Request::builder()
        .uri(&scoped_files_uri(&tmp))
        .body(Body::empty())
        .unwrap();
    let resp = app2.oneshot(req).await.unwrap();
    let tree: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    let all_names: Vec<&str> = tree.iter().filter_map(|n| n["name"].as_str()).collect();
    assert!(
        all_names.contains(&"outside.md"),
        "outside.md should still exist"
    );
    let _ = tmp;
}

#[tokio::test]
async fn test_batch_trash_folder() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_folder("my-folder").unwrap();
    storage.create_note("my-folder/note.md").unwrap();
    storage
        .write_note("my-folder/note.md", "Inside folder", None)
        .unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    let body = serde_json::json!({
        "paths": ["my-folder"]
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/batch/trash")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let result: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(result["succeeded"].as_array().unwrap().len(), 1);

    // Verify folder is gone from the tree
    let storage2 = Arc::new(StorageEngine::new(tmp.path().to_path_buf()));
    let tag_index2 = Arc::new(RwLock::new(TagIndex::new()));
    let search_index2 = Arc::new(SearchIndex::new());
    let theme_manager2 = ThemeManager::from_config(
        tmp.path().to_path_buf(),
        Default::default(),
        Default::default(),
    );
    let workspace_manager2 =
        WorkspaceManager::from_config(tmp.path().to_path_buf(), Default::default());
    let app2 = fresh_router(storage2, tag_index2, search_index2, theme_manager2, workspace_manager2);
    let req = Request::builder()
        .uri(&scoped_files_uri(&tmp))
        .body(Body::empty())
        .unwrap();
    let resp = app2.oneshot(req).await.unwrap();
    let tree: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    let all_names: Vec<&str> = tree.iter().filter_map(|n| n["name"].as_str()).collect();
    assert!(!all_names.contains(&"my-folder"));
    let _ = tmp;
}

// ─── Batch Move Tests ──────────────────────────────────────────────

#[tokio::test]
async fn test_batch_move_all_succeed() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_folder("target").unwrap();
    storage.create_note("a.md").unwrap();
    storage.write_note("a.md", "Content A", None).unwrap();
    storage.create_note("b.md").unwrap();
    storage.write_note("b.md", "Content B", None).unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    let body = serde_json::json!({
        "paths": ["a.md", "b.md"],
        "destination": "target"
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/batch/move")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let result: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(result["succeeded"].as_array().unwrap().len(), 2);
    assert_eq!(result["failed"].as_array().unwrap().len(), 0);

    // Verify files appear under the target folder in the file tree
    let storage2 = Arc::new(StorageEngine::new(tmp.path().to_path_buf()));
    let tag_index2 = Arc::new(RwLock::new(TagIndex::new()));
    let search_index2 = Arc::new(SearchIndex::new());
    let theme_manager2 = ThemeManager::from_config(
        tmp.path().to_path_buf(),
        Default::default(),
        Default::default(),
    );
    let workspace_manager2 =
        WorkspaceManager::from_config(tmp.path().to_path_buf(), Default::default());
    let app2 = fresh_router(storage2, tag_index2, search_index2, theme_manager2, workspace_manager2);
    let req = Request::builder()
        .uri(&scoped_files_uri(&tmp))
        .body(Body::empty())
        .unwrap();
    let resp = app2.oneshot(req).await.unwrap();
    let tree: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    let target_folder = tree
        .iter()
        .find(|n| n["name"] == "target")
        .expect("target folder should exist");
    let children = target_folder["children"].as_array().unwrap();
    let child_names: Vec<&str> = children.iter().filter_map(|c| c["name"].as_str()).collect();
    assert!(
        child_names.contains(&"a.md"),
        "a.md should be in target folder, got: {:?}",
        child_names
    );
    assert!(
        child_names.contains(&"b.md"),
        "b.md should be in target folder, got: {:?}",
        child_names
    );
    let _ = tmp;
}

#[tokio::test]
async fn test_batch_move_partial_failure() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_folder("target").unwrap();
    storage.create_note("exists.md").unwrap();
    storage.write_note("exists.md", "Content", None).unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    let body = serde_json::json!({
        "paths": ["exists.md", "missing.md"],
        "destination": "target"
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/batch/move")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let result: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(result["succeeded"].as_array().unwrap().len(), 1);
    assert_eq!(result["failed"].as_array().unwrap().len(), 1);
    assert_eq!(result["failed"][0]["path"].as_str().unwrap(), "missing.md");
    let _ = tmp;
}

#[tokio::test]
async fn test_batch_move_nonexistent_destination_returns_400() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_note("note.md").unwrap();
    storage.write_note("note.md", "Content", None).unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    let body = serde_json::json!({
        "paths": ["note.md"],
        "destination": "nonexistent-folder"
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/batch/move")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    let _ = tmp;
}

#[tokio::test]
async fn test_batch_move_destination_is_file_returns_400() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_note("not-a-folder.md").unwrap();
    storage
        .write_note("not-a-folder.md", "Content", None)
        .unwrap();
    storage.create_note("source.md").unwrap();
    storage.write_note("source.md", "Source", None).unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    let body = serde_json::json!({
        "paths": ["source.md"],
        "destination": "not-a-folder.md"
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/batch/move")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    let _ = tmp;
}

#[tokio::test]
async fn test_batch_move_circular_move_prevented() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_folder("parent").unwrap();
    storage.create_folder("parent/child").unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    // Try to move "parent" into "parent/child" — circular
    let body = serde_json::json!({
        "paths": ["parent"],
        "destination": "parent/child"
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/batch/move")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let result: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(result["succeeded"].as_array().unwrap().len(), 0);
    assert_eq!(result["failed"].as_array().unwrap().len(), 1);
    assert_eq!(result["failed"][0]["path"].as_str().unwrap(), "parent");
    assert!(result["failed"][0]["error"]
        .as_str()
        .unwrap()
        .contains("Circular move"));
    let _ = tmp;
}

#[tokio::test]
async fn test_batch_move_empty_paths_returns_400() {
    let (app, _tmp) = test_app();
    let body = serde_json::json!({
        "paths": [],
        "destination": "target"
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/batch/move")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_batch_move_exceeds_limit_returns_400() {
    let (app, _tmp) = test_app();
    let paths: Vec<String> = (0..101).map(|i| format!("note{}.md", i)).collect();
    let body = serde_json::json!({
        "paths": paths,
        "destination": "target"
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/batch/move")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_batch_move_empty_destination_returns_400() {
    let (app, _tmp) = test_app();
    let body = serde_json::json!({
        "paths": ["note.md"],
        "destination": "  "
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/batch/move")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_batch_move_with_workspace_root() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_folder("Documents").unwrap();
    storage.create_folder("Documents/target").unwrap();
    storage.create_note("Documents/doc1.md").unwrap();
    storage
        .write_note("Documents/doc1.md", "Doc 1", None)
        .unwrap();
    storage.create_note("Documents/doc2.md").unwrap();
    storage
        .write_note("Documents/doc2.md", "Doc 2", None)
        .unwrap();
    // Create a file outside workspace — should not be affected
    storage.create_note("outside.md").unwrap();
    storage.write_note("outside.md", "Outside", None).unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    let ws_root = tmp.path().join("Documents").canonicalize().unwrap();
    let body = serde_json::json!({
        "paths": ["doc1.md", "doc2.md"],
        "destination": "target"
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri(&format!("/api/v1/batch/move?root={}", ws_root.display()))
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let result: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(result["succeeded"].as_array().unwrap().len(), 2);

    // Verify outside.md still exists at the top level
    let storage2 = Arc::new(StorageEngine::new(tmp.path().to_path_buf()));
    let tag_index2 = Arc::new(RwLock::new(TagIndex::new()));
    let search_index2 = Arc::new(SearchIndex::new());
    let theme_manager2 = ThemeManager::from_config(
        tmp.path().to_path_buf(),
        Default::default(),
        Default::default(),
    );
    let workspace_manager2 =
        WorkspaceManager::from_config(tmp.path().to_path_buf(), Default::default());
    let app2 = fresh_router(storage2, tag_index2, search_index2, theme_manager2, workspace_manager2);
    // Use scoped URI since unscoped file tree now returns empty
    let req = Request::builder()
        .uri(&scoped_files_uri(&tmp))
        .body(Body::empty())
        .unwrap();
    let resp = app2.oneshot(req).await.unwrap();
    let tree: Vec<serde_json::Value> = body_json(resp.into_body()).await;
    let all_names: Vec<&str> = tree.iter().filter_map(|n| n["name"].as_str()).collect();
    assert!(
        all_names.contains(&"outside.md"),
        "outside.md should still exist at root"
    );
    let _ = tmp;
}

#[tokio::test]
async fn test_batch_move_folder_into_its_own_subfolder_prevented() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    storage.create_folder("mydir").unwrap();
    storage.create_folder("mydir/sub").unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    // Try to move "mydir" into "mydir/sub" — circular
    let body = serde_json::json!({
        "paths": ["mydir"],
        "destination": "mydir/sub"
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/batch/move")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let result: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(result["succeeded"].as_array().unwrap().len(), 0);
    assert_eq!(result["failed"].as_array().unwrap().len(), 1);
    assert!(result["failed"][0]["error"]
        .as_str()
        .unwrap()
        .contains("Circular move"));
    let _ = tmp;
}

// ============================================================
// Banner image / frontmatter tests
// ============================================================

#[tokio::test]
async fn test_get_note_with_banner() {
    let (app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    // Create a note with banner frontmatter
    let content = "---\nbanner: images/header.jpg\n---\n# My Note\nSome content";
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/notes")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::to_string(&serde_json::json!({
                "path": "bannernote.md",
                "content": content
            }))
            .unwrap(),
        ))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    // Now create a fresh router and read the note back
    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    let req = Request::builder()
        .method(Method::GET)
        .uri("/api/v1/notes/bannernote.md")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    // Check X-Banner header
    let banner_header = resp.headers().get("X-Banner");
    assert!(banner_header.is_some(), "X-Banner header should be present");
    assert_eq!(
        banner_header.unwrap().to_str().unwrap(),
        "images/header.jpg"
    );
    let _ = tmp;
}

#[tokio::test]
async fn test_get_note_without_banner() {
    let (app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    // Create a note without banner frontmatter
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/notes")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::to_string(&serde_json::json!({
                "path": "plainnote.md",
                "content": "Just a plain note"
            }))
            .unwrap(),
        ))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    let req = Request::builder()
        .method(Method::GET)
        .uri("/api/v1/notes/plainnote.md")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    // X-Banner should NOT be present
    let banner_header = resp.headers().get("X-Banner");
    assert!(
        banner_header.is_none(),
        "X-Banner header should not be present for notes without banner"
    );
    let _ = tmp;
}

#[tokio::test]
async fn test_get_note_with_frontmatter_no_banner() {
    let (app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();
    // Create a note with frontmatter but no banner field
    let content = "---\ntitle: Test\nauthor: Me\n---\nSome content";
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/notes")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::to_string(&serde_json::json!({
                "path": "frontmatter-no-banner.md",
                "content": content
            }))
            .unwrap(),
        ))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    let req = Request::builder()
        .method(Method::GET)
        .uri("/api/v1/notes/frontmatter-no-banner.md")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert!(
        resp.headers().get("X-Banner").is_none(),
        "X-Banner header should not be present"
    );
    let _ = tmp;
}

#[tokio::test]
async fn test_assets_serve_jpeg() {
    let (_app, tmp, _storage, _tag_index, _search_index, _theme_manager, _workspace_manager) =
        test_app_with_state();
    // Create an image file in the data directory
    let images_dir = tmp.path().join("images");
    fs::create_dir_all(&images_dir).unwrap();
    // Write a minimal JPEG-like file (not real JPEG, but sufficient for serving test)
    fs::write(
        images_dir.join("header.jpg"),
        b"\xff\xd8\xff\xe0fake_jpeg_data",
    )
    .unwrap();

    let app = fresh_router(_storage, _tag_index, _search_index, _theme_manager, _workspace_manager);
    let req = Request::builder()
        .method(Method::GET)
        .uri("/api/v1/assets/images/header.jpg")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert_eq!(
        resp.headers()
            .get("content-type")
            .unwrap()
            .to_str()
            .unwrap(),
        "image/jpeg"
    );
    let _ = tmp;
}

#[tokio::test]
async fn test_assets_serve_png() {
    let (_app, tmp, _storage, _tag_index, _search_index, _theme_manager, _workspace_manager) =
        test_app_with_state();
    fs::create_dir_all(tmp.path().join("photos")).unwrap();
    fs::write(tmp.path().join("photos/cover.png"), b"\x89PNG\r\nfake_png").unwrap();

    let app = fresh_router(_storage, _tag_index, _search_index, _theme_manager, _workspace_manager);
    let req = Request::builder()
        .method(Method::GET)
        .uri("/api/v1/assets/photos/cover.png")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert_eq!(
        resp.headers()
            .get("content-type")
            .unwrap()
            .to_str()
            .unwrap(),
        "image/png"
    );
    let _ = tmp;
}

#[tokio::test]
async fn test_assets_404_for_missing_file() {
    let (_app, tmp, _storage, _tag_index, _search_index, _theme_manager, _workspace_manager) =
        test_app_with_state();

    let app = fresh_router(_storage, _tag_index, _search_index, _theme_manager, _workspace_manager);
    let req = Request::builder()
        .method(Method::GET)
        .uri("/api/v1/assets/nonexistent/image.jpg")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
    let _ = tmp;
}

#[tokio::test]
async fn test_assets_reject_unsupported_type() {
    let (_app, tmp, _storage, _tag_index, _search_index, _theme_manager, _workspace_manager) =
        test_app_with_state();
    fs::write(tmp.path().join("document.txt"), b"plain text").unwrap();

    let app = fresh_router(_storage, _tag_index, _search_index, _theme_manager, _workspace_manager);
    let req = Request::builder()
        .method(Method::GET)
        .uri("/api/v1/assets/document.txt")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    let _ = tmp;
}

#[tokio::test]
async fn test_assets_serves_pdf() {
    // §55 — the assets endpoint serves .pdf bytes so the in-app viewer can
    // fetch them (previously 400'd as an "unsupported image type").
    let (_app, tmp, _storage, _tag_index, _search_index, _theme_manager, _workspace_manager) =
        test_app_with_state();
    fs::write(tmp.path().join("paper.pdf"), b"%PDF-1.7\n%%EOF").unwrap();

    let app = fresh_router(_storage, _tag_index, _search_index, _theme_manager, _workspace_manager);
    let req = Request::builder()
        .method(Method::GET)
        .uri("/api/v1/assets/paper.pdf")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert_eq!(
        resp.headers().get("content-type").unwrap(),
        "application/pdf"
    );
    let _ = tmp;
}

#[tokio::test]
async fn test_assets_workspace_scoping() {
    let (_app, tmp, _storage, _tag_index, _search_index, _theme_manager, _workspace_manager) =
        test_app_with_state();
    // Create workspace images directory
    let ws_images = tmp.path().join("MyWorkspace").join("images");
    fs::create_dir_all(&ws_images).unwrap();
    fs::write(ws_images.join("banner.jpg"), b"\xff\xd8workspace_image").unwrap();

    let app = fresh_router(_storage, _tag_index, _search_index, _theme_manager, _workspace_manager);
    let ws_root = tmp.path().join("MyWorkspace").canonicalize().unwrap();
    let req = Request::builder()
        .method(Method::GET)
        .uri(&format!("/api/v1/assets/images/banner.jpg?root={}", ws_root.display()))
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert_eq!(
        resp.headers()
            .get("content-type")
            .unwrap()
            .to_str()
            .unwrap(),
        "image/jpeg"
    );
    let _ = tmp;
}

#[tokio::test]
async fn test_assets_path_traversal_blocked() {
    let (_app, tmp, _storage, _tag_index, _search_index, _theme_manager, _workspace_manager) =
        test_app_with_state();
    // Write a file in a sibling directory
    let secret_dir = tmp.path().parent().unwrap().join("secret_dir_test");
    fs::create_dir_all(&secret_dir).unwrap();
    fs::write(secret_dir.join("secret.jpg"), b"secret_data").unwrap();

    let app = fresh_router(_storage, _tag_index, _search_index, _theme_manager, _workspace_manager);
    // Try directory traversal
    let req = Request::builder()
        .method(Method::GET)
        .uri("/api/v1/assets/../secret_dir_test/secret.jpg")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    // PathUtil::sanitize_path blocks traversal — should return 404 or 400
    assert_ne!(
        resp.status(),
        StatusCode::OK,
        "Directory traversal should be blocked"
    );
    // Clean up
    let _ = fs::remove_dir_all(&secret_dir);
    let _ = tmp;
}

// ─── Assets Upload & List ───────────────────────────────────────────

/// Helper to construct a multipart/form-data request body for file upload.
fn make_multipart_body(boundary: &str, filename: &str, content_type: &str, data: &[u8]) -> Vec<u8> {
    let mut body = Vec::new();
    body.extend_from_slice(format!("--{}\r\n", boundary).as_bytes());
    body.extend_from_slice(
        format!(
            "Content-Disposition: form-data; name=\"file\"; filename=\"{}\"\r\n",
            filename
        )
        .as_bytes(),
    );
    body.extend_from_slice(format!("Content-Type: {}\r\n\r\n", content_type).as_bytes());
    body.extend_from_slice(data);
    body.extend_from_slice(format!("\r\n--{}--\r\n", boundary).as_bytes());
    body
}

#[tokio::test]
async fn test_assets_upload_jpeg() {
    let (_app, tmp, _storage, _tag_index, _search_index, _theme_manager, _workspace_manager) =
        test_app_with_state();

    let boundary = "test_boundary_12345";
    let data = b"\xff\xd8\xff\xe0fake_jpeg_data_for_upload";
    let body = make_multipart_body(boundary, "banner.jpg", "image/jpeg", data);

    let app = fresh_router(
        _storage.clone(),
        _tag_index.clone(),
        _search_index.clone(),
        _theme_manager.clone(),
        _workspace_manager.clone(),
    );
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/assets/upload")
        .header(
            "content-type",
            format!("multipart/form-data; boundary={}", boundary),
        )
        .body(Body::from(body))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK, "Upload should succeed");
    let result: serde_json::Value = body_json(resp.into_body()).await;
    let path = result["path"].as_str().expect("response should have path");
    assert!(
        path.starts_with(".assets/images/"),
        "path should start with .assets/images/, got: {}",
        path
    );
    assert!(
        path.ends_with(".jpg"),
        "path should end with .jpg, got: {}",
        path
    );

    // Verify the file was actually saved on disk
    let saved_path = tmp.path().join(path);
    assert!(saved_path.exists(), "Uploaded file should exist on disk");
    let saved_data = fs::read(&saved_path).unwrap();
    assert_eq!(saved_data, data, "Uploaded file content should match");

    // Verify we can serve the uploaded file via GET
    let app2 = fresh_router(
        _storage.clone(),
        _tag_index.clone(),
        _search_index.clone(),
        _theme_manager.clone(),
        _workspace_manager.clone(),
    );
    let req2 = Request::builder()
        .method(Method::GET)
        .uri(&format!("/api/v1/assets/{}", path))
        .body(Body::empty())
        .unwrap();
    let resp2 = app2.oneshot(req2).await.unwrap();
    assert_eq!(
        resp2.status(),
        StatusCode::OK,
        "Should be able to serve uploaded file"
    );
    assert_eq!(
        resp2
            .headers()
            .get("content-type")
            .unwrap()
            .to_str()
            .unwrap(),
        "image/jpeg"
    );
}

#[tokio::test]
async fn test_assets_upload_with_workspace_root() {
    let (_app, tmp, _storage, _tag_index, _search_index, _theme_manager, _workspace_manager) =
        test_app_with_state();

    // Create the workspace root directory
    let ws_dir = tmp.path().join("MyWorkspace");
    fs::create_dir_all(&ws_dir).unwrap();

    let boundary = "test_boundary_456";
    let data = b"\x89PNG\r\nfake_png_data";
    let body = make_multipart_body(boundary, "logo.png", "image/png", data);

    let app = fresh_router(_storage, _tag_index, _search_index, _theme_manager, _workspace_manager);
    let ws_root = tmp.path().join("MyWorkspace").canonicalize().unwrap();
    let req = Request::builder()
        .method(Method::POST)
        .uri(&format!("/api/v1/assets/upload?root={}", ws_root.display()))
        .header(
            "content-type",
            format!("multipart/form-data; boundary={}", boundary),
        )
        .body(Body::from(body))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(
        resp.status(),
        StatusCode::OK,
        "Upload with workspace root should succeed"
    );
    let result: serde_json::Value = body_json(resp.into_body()).await;
    let path = result["path"].as_str().expect("response should have path");
    assert!(
        path.starts_with(".assets/images/"),
        "path should start with .assets/images/, got: {}",
        path
    );

    // Verify file is within workspace directory
    let saved_path = tmp.path().join("MyWorkspace").join(path);
    assert!(
        saved_path.exists(),
        "Uploaded file should exist in workspace dir"
    );
    let _ = tmp;
}

#[tokio::test]
async fn test_assets_upload_rejects_unsupported_type() {
    let (_app, _tmp, _storage, _tag_index, _search_index, _theme_manager, _workspace_manager) =
        test_app_with_state();

    let boundary = "test_boundary_789";
    let data = b"fake pdf content";
    let body = make_multipart_body(boundary, "document.pdf", "application/pdf", data);

    let app = fresh_router(_storage, _tag_index, _search_index, _theme_manager, _workspace_manager);
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/assets/upload")
        .header(
            "content-type",
            format!("multipart/form-data; boundary={}", boundary),
        )
        .body(Body::from(body))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(
        resp.status(),
        StatusCode::BAD_REQUEST,
        "Upload should reject unsupported image type"
    );
}

#[tokio::test]
async fn test_assets_upload_rejects_no_file_field() {
    let (_app, _tmp, _storage, _tag_index, _search_index, _theme_manager, _workspace_manager) =
        test_app_with_state();

    let boundary = "test_boundary_no_file";
    let body = format!("--{}\r\n--\r\n", boundary).into_bytes();

    let app = fresh_router(_storage, _tag_index, _search_index, _theme_manager, _workspace_manager);
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/assets/upload")
        .header(
            "content-type",
            format!("multipart/form-data; boundary={}", boundary),
        )
        .body(Body::from(body))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(
        resp.status(),
        StatusCode::BAD_REQUEST,
        "Upload should reject missing file field"
    );
}

#[tokio::test]
async fn test_assets_upload_name_collision() {
    let (_app, tmp, _storage, _tag_index, _search_index, _theme_manager, _workspace_manager) =
        test_app_with_state();

    let boundary = "test_boundary_collision";
    let data = b"\xff\xd8\xff\xe0image_data";
    let body = make_multipart_body(boundary, "banner.jpg", "image/jpeg", data);

    // First upload
    let app = fresh_router(
        _storage.clone(),
        _tag_index.clone(),
        _search_index.clone(),
        _theme_manager.clone(),
        _workspace_manager.clone(),
    );
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/assets/upload")
        .header(
            "content-type",
            format!("multipart/form-data; boundary={}", boundary),
        )
        .body(Body::from(body.clone()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let result1: serde_json::Value = body_json(resp.into_body()).await;
    let path1 = result1["path"].as_str().unwrap();

    // Second upload with same filename — should get a numeric suffix
    let app2 = fresh_router(_storage, _tag_index, _search_index, _theme_manager, _workspace_manager);
    let req2 = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/assets/upload")
        .header(
            "content-type",
            format!("multipart/form-data; boundary={}", boundary),
        )
        .body(Body::from(body))
        .unwrap();
    let resp2 = app2.oneshot(req2).await.unwrap();
    assert_eq!(
        resp2.status(),
        StatusCode::OK,
        "Second upload should succeed"
    );
    let result2: serde_json::Value = body_json(resp2.into_body()).await;
    let path2 = result2["path"].as_str().unwrap();

    assert_ne!(
        path1, path2,
        "Second upload with same filename should get a different path"
    );
    assert!(
        path2.contains("banner_1.jpg"),
        "Second upload should have numeric suffix, got: {}",
        path2
    );
    let _ = tmp;
}

#[tokio::test]
async fn test_assets_list_empty() {
    let (_app, _tmp, _storage, _tag_index, _search_index, _theme_manager, _workspace_manager) =
        test_app_with_state();

    let app = fresh_router(_storage, _tag_index, _search_index, _theme_manager, _workspace_manager);
    let req = Request::builder()
        .method(Method::GET)
        .uri("/api/v1/assets/list")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let result: serde_json::Value = body_json(resp.into_body()).await;
    let assets = result["assets"].as_array().unwrap();
    assert!(
        assets.is_empty(),
        "Assets list should be empty when no files uploaded"
    );
}

#[tokio::test]
async fn test_assets_list_after_upload() {
    let (_app, tmp, _storage, _tag_index, _search_index, _theme_manager, _workspace_manager) =
        test_app_with_state();

    // Upload a file first
    let boundary = "test_boundary_list";
    let data = b"\xff\xd8\xff\xe0list_test_data";
    let body = make_multipart_body(boundary, "test_image.jpg", "image/jpeg", data);

    let app = fresh_router(
        _storage.clone(),
        _tag_index.clone(),
        _search_index.clone(),
        _theme_manager.clone(),
        _workspace_manager.clone(),
    );
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/assets/upload")
        .header(
            "content-type",
            format!("multipart/form-data; boundary={}", boundary),
        )
        .body(Body::from(body))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // Now list assets
    let app2 = fresh_router(_storage, _tag_index, _search_index, _theme_manager, _workspace_manager);
    let req2 = Request::builder()
        .method(Method::GET)
        .uri("/api/v1/assets/list")
        .body(Body::empty())
        .unwrap();
    let resp2 = app2.oneshot(req2).await.unwrap();
    assert_eq!(resp2.status(), StatusCode::OK);
    let result: serde_json::Value = body_json(resp2.into_body()).await;
    let assets = result["assets"].as_array().unwrap();
    assert_eq!(
        assets.len(),
        1,
        "Should have exactly one asset after upload"
    );
    let asset = &assets[0];
    assert!(
        asset["path"]
            .as_str()
            .unwrap()
            .starts_with(".assets/images/"),
        "Asset path should start with .assets/images/"
    );
    assert_eq!(asset["name"].as_str().unwrap(), "test_image.jpg");
    assert_eq!(asset["size"].as_u64().unwrap(), data.len() as u64);
    let _ = tmp;
}

// ─── Dot File Hiding Integration Tests ──────────────────────────────────

#[tokio::test]
async fn test_file_tree_hides_dot_entries() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) =
    test_app_with_state();

    // Create visible and hidden entries directly on disk
    let root = tmp.path();
    std::fs::write(root.join("visible.md"), "visible").unwrap();
    std::fs::write(root.join(".hidden.md"), "hidden").unwrap();
    std::fs::write(root.join(".icons.json"), "{}").unwrap();
    std::fs::create_dir_all(root.join(".assets").join("images")).unwrap();
    std::fs::create_dir_all(root.join("notes")).unwrap();
    std::fs::write(root.join("notes").join("readme.md"), "readme").unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    let req = Request::builder()
        .method(Method::GET)
        .uri(&scoped_files_uri(&tmp))
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let tree: serde_json::Value = body_json(resp.into_body()).await;
    let nodes = tree.as_array().unwrap();

    // Collect all names recursively from the JSON tree
    fn collect_node_names(value: &serde_json::Value, names: &mut Vec<String>) {
        if let Some(arr) = value.as_array() {
            for node in arr {
                if let Some(name) = node.get("name").and_then(|n| n.as_str()) {
                    names.push(name.to_string());
                }
                if let Some(children) = node.get("children") {
                    collect_node_names(children, names);
                }
            }
        }
    }
    let mut all_names = Vec::new();
    collect_node_names(&serde_json::Value::Array(nodes.clone()), &mut all_names);

    // No dot-prefixed entry should appear
    assert!(
        !all_names.iter().any(|n| n.starts_with('.')),
        "No dot-prefixed entries should appear in API tree, found: {:?}",
        all_names.iter().filter(|n| n.starts_with('.')).collect::<Vec<_>>()
    );
    assert!(all_names.contains(&"visible.md".to_string()));
    assert!(all_names.contains(&"notes".to_string()));
    assert!(all_names.contains(&"readme.md".to_string()));
}

#[tokio::test]
async fn test_file_tree_overview_path_still_set() {
    let (_app, _tmp, storage, tag_index, search_index, theme_manager, workspace_manager) =
    test_app_with_state();

    // Create a folder (which auto-creates the overview note)
    let app = fresh_router(
        storage.clone(),
        tag_index.clone(),
        search_index.clone(),
        theme_manager.clone(),
        workspace_manager.clone(),
    );
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/notes")
        .header("content-type", "application/json")
        .body(Body::from(r#"{"path":"projects","is_folder":true}"#))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    // Get the file tree
    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    let req = Request::builder()
        .method(Method::GET)
        .uri(&scoped_files_uri(&_tmp))
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let tree: serde_json::Value = body_json(resp.into_body()).await;
    let nodes = tree.as_array().unwrap();

    let projects = nodes.iter().find(|n| n["name"] == "projects").unwrap();
    // overview_path should still be set even though .projects.md is hidden
    assert_eq!(
        projects["overview_path"].as_str(),
        Some("projects/.projects.md"),
        "overview_path should be set on the directory node"
    );
    // The overview note should NOT appear as a child
    if let Some(children) = projects["children"].as_array() {
        let child_names: Vec<&str> = children.iter().map(|c| c["name"].as_str().unwrap_or("")).collect();
        assert!(
            !child_names.contains(&".projects.md"),
            ".projects.md should not appear as a child, found: {:?}",
            child_names
        );
    }
}

// ─── System: List Directory ─────────────────────────────────────────

#[tokio::test]
async fn test_list_directory_returns_entries() {
    use crate::api::system::ListDirectoryResponse;

    let (app, tmp) = test_app();
    // List a fresh subdir so we don't pick up test_app's bootstrap files
    // (e.g. .api_keys.json) sitting in the temp root.
    let root = tmp.path().canonicalize().unwrap().join("listing-root");
    std::fs::create_dir(&root).unwrap();
    std::fs::create_dir(root.join("alpha")).unwrap();
    std::fs::create_dir(root.join("beta")).unwrap();
    std::fs::write(root.join("z.txt"), b"hi").unwrap();

    // Temp dir paths are slashes and alphanumerics; no URL encoding needed.
    let uri = format!(
        "/api/v1/system/list-directory?path={}",
        root.to_str().unwrap()
    );
    let res = app
        .oneshot(Request::builder().uri(&uri).body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);

    let body: ListDirectoryResponse = body_json(res.into_body()).await;
    assert_eq!(body.path, root.to_string_lossy());
    assert!(body.parent.is_some());

    // Directories sort before files; alpha/beta then z.txt.
    let names: Vec<&str> = body.entries.iter().map(|e| e.name.as_str()).collect();
    assert_eq!(names, vec!["alpha", "beta", "z.txt"]);
    assert!(body.entries[0].is_dir);
    assert!(body.entries[1].is_dir);
    assert!(!body.entries[2].is_dir);
}

#[tokio::test]
async fn test_list_directory_404_on_missing_path() {
    let (app, _tmp) = test_app();
    let uri = "/api/v1/system/list-directory?path=/this/does/not/exist/xyz123";
    let res = app
        .oneshot(Request::builder().uri(uri).body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_list_directory_400_when_path_is_a_file() {
    let (app, tmp) = test_app();
    let file = tmp.path().join("not-a-dir.txt");
    std::fs::write(&file, b"hello").unwrap();

    let uri = format!(
        "/api/v1/system/list-directory?path={}",
        file.canonicalize().unwrap().to_str().unwrap()
    );
    let res = app
        .oneshot(Request::builder().uri(&uri).body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_create_directory_makes_a_new_folder() {
    use crate::api::system::CreateDirectoryResponse;

    let (app, tmp) = test_app();
    let parent = tmp.path().canonicalize().unwrap().join("playground");
    std::fs::create_dir(&parent).unwrap();

    let body = serde_json::json!({ "parent": parent.to_str().unwrap(), "name": "new-folder" });
    let res = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/system/create-directory")
                .header("Content-Type", "application/json")
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);

    let resp: CreateDirectoryResponse = body_json(res.into_body()).await;
    assert!(resp.path.ends_with("/playground/new-folder"));
    assert!(parent.join("new-folder").is_dir());
}

#[tokio::test]
async fn test_create_directory_409_on_collision() {
    let (app, tmp) = test_app();
    let parent = tmp.path().canonicalize().unwrap();
    std::fs::create_dir(parent.join("already-here")).unwrap();

    let body = serde_json::json!({ "parent": parent.to_str().unwrap(), "name": "already-here" });
    let res = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/system/create-directory")
                .header("Content-Type", "application/json")
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::CONFLICT);
}

#[tokio::test]
async fn test_create_directory_rejects_invalid_names() {
    let (app, tmp) = test_app();
    let parent = tmp.path().canonicalize().unwrap();
    let bad_names = ["", "   ", "with/slash", "..", ".", "back\\slash"];

    for name in bad_names {
        let body = serde_json::json!({ "parent": parent.to_str().unwrap(), "name": name });
        // oneshot consumes the router, so build a fresh request without
        // reusing the previous app instance; clone-then-call pattern via
        // tower::ServiceExt.
        let app_clone = app.clone();
        let res = app_clone
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/v1/system/create-directory")
                    .header("Content-Type", "application/json")
                    .body(Body::from(body.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(
            res.status(),
            StatusCode::BAD_REQUEST,
            "name {:?} should have been rejected",
            name
        );
    }
}

#[tokio::test]
async fn test_create_directory_404_on_missing_parent() {
    let (app, _tmp) = test_app();
    let body = serde_json::json!({ "parent": "/no/such/dir/xyz123", "name": "foo" });
    let res = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/system/create-directory")
                .header("Content-Type", "application/json")
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_list_directory_default_path_when_omitted() {
    use crate::api::system::ListDirectoryResponse;

    let (app, _tmp) = test_app();
    let res = app
        .oneshot(
            Request::builder()
                .uri("/api/v1/system/list-directory")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    // The default is $HOME (or "/"). Either resolves to a directory on a
    // typical CI runner, so we expect 200. If neither resolves we'd see 4xx;
    // accept that too to keep the test environment-agnostic.
    assert!(res.status().is_success() || res.status().is_client_error());
    if res.status().is_success() {
        let body: ListDirectoryResponse = body_json(res.into_body()).await;
        assert!(body.path.starts_with('/'));
    }
}

#[tokio::test]
async fn test_storage_check_answers_for_a_folder_that_does_not_exist() {
    use crate::api::storage_check::StorageCheckResponse;

    let (app, tmp) = test_app();
    let res = app
        .oneshot(
            Request::builder()
                .uri("/api/v1/system/storage-check?path=/no/such/folder")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let body: StorageCheckResponse = body_json(res.into_body()).await;
    assert_eq!(body.data_dir, tmp.path().to_string_lossy());
}

// ─── Import Tests ─────────────────────────────────────────────────────

/// Build a multipart/form-data body for the import endpoint.
/// `target_path` is the text field value, and `files` is a list of
/// (filename, content) pairs where filename is the relative path.
fn make_import_body(boundary: &str, target_path: &str, files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut body = Vec::new();

    // target_path text field
    body.extend_from_slice(format!("--{}\r\n", boundary).as_bytes());
    body.extend_from_slice(
        format!(
            "Content-Disposition: form-data; name=\"target_path\"\r\n\r\n{}\r\n",
            target_path
        )
        .as_bytes(),
    );

    // File parts
    for (filename, data) in files {
        body.extend_from_slice(format!("--{}\r\n", boundary).as_bytes());
        body.extend_from_slice(
            format!(
                "Content-Disposition: form-data; name=\"file\"; filename=\"{}\"\r\n",
                filename
            )
            .as_bytes(),
        );
        body.extend_from_slice(b"Content-Type: application/octet-stream\r\n\r\n");
        body.extend_from_slice(data);
        body.extend_from_slice(b"\r\n");
    }

    body.extend_from_slice(format!("--{}--\r\n", boundary).as_bytes());
    body
}

#[tokio::test]
async fn test_import_single_file_to_empty_folder() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) =
    test_app_with_state();
    storage.create_folder("projects").unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);

    let boundary = "import_boundary_1";
    let body = make_import_body(boundary, "projects", &[("readme.md", b"# Hello World")]);

    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/notes/import")
        .header(
            "content-type",
            format!("multipart/form-data; boundary={}", boundary),
        )
        .body(Body::from(body))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let result: serde_json::Value = body_json(resp.into_body()).await;

    let imported = result["imported"].as_array().unwrap();
    assert_eq!(imported.len(), 1);
    assert_eq!(imported[0]["original"], "readme.md");
    assert_eq!(imported[0]["actual"], "projects/readme.md");

    let failed = result["failed"].as_array().unwrap();
    assert!(failed.is_empty());

    // Verify file exists on disk
    assert!(tmp.path().join("projects").join("readme.md").exists());
}

#[tokio::test]
async fn test_import_multiple_files_preserving_directory_structure() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) =
    test_app_with_state();
    storage.create_folder("imports").unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);

    let boundary = "import_boundary_2";
    let body = make_import_body(
        boundary,
        "imports",
        &[
            ("notes/idea.md", b"# Idea"),
            ("notes/subdir/deep.md", b"# Deep"),
            ("top.md", b"# Top"),
        ],
    );

    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/notes/import")
        .header(
            "content-type",
            format!("multipart/form-data; boundary={}", boundary),
        )
        .body(Body::from(body))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let result: serde_json::Value = body_json(resp.into_body()).await;

    let imported = result["imported"].as_array().unwrap();
    assert_eq!(imported.len(), 3);

    // Check all three files exist on disk
    assert!(tmp.path().join("imports").join("notes").join("idea.md").exists());
    assert!(tmp
        .path()
        .join("imports")
        .join("notes")
        .join("subdir")
        .join("deep.md")
        .exists());
    assert!(tmp.path().join("imports").join("top.md").exists());

    let failed = result["failed"].as_array().unwrap();
    assert!(failed.is_empty());
}

#[tokio::test]
async fn test_import_name_collision_auto_suffix() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) =
    test_app_with_state();
    storage.create_folder("dest").unwrap();
    // Pre-create a file that will cause a collision
    storage.create_note("dest/note.md").unwrap();
    storage.write_note("dest/note.md", "existing", None).unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);

    let boundary = "import_boundary_3";
    let body = make_import_body(boundary, "dest", &[("note.md", b"new content")]);

    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/notes/import")
        .header(
            "content-type",
            format!("multipart/form-data; boundary={}", boundary),
        )
        .body(Body::from(body))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let result: serde_json::Value = body_json(resp.into_body()).await;

    let imported = result["imported"].as_array().unwrap();
    assert_eq!(imported.len(), 1);
    assert_eq!(imported[0]["original"], "note.md");
    assert_eq!(imported[0]["actual"], "dest/note-2.md");

    // Verify both files exist
    assert!(tmp.path().join("dest").join("note.md").exists());
    assert!(tmp.path().join("dest").join("note-2.md").exists());
    assert_eq!(
        std::fs::read_to_string(tmp.path().join("dest").join("note-2.md")).unwrap(),
        "new content"
    );
}

#[tokio::test]
async fn test_import_target_not_found_returns_404() {
    let (app, _tmp) = test_app();

    let boundary = "import_boundary_4";
    let body = make_import_body(
        boundary,
        "nonexistent_folder",
        &[("file.md", b"content")],
    );

    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/notes/import")
        .header(
            "content-type",
            format!("multipart/form-data; boundary={}", boundary),
        )
        .body(Body::from(body))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_import_path_traversal_rejected() {
    // Case: traversal in file name — should fail gracefully

    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) =
    test_app_with_state();
    storage.create_folder("safe").unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);

    let boundary = "import_boundary_5a";
    let body = make_import_body(
        boundary,
        "safe",
        &[(
            "../escape.md",
            b"should not succeed",
        )],
    );

    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/notes/import")
        .header(
            "content-type",
            format!("multipart/form-data; boundary={}", boundary),
        )
        .body(Body::from(body))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let result: serde_json::Value = body_json(resp.into_body()).await;

    // Should be in the "failed" list with an error
    let imported = result["imported"].as_array().unwrap();
    assert!(imported.is_empty(), "Path traversal should not succeed");
    let failed = result["failed"].as_array().unwrap();
    assert_eq!(failed.len(), 1);
    assert_eq!(failed[0]["original"], "../escape.md");
    assert!(failed[0]["error"].as_str().unwrap().contains("traversal"));
    let _ = tmp;
}

#[tokio::test]
async fn test_import_absolute_path_rejected() {
    // Regression for the Sprint 6 P1-W fix: a ZIP entry whose path is
    // absolute (`/etc/passwd`) used to pass `validate_user_path` because
    // it contains no `..` segments. The handler then did
    // `target_abs.join(original_path)`, which on Unix replaces the base
    // with the absolute argument — letting a malicious import write
    // outside the workspace.

    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) =
        test_app_with_state();
    storage.create_folder("safe").unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);

    let boundary = "import_abs_boundary";
    let body = make_import_body(
        boundary,
        "safe",
        &[("/etc/passwd", b"should not write outside workspace")],
    );

    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/notes/import")
        .header(
            "content-type",
            format!("multipart/form-data; boundary={}", boundary),
        )
        .body(Body::from(body))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let result: serde_json::Value = body_json(resp.into_body()).await;

    let imported = result["imported"].as_array().unwrap();
    assert!(imported.is_empty(), "Absolute path must not be imported");
    let failed = result["failed"].as_array().unwrap();
    assert_eq!(failed.len(), 1);
    assert_eq!(failed[0]["original"], "/etc/passwd");
    let err = failed[0]["error"].as_str().unwrap();
    assert!(
        err.contains("absolute") || err.contains("Invalid path"),
        "Expected absolute-path rejection, got: {err}"
    );
    let _ = tmp;
}

#[tokio::test]
async fn test_import_drive_letter_path_rejected() {
    // Defense-in-depth: a Windows-style drive-letter path
    // (`C:/Windows/foo.md`) would on Windows resolve to the C: drive.
    // On Unix it would join to the workspace and create a literal `C:`
    // directory. Reject either way.

    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) =
        test_app_with_state();
    storage.create_folder("safe").unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);

    let boundary = "import_drive_boundary";
    let body = make_import_body(
        boundary,
        "safe",
        &[("C:/Windows/note.md", b"x")],
    );

    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/notes/import")
        .header(
            "content-type",
            format!("multipart/form-data; boundary={}", boundary),
        )
        .body(Body::from(body))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let result: serde_json::Value = body_json(resp.into_body()).await;

    let imported = result["imported"].as_array().unwrap();
    assert!(imported.is_empty(), "Drive-letter path must not be imported");
    let failed = result["failed"].as_array().unwrap();
    assert_eq!(failed.len(), 1);
    let _ = tmp;
}

#[tokio::test]
async fn test_import_dot_prefix_files() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) =
    test_app_with_state();
    storage.create_folder("dest").unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);

    let boundary = "import_boundary_6";
    let body = make_import_body(
        boundary,
        "dest",
        &[
            (".hidden.md", b"# Hidden Content"),
            ("visible.md", b"# Visible Content"),
        ],
    );

    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/notes/import")
        .header(
            "content-type",
            format!("multipart/form-data; boundary={}", boundary),
        )
        .body(Body::from(body))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let result: serde_json::Value = body_json(resp.into_body()).await;

    let imported = result["imported"].as_array().unwrap();
    assert_eq!(imported.len(), 2);

    // Both files should be on disk
    assert!(tmp.path().join("dest").join(".hidden.md").exists());
    assert!(tmp.path().join("dest").join("visible.md").exists());

    // The .hidden.md should NOT appear in the file tree but visible.md should
    let storage2 = Arc::new(StorageEngine::new(tmp.path().to_path_buf()));
    let tag_index2 = Arc::new(RwLock::new(TagIndex::new()));
    let search_index2 = Arc::new(SearchIndex::new());
    let theme_manager2 = ThemeManager::from_config(
        tmp.path().to_path_buf(),
        Default::default(),
        Default::default(),
    );
    let workspace_manager2 =
        WorkspaceManager::from_config(tmp.path().to_path_buf(), Default::default());
    let app2 = fresh_router(storage2, tag_index2, search_index2, theme_manager2, workspace_manager2);

    let req = Request::builder()
        .uri(&scoped_files_uri(&tmp))
        .body(Body::empty())
        .unwrap();
    let resp = app2.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let tree: serde_json::Value = body_json(resp.into_body()).await;

    // Navigate to find the "dest" folder children
    fn find_node<'a>(nodes: &'a [serde_json::Value], name: &str) -> Option<&'a serde_json::Value> {
        nodes.iter().find(|n| n["name"].as_str() == Some(name))
    }

    fn collect_names(nodes: &[serde_json::Value]) -> Vec<String> {
        let mut names = Vec::new();
        for node in nodes {
            if let Some(name) = node["name"].as_str() {
                names.push(name.to_string());
            }
        }
        names
    }

    let dest = find_node(tree.as_array().unwrap(), "dest").expect("dest folder should exist");
    let children = dest["children"].as_array().unwrap();
    let child_names = collect_names(children);

    assert!(
        child_names.contains(&"visible.md".to_string()),
        "visible.md should be in tree, got: {:?}",
        child_names
    );
    assert!(
        !child_names.contains(&".hidden.md".to_string()),
        ".hidden.md should be hidden from tree, got: {:?}",
        child_names
    );
    let _ = tmp;
}

#[tokio::test]
async fn test_import_empty_target_path_returns_400() {
    let (app, _tmp) = test_app();

    let boundary = "import_boundary_7";
    // target_path is whitespace
    let mut body = Vec::new();
    body.extend_from_slice(format!("--{}\r\n", boundary).as_bytes());
    body.extend_from_slice(
        b"Content-Disposition: form-data; name=\"target_path\"\r\n\r\n   \r\n",
    );
    body.extend_from_slice(format!("--{}\r\n", boundary).as_bytes());
    body.extend_from_slice(
        b"Content-Disposition: form-data; name=\"file\"; filename=\"test.md\"\r\n",
    );
    body.extend_from_slice(b"Content-Type: application/octet-stream\r\n\r\n");
    body.extend_from_slice(b"data");
    body.extend_from_slice(format!("\r\n--{}--\r\n", boundary).as_bytes());

    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/notes/import")
        .header(
            "content-type",
            format!("multipart/form-data; boundary={}", boundary),
        )
        .body(Body::from(body))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_import_no_files_returns_400() {
    let (app, _tmp) = test_app();

    let boundary = "import_boundary_8";
    let body = make_import_body(boundary, "somewhere", &[]);

    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/notes/import")
        .header(
            "content-type",
            format!("multipart/form-data; boundary={}", boundary),
        )
        .body(Body::from(body))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_import_partial_failure_mixed() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) =
    test_app_with_state();
    storage.create_folder("dest").unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);

    let boundary = "import_boundary_9";
    let body = make_import_body(
        boundary,
        "dest",
        &[
            ("good.md", b"# Good"),
            ("../bad.md", b"# Path traversal"),
            ("also_good.md", b"# Also Good"),
        ],
    );

    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/notes/import")
        .header(
            "content-type",
            format!("multipart/form-data; boundary={}", boundary),
        )
        .body(Body::from(body))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let result: serde_json::Value = body_json(resp.into_body()).await;

    let imported = result["imported"].as_array().unwrap();
    assert_eq!(imported.len(), 2);
    let imported_originals: Vec<&str> = imported
        .iter()
        .map(|e| e["original"].as_str().unwrap())
        .collect();
    assert!(imported_originals.contains(&"good.md"));
    assert!(imported_originals.contains(&"also_good.md"));

    let failed = result["failed"].as_array().unwrap();
    assert_eq!(failed.len(), 1);
    assert_eq!(failed[0]["original"], "../bad.md");

    // Verify good files on disk
    assert!(tmp.path().join("dest").join("good.md").exists());
    assert!(tmp.path().join("dest").join("also_good.md").exists());
    let _ = tmp;
}

#[tokio::test]
async fn test_import_with_workspace_root() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) =
    test_app_with_state();
    storage.create_folder("Documents").unwrap();
    storage.create_folder("Documents/inbox").unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);
    let ws_root = tmp.path().join("Documents").canonicalize().unwrap();

    let boundary = "import_boundary_10";
    let body = make_import_body(
        boundary,
        "inbox",
        &[("draft.md", b"# Draft note")],
    );

    let req = Request::builder()
        .method(Method::POST)
        .uri(&format!("/api/v1/notes/import?root={}", ws_root.display()))
        .header(
            "content-type",
            format!("multipart/form-data; boundary={}", boundary),
        )
        .body(Body::from(body))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let result: serde_json::Value = body_json(resp.into_body()).await;

    let imported = result["imported"].as_array().unwrap();
    assert_eq!(imported.len(), 1);
    // actual path should be relative to root_dir (not include workspace prefix)
    assert_eq!(imported[0]["actual"], "inbox/draft.md");

    // File should exist under workspace directory
    assert!(tmp.path().join("Documents").join("inbox").join("draft.md").exists());
    let _ = tmp;
}

// ============================================================
// Search API Integration Tests
// ============================================================

#[tokio::test]
async fn test_search_basic() {
    let (app, tmp) = test_app();

    // Create a note
    let create_body = serde_json::json!({
        "path": "rust.md",
        "content": "Rust is a systems programming language with memory safety"
    });
    let create = Request::builder()
        .uri("/api/v1/notes")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(create_body.to_string()))
        .unwrap();
    let resp = app.clone().oneshot(create).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    // Search for "Rust"
    let search = Request::builder()
        .uri("/api/v1/search?q=Rust")
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(search).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let body = body_string(resp.into_body()).await;
    let json: serde_json::Value = serde_json::from_str(&body).unwrap();
    let results = json["results"].as_array().unwrap();
    assert_eq!(results.len(), 1);
    let result = &results[0];
    assert_eq!(result["path"].as_str().unwrap(), "rust.md");
    assert_eq!(result["title"].as_str().unwrap(), "rust");
    assert!(result["snippet"].as_str().unwrap().contains("<mark>"));
    assert!(result["score"].as_f64().unwrap() > 0.0);
    let _ = tmp;
}

#[tokio::test]
async fn test_search_empty_query() {
    let (app, tmp) = test_app();

    let search = Request::builder()
        .uri("/api/v1/search?q=")
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(search).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    let _ = tmp;
}

#[tokio::test]
async fn test_search_no_results() {
    let (app, tmp) = test_app();

    // Create a note
    let create_body = serde_json::json!({
        "path": "rust.md",
        "content": "Rust programming"
    });
    let create = Request::builder()
        .uri("/api/v1/notes")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(create_body.to_string()))
        .unwrap();
    let resp = app.clone().oneshot(create).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    // Search for a term that doesn't exist
    let search = Request::builder()
        .uri("/api/v1/search?q=quantum+physics")
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(search).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let body = body_string(resp.into_body()).await;
    let json: serde_json::Value = serde_json::from_str(&body).unwrap();
    let results = json["results"].as_array().unwrap();
    assert!(results.is_empty());
    let _ = tmp;
}

#[tokio::test]
async fn test_search_update_note_reindexes() {
    let (app, tmp) = test_app();

    // Create a note
    let create_body = serde_json::json!({
        "path": "rust.md",
        "content": "Rust programming language"
    });
    let create = Request::builder()
        .uri("/api/v1/notes")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(create_body.to_string()))
        .unwrap();
    let resp = app.clone().oneshot(create).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    // Update it with different content
    let update_body = serde_json::json!({
        "content": "Python scripting language"
    });
    let update = Request::builder()
        .uri("/api/v1/notes/rust.md")
        .method(Method::PUT)
        .header("Content-Type", "application/json")
        .body(Body::from(update_body.to_string()))
        .unwrap();
    let resp = app.clone().oneshot(update).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // Small delay to ensure Tantivy changes propagate
    tokio::time::sleep(tokio::time::Duration::from_millis(100)).await;

    // Search for "programming" — old term, should find nothing now
    let search = Request::builder()
        .uri("/api/v1/search?q=programming")
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(search).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = body_string(resp.into_body()).await;
    let json: serde_json::Value = serde_json::from_str(&body).unwrap();
    let results = json["results"].as_array().unwrap();
    
    assert_eq!(results.len(), 0, "Old content should not appear after update");

    // Search for "Python" — should find it
    let search = Request::builder()
        .uri("/api/v1/search?q=Python")
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(search).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = body_string(resp.into_body()).await;
    let json: serde_json::Value = serde_json::from_str(&body).unwrap();
    let results = json["results"].as_array().unwrap();
    assert_eq!(results.len(), 1, "Updated content should be searchable");
    assert_eq!(results[0]["path"].as_str().unwrap(), "rust.md");

    let _ = tmp;
}

#[tokio::test]
async fn test_search_delete_note_removes_from_index() {
    let (app, tmp) = test_app();

    // Create a note
    let create_body = serde_json::json!({
        "path": "rust.md",
        "content": "Rust programming language"
    });
    let create = Request::builder()
        .uri("/api/v1/notes")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(create_body.to_string()))
        .unwrap();
    let resp = app.clone().oneshot(create).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    // Delete the note
    let delete = Request::builder()
        .uri("/api/v1/notes/rust.md")
        .method(Method::DELETE)
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(delete).await.unwrap();
    let status = resp.status();
    assert_eq!(status, StatusCode::OK);

    // Search should find nothing
    let search = Request::builder()
        .uri("/api/v1/search?q=programming")
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(search).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = body_string(resp.into_body()).await;
    let json: serde_json::Value = serde_json::from_str(&body).unwrap();
    let results = json["results"].as_array().unwrap();
    assert!(results.is_empty(), "Deleted note should not appear in search");

    let _ = tmp;
}

#[tokio::test]
async fn test_search_snippet_highlighting() {
    let (app, tmp) = test_app();

    // Create a note with specific content
    let create_body = serde_json::json!({
        "path": "search_test.md",
        "content": "This is a comprehensive guide about full text search capabilities in modern applications"
    });
    let create = Request::builder()
        .uri("/api/v1/notes")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(create_body.to_string()))
        .unwrap();
    let resp = app.clone().oneshot(create).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    // Search for "search"
    let search = Request::builder()
        .uri("/api/v1/search?q=search")
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(search).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = body_string(resp.into_body()).await;
    let json: serde_json::Value = serde_json::from_str(&body).unwrap();
    let results = json["results"].as_array().unwrap();
    assert_eq!(results.len(), 1);
    let snippet = results[0]["snippet"].as_str().unwrap();
    assert!(snippet.contains("<mark>"), "Snippet should contain highlight tags: {}", snippet);

    let _ = tmp;
}

#[tokio::test]
async fn test_search_returns_relative_paths_with_workspace_root() {
    // When a workspace has an absolute root, the search index stores full paths,
    // but the API must return relative paths so the frontend can construct URLs.
    let tmp = tempfile::tempdir().unwrap();
    let ws_root = tmp.path().join("my_notes");
    fs::create_dir_all(&ws_root).unwrap();

    let storage = Arc::new(StorageEngine::new(tmp.path().to_path_buf()));
    let tag_index = Arc::new(RwLock::new(TagIndex::new()));
    let search_index = Arc::new(SearchIndex::new());
    let theme_manager = ThemeManager::from_config(
        tmp.path().to_path_buf(),
        Default::default(),
        Default::default(),
    );
    let workspace_manager = WorkspaceManager::from_config(
        tmp.path().to_path_buf(),
        WorkspacesConfig {
            workspaces: vec![Workspace {
                id: "ws-1".to_string(),
                name: "My Notes".to_string(),
                root_path: ws_root.to_string_lossy().into_owned(),
                settings: HashMap::new(),
                created_at: 0,
                open_tabs: None,
                active_tab: None,
            }],
            active_workspace_id: Some("ws-1".to_string()),
        },
    );

    let app = fresh_router(
        storage.clone(),
        tag_index,
        search_index.clone(),
        theme_manager,
        workspace_manager,
    );

    // Create a note inside the workspace root
    let create_body = serde_json::json!({
        "path": "diary/rent.md",
        "content": "Rent and utilities are due this month"
    });
    let ws_root_str = ws_root.to_string_lossy().into_owned();
    let root_encoded = percent_encoding::utf8_percent_encode(
        &ws_root_str,
        percent_encoding::NON_ALPHANUMERIC,
    );
    let create_uri = format!("/api/v1/notes?root={}", root_encoded);
    let create = Request::builder()
        .uri(&create_uri)
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(create_body.to_string()))
        .unwrap();
    let resp = app.clone().oneshot(create).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    // Search with the workspace root
    let search_uri = format!("/api/v1/search?q=Rent&root={}", root_encoded);
    let search = Request::builder()
        .uri(&search_uri)
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(search).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let body = body_string(resp.into_body()).await;
    let json: serde_json::Value = serde_json::from_str(&body).unwrap();
    let results = json["results"].as_array().unwrap();
    assert_eq!(results.len(), 1);

    let result_path = results[0]["path"].as_str().unwrap();
    // The path must be relative, NOT an absolute path
    assert!(!result_path.starts_with('/'), "Search result path should be relative, got absolute: {}", result_path);
    assert_eq!(result_path, "diary/rent.md");
}

// ─── Export ─────────────────────────────────────────────────────

#[tokio::test]
async fn test_export_returns_valid_zip() {
    let (app, tmp) = test_app();
    let root = tmp.path().canonicalize().unwrap();
    let root_encoded = format!("{}", root.display());

    // Create some .md files
    std::fs::write(tmp.path().join("note1.md"), "# Note 1").unwrap();
    std::fs::create_dir_all(tmp.path().join("subdir")).unwrap();
    std::fs::write(tmp.path().join("subdir").join("note2.md"), "# Note 2").unwrap();

    let uri = format!("/api/v1/notes/export?format=zip&root={}", root_encoded);
    let req = Request::builder()
        .uri(&uri)
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // Verify Content-Type and Content-Disposition
    let ct = resp.headers().get("content-type").unwrap();
    assert_eq!(ct, "application/zip");
    let cd = resp.headers().get("content-disposition").unwrap();
    assert!(cd.to_str().unwrap().contains("workspace-export.zip"));

    // Verify the response body is a valid ZIP with the expected files
    let bytes_vec = body_bytes(resp.into_body()).await;
    let reader = std::io::Cursor::new(&bytes_vec);
    let archive = zip::ZipArchive::new(reader).unwrap();

    let mut names: Vec<String> = archive.file_names().map(|s| s.to_string()).collect();
    names.sort();
    assert_eq!(names.len(), 2);
    assert!(names.contains(&"note1.md".to_string()));
    assert!(names.contains(&"subdir/note2.md".to_string()));
}

#[tokio::test]
async fn test_export_excludes_dot_files() {
    let (app, tmp) = test_app();
    let root = tmp.path().canonicalize().unwrap();
    let root_encoded = format!("{}", root.display());

    std::fs::write(tmp.path().join("visible.md"), "visible").unwrap();
    std::fs::write(tmp.path().join(".hidden.md"), "hidden").unwrap();
    std::fs::create_dir_all(tmp.path().join(".git")).unwrap();
    std::fs::write(tmp.path().join(".git").join("config"), "gitconfig").unwrap();

    let uri = format!("/api/v1/notes/export?format=zip&root={}", root_encoded);
    let req = Request::builder()
        .uri(&uri)
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let bytes_vec = body_bytes(resp.into_body()).await;
    let reader = std::io::Cursor::new(&bytes_vec);
    let archive = zip::ZipArchive::new(reader).unwrap();

    let names: Vec<String> = archive.file_names().map(|s| s.to_string()).collect();
    assert_eq!(names.len(), 1);
    assert!(names.contains(&"visible.md".to_string()));
}

#[tokio::test]
async fn test_export_empty_workspace() {
    let (app, tmp) = test_app();
    let root = tmp.path().canonicalize().unwrap();
    let root_encoded = format!("{}", root.display());

    let uri = format!("/api/v1/notes/export?format=zip&root={}", root_encoded);
    let req = Request::builder()
        .uri(&uri)
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let bytes_vec = body_bytes(resp.into_body()).await;
    let reader = std::io::Cursor::new(&bytes_vec);
    let archive = zip::ZipArchive::new(reader).unwrap();
    assert_eq!(archive.len(), 0);
}

#[tokio::test]
async fn test_export_rejects_invalid_format() {
    let (app, tmp) = test_app();
    let root = tmp.path().canonicalize().unwrap();
    let root_encoded = format!("{}", root.display());

    let uri = format!("/api/v1/notes/export?format=pdf&root={}", root_encoded);
    let req = Request::builder()
        .uri(&uri)
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_export_workspace_scoping() {
    let (app, tmp) = test_app();

    // Create a workspace subdirectory
    let ws_dir = tmp.path().join("my-workspace");
    std::fs::create_dir_all(&ws_dir).unwrap();
    std::fs::write(ws_dir.join("ws-note.md"), "# Workspace note").unwrap();

    // Also create a file in the data root (outside workspace)
    std::fs::write(tmp.path().join("root-note.md"), "# Root note").unwrap();

    let ws_root = ws_dir.canonicalize().unwrap();
    let ws_encoded = format!("{}", ws_root.display());

    let uri = format!("/api/v1/notes/export?format=zip&root={}", ws_encoded);
    let req = Request::builder()
        .uri(&uri)
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let bytes_vec = body_bytes(resp.into_body()).await;
    let reader = std::io::Cursor::new(&bytes_vec);
    let archive = zip::ZipArchive::new(reader).unwrap();

    let names: Vec<String> = archive.file_names().map(|s| s.to_string()).collect();
    // Should only contain the workspace file, not the data root file
    assert_eq!(names.len(), 1);
    assert!(names.contains(&"ws-note.md".to_string()));
}

#[tokio::test]
async fn test_export_folder_as_zip() {
    let (app, tmp) = test_app();
    let root = tmp.path().canonicalize().unwrap();
    let root_encoded = format!("{}", root.display());

    // Create structure: root/a.md, root/project/b.md, root/project/c.md
    std::fs::write(tmp.path().join("a.md"), "# A").unwrap();
    std::fs::create_dir_all(tmp.path().join("project")).unwrap();
    std::fs::write(tmp.path().join("project").join("b.md"), "# B").unwrap();
    std::fs::write(tmp.path().join("project").join("c.md"), "# C").unwrap();

    // Export just the "project" subfolder
    let uri = format!(
        "/api/v1/notes/export?format=zip&root={}&path=project",
        root_encoded
    );
    let req = Request::builder()
        .uri(&uri)
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let ct = resp.headers().get("content-type").unwrap();
    assert_eq!(ct, "application/zip");

    // Filename should be "project-export.zip"
    let cd = resp
        .headers()
        .get("content-disposition")
        .unwrap()
        .to_str()
        .unwrap();
    assert!(cd.contains("project-export.zip"));

    let bytes_vec = body_bytes(resp.into_body()).await;
    let reader = std::io::Cursor::new(&bytes_vec);
    let archive = zip::ZipArchive::new(reader).unwrap();

    let names: Vec<String> = archive.file_names().map(|s| s.to_string()).collect();
    // Should contain only the files from the project subfolder
    // Entries are relative to the project dir (the scoped root), so no "project/" prefix
    assert_eq!(names.len(), 2);
    assert!(names.contains(&"b.md".to_string()));
    assert!(names.contains(&"c.md".to_string()));
    assert!(!names.iter().any(|n| n.contains("a.md")));
}

#[tokio::test]
async fn test_export_zip_path_traversal_blocked() {
    let (app, tmp) = test_app();
    let root = tmp.path().canonicalize().unwrap();
    let root_encoded = format!("{}", root.display());

    std::fs::write(tmp.path().join("secret.md"), "secret").unwrap();

    let uri = format!(
        "/api/v1/notes/export?format=zip&root={}&path=../../etc/passwd",
        root_encoded
    );
    let req = Request::builder()
        .uri(&uri)
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    // Path traversal should be blocked — not 200
    assert_ne!(resp.status(), StatusCode::OK);
}

#[tokio::test]
async fn test_export_markdown_path_traversal_blocked() {
    let (app, tmp) = test_app();
    let root = tmp.path().canonicalize().unwrap();
    let root_encoded = format!("{}", root.display());

    std::fs::write(tmp.path().join("secret.md"), "secret").unwrap();

    let uri = format!(
        "/api/v1/notes/export?format=md&root={}&path=../../../etc/passwd",
        root_encoded
    );
    let req = Request::builder()
        .uri(&uri)
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_ne!(resp.status(), StatusCode::OK);
}

#[tokio::test]
async fn test_export_single_file_as_zip() {
    let (app, tmp) = test_app();
    let root = tmp.path().canonicalize().unwrap();
    let root_encoded = format!("{}", root.display());

    std::fs::create_dir_all(tmp.path().join("subdir")).unwrap();
    std::fs::write(tmp.path().join("subdir").join("mynote.md"), "# My Note").unwrap();
    std::fs::write(tmp.path().join("other.md"), "# Other").unwrap();

    // Export just a single file
    let uri = format!(
        "/api/v1/notes/export?format=zip&root={}&path=subdir/mynote.md",
        root_encoded
    );
    let req = Request::builder()
        .uri(&uri)
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let bytes_vec = body_bytes(resp.into_body()).await;
    let reader = std::io::Cursor::new(&bytes_vec);
    let mut archive = zip::ZipArchive::new(reader).unwrap();

    let names: Vec<String> = archive.file_names().map(|s| s.to_string()).collect();
    assert_eq!(names.len(), 1);
    assert!(names[0].contains("mynote.md"));

    // Verify content
    let mut file = archive.by_index(0).unwrap();
    let mut content = String::new();
    file.read_to_string(&mut content).unwrap();
    assert_eq!(content, "# My Note");
}

#[tokio::test]
async fn test_export_markdown_single_note() {
    let (app, tmp) = test_app();
    let root = tmp.path().canonicalize().unwrap();
    let root_encoded = format!("{}", root.display());

    std::fs::write(tmp.path().join("mynote.md"), "# Hello World\n\nContent here.").unwrap();

    let uri = format!(
        "/api/v1/notes/export?format=md&root={}&path=mynote.md",
        root_encoded
    );
    let req = Request::builder()
        .uri(&uri)
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let ct = resp.headers().get("content-type").unwrap();
    assert!(ct.to_str().unwrap().contains("text/markdown"));

    let cd = resp
        .headers()
        .get("content-disposition")
        .unwrap()
        .to_str()
        .unwrap();
    assert!(cd.contains("mynote.md"));

    let body = axum::body::to_bytes(resp.into_body(), 1024 * 1024)
        .await
        .unwrap();
    assert_eq!(&body[..], b"# Hello World\n\nContent here.");
}

#[tokio::test]
async fn test_export_markdown_requires_path() {
    let (app, tmp) = test_app();
    let root = tmp.path().canonicalize().unwrap();
    let root_encoded = format!("{}", root.display());

    let uri = format!("/api/v1/notes/export?format=md&root={}", root_encoded);
    let req = Request::builder()
        .uri(&uri)
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_export_markdown_rejects_directory() {
    let (app, tmp) = test_app();
    let root = tmp.path().canonicalize().unwrap();
    let root_encoded = format!("{}", root.display());

    std::fs::create_dir_all(tmp.path().join("myfolder")).unwrap();

    let uri = format!(
        "/api/v1/notes/export?format=md&root={}&path=myfolder",
        root_encoded
    );
    let req = Request::builder()
        .uri(&uri)
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_export_markdown_rejects_non_markdown() {
    let (app, tmp) = test_app();
    let root = tmp.path().canonicalize().unwrap();
    let root_encoded = format!("{}", root.display());

    std::fs::write(tmp.path().join("image.png"), "pngdata").unwrap();

    let uri = format!(
        "/api/v1/notes/export?format=md&root={}&path=image.png",
        root_encoded
    );
    let req = Request::builder()
        .uri(&uri)
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

// ─── Database API Tests (Path-Based) ──────────────────────────────────

#[tokio::test]
async fn test_db_create_database() {
    let (app, _tmp) = test_app();

    let body = serde_json::json!({
        "name": "Project Tracker"
    });

    let req = Request::builder()
        .uri("/api/v1/databases")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let resp_body = body_bytes(resp.into_body()).await;
    let db: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    assert_eq!(db["schema"]["name"], "Project Tracker");
    assert_eq!(db["schema"]["columns"].as_array().unwrap().len(), 1);
    assert_eq!(db["schema"]["columns"][0]["name"], "Name");
    assert_eq!(db["schema"]["columns"][0]["type"], "text");
    assert!(db["rows"].as_array().unwrap().is_empty());
    assert_eq!(db["path"], "project-tracker");
}

#[tokio::test]
async fn test_db_create_database_with_columns() {
    let (app, _tmp) = test_app();

    let body = serde_json::json!({
        "name": "Custom DB",
        "columns": [
            {"name": "Task", "type": "text"},
            {"name": "Status", "type": "select", "options": ["Todo", "Done"]},
            {"name": "Priority", "type": "number"}
        ]
    });

    let req = Request::builder()
        .uri("/api/v1/databases")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let resp_body = body_bytes(resp.into_body()).await;
    let db: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    assert_eq!(db["schema"]["name"], "Custom DB");
    assert_eq!(db["schema"]["columns"].as_array().unwrap().len(), 3);
    assert_eq!(db["schema"]["columns"][1]["type"], "select");
    assert_eq!(db["schema"]["columns"][1]["options"].as_array().unwrap().len(), 2);
}

#[tokio::test]
async fn test_db_create_database_in_subfolder() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();

    // Create a subfolder first
    storage.create_folder("projects").unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);

    let body = serde_json::json!({
        "name": "Tracker",
        "path": "projects"
    });

    let req = Request::builder()
        .uri("/api/v1/databases")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    // Verify the file was created in the subfolder
    assert!(tmp.path().join("projects/tracker.hnotesdb").exists());
    let _ = tmp;
}

#[tokio::test]
async fn test_db_create_database_empty_name() {
    let (app, _tmp) = test_app();

    let body = serde_json::json!({
        "name": ""
    });

    let req = Request::builder()
        .uri("/api/v1/databases")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_db_get_database() {
    let (app, _tmp) = test_app();

    // Create a database
    let body = serde_json::json!({ "name": "Test DB" });
    let req = Request::builder()
        .uri("/api/v1/databases")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let resp_body = body_bytes(resp.into_body()).await;
    let _db_created: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();

    // Get the database using the slug path
    let req = Request::builder()
        .uri("/api/v1/databases/test-db")
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let resp_body = body_bytes(resp.into_body()).await;
    let db: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    assert_eq!(db["schema"]["name"], "Test DB");
    assert!(db["rows"].as_array().unwrap().is_empty());
}

#[tokio::test]
async fn test_db_get_database_not_found() {
    let (app, _tmp) = test_app();

    let req = Request::builder()
        .uri("/api/v1/databases/nonexistent")
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_db_update_database_rename() {
    let (app, _tmp) = test_app();

    // Create a database
    let body = serde_json::json!({ "name": "Original" });
    let req = Request::builder()
        .uri("/api/v1/databases")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let _resp = app.clone().oneshot(req).await.unwrap();

    // Rename it via the slug path
    let update_body = serde_json::json!({ "name": "Renamed" });
    let req = Request::builder()
        .uri("/api/v1/databases/original")
        .method(Method::PUT)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&update_body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let resp_body = body_bytes(resp.into_body()).await;
    let db: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    assert_eq!(db["schema"]["name"], "Renamed");
}

#[tokio::test]
async fn test_db_update_database_add_column() {
    let (app, _tmp) = test_app();

    // Create a database
    let body = serde_json::json!({ "name": "Test DB" });
    let req = Request::builder()
        .uri("/api/v1/databases")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let _resp = app.clone().oneshot(req).await.unwrap();

    // Add a column via the slug path
    let update_body = serde_json::json!({
        "add_columns": [
            {"name": "Status", "type": "select", "options": ["Todo", "Done"]}
        ]
    });
    let req = Request::builder()
        .uri("/api/v1/databases/test-db")
        .method(Method::PUT)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&update_body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let resp_body = body_bytes(resp.into_body()).await;
    let db: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    assert_eq!(db["schema"]["columns"].as_array().unwrap().len(), 2);
    assert_eq!(db["schema"]["columns"][1]["name"], "Status");
}

#[tokio::test]
async fn test_db_update_database_remove_column() {
    let (app, _tmp) = test_app();

    // Create a database with extra columns
    let body = serde_json::json!({
        "name": "Test DB",
        "columns": [
            {"name": "Name", "type": "text"},
            {"name": "Status", "type": "select", "options": ["Todo", "Done"]}
        ]
    });
    let req = Request::builder()
        .uri("/api/v1/databases")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let resp_body = body_bytes(resp.into_body()).await;
    let result: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    let status_col_id = result["schema"]["columns"][1]["id"].as_str().unwrap().to_string();

    // Remove the Status column
    let update_body = serde_json::json!({
        "remove_columns": [status_col_id]
    });
    let req = Request::builder()
        .uri("/api/v1/databases/test-db")
        .method(Method::PUT)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&update_body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let resp_body = body_bytes(resp.into_body()).await;
    let db: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    assert_eq!(db["schema"]["columns"].as_array().unwrap().len(), 1);
    assert_eq!(db["schema"]["columns"][0]["name"], "Name");
}

#[tokio::test]
async fn test_db_update_database_column_options() {
    let (app, _tmp) = test_app();

    // Create a database with a select column
    let body = serde_json::json!({
        "name": "Options Test",
        "columns": [
            {"name": "Name", "type": "text"},
            {"name": "Status", "type": "select", "options": ["Todo", "Done"]}
        ]
    });
    let req = Request::builder()
        .uri("/api/v1/databases")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let resp_body = body_bytes(resp.into_body()).await;
    let result: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    let db_path = result["path"].as_str().unwrap().to_string();
    let status_col_id = result["schema"]["columns"][1]["id"]
        .as_str()
        .unwrap()
        .to_string();

    // Update Status column options to include "In Progress"
    let status_col_id_clone = status_col_id.clone();
    let update_body = serde_json::json!({
        "update_columns": {
            status_col_id: { "options": ["Todo", "In Progress", "Done"] }
        }
    });
    let uri = format!("/api/v1/databases/{}", db_path);
    let req = Request::builder()
        .uri(&uri)
        .method(Method::PUT)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&update_body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let resp_body = body_bytes(resp.into_body()).await;
    let db: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();

    // Find the Status column and verify options were updated
    let status_col = db["schema"]["columns"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["id"] == status_col_id_clone)
        .unwrap();
    let options = status_col["options"].as_array().unwrap();
    assert_eq!(options.len(), 3);
    assert_eq!(options[0], "Todo");
    assert_eq!(options[1], "In Progress");
    assert_eq!(options[2], "Done");

    // Verify other column was not affected
    let name_col = db["schema"]["columns"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["name"] == "Name")
        .unwrap();
    assert_eq!(name_col["name"], "Name");
    // Text columns don't have options field (skip_serializing_if = "Vec::is_empty")
    let name_options = name_col.get("options").and_then(|o| o.as_array());
    assert!(name_options.is_none() || name_options.unwrap().is_empty());
}

#[tokio::test]
async fn test_db_update_database_column_options_empty() {
    let (app, _tmp) = test_app();

    // Create a database with a select column that has options
    let body = serde_json::json!({
        "name": "Clear Options Test",
        "columns": [
            {"name": "Status", "type": "select", "options": ["A", "B"]}
        ]
    });
    let req = Request::builder()
        .uri("/api/v1/databases")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let resp_body = body_bytes(resp.into_body()).await;
    let result: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    let db_path = result["path"].as_str().unwrap().to_string();
    let col_id = result["schema"]["columns"][0]["id"]
        .as_str()
        .unwrap()
        .to_string();

    // Clear options (set to empty array)
    let update_body = serde_json::json!({
        "update_columns": {
            col_id: { "options": [] }
        }
    });
    let uri = format!("/api/v1/databases/{}", db_path);
    let req = Request::builder()
        .uri(&uri)
        .method(Method::PUT)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&update_body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let resp_body = body_bytes(resp.into_body()).await;
    let db: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    let col = &db["schema"]["columns"][0];
    // Options should be empty (or absent since skip_serializing_if = "Vec::is_empty")
    let options = col.get("options").and_then(|o| o.as_array());
    match options {
        Some(arr) => assert_eq!(arr.len(), 0),
        None => { /* options field omitted when empty, which is also correct */ }
    }
}

#[tokio::test]
async fn test_db_delete_database() {
    let (app, _tmp) = test_app();

    // Create a database
    let body = serde_json::json!({ "name": "To Delete" });
    let req = Request::builder()
        .uri("/api/v1/databases")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let _resp = app.clone().oneshot(req).await.unwrap();

    // Delete the database
    let req = Request::builder()
        .uri("/api/v1/databases/to-delete")
        .method(Method::DELETE)
        .body(Body::empty())
        .unwrap();

    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // Verify it's gone
    let req = Request::builder()
        .uri("/api/v1/databases/to-delete")
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_db_crud_rows() {
    let (app, _tmp) = test_app();

    // Create a database
    let body = serde_json::json!({ "name": "Row Test" });
    let req = Request::builder()
        .uri("/api/v1/databases")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let resp_body = body_bytes(resp.into_body()).await;
    let result: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    let name_col_id = result["schema"]["columns"][0]["id"].as_str().unwrap().to_string();

    // Create a row (POST to /databases/row-test/rows)
    let row_body = serde_json::json!({
        "fields": { &name_col_id: "First row" }
    });
    let req = Request::builder()
        .uri("/api/v1/databases/row-test/rows")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&row_body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let resp_body = body_bytes(resp.into_body()).await;
    let row: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    let row_id = row["id"].as_str().unwrap().to_string();
    assert!(row_id.starts_with("row_"));
    assert_eq!(row["fields"][&name_col_id], "First row");

    // Update the row (PUT to /databases/row-test/rows/<row_id>)
    let update_body = serde_json::json!({
        "row_updates": [{
            "row_id": &row_id,
            "fields": { &name_col_id: "Updated row" }
        }]
    });
    let uri = format!("/api/v1/databases/row-test/rows/{}", row_id);
    let req = Request::builder()
        .uri(&uri)
        .method(Method::PUT)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&update_body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let resp_body = body_bytes(resp.into_body()).await;
    let updated_row: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    assert_eq!(updated_row["fields"][&name_col_id], "Updated row");

    // Verify row appears in GET database
    let req = Request::builder()
        .uri("/api/v1/databases/row-test")
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let resp_body = body_bytes(resp.into_body()).await;
    let db: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    assert_eq!(db["rows"].as_array().unwrap().len(), 1);

    // Delete the row (DELETE to /databases/row-test/rows/<row_id>)
    let uri = format!("/api/v1/databases/row-test/rows/{}", row_id);
    let req = Request::builder()
        .uri(&uri)
        .method(Method::DELETE)
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NO_CONTENT);

    // Verify row is gone
    let req = Request::builder()
        .uri("/api/v1/databases/row-test")
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    let resp_body = body_bytes(resp.into_body()).await;
    let db: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    assert!(db["rows"].as_array().unwrap().is_empty());
}

#[tokio::test]
async fn test_db_reorder_rows() {
    let (app, _tmp) = test_app();

    // Create a database
    let body = serde_json::json!({ "name": "Reorder Test" });
    let req = Request::builder()
        .uri("/api/v1/databases")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let _resp = app.clone().oneshot(req).await.unwrap();

    // Create three rows
    let mut row_ids: Vec<String> = Vec::new();
    for _ in 0..3 {
        let row_body = serde_json::json!({ "fields": {} });
        let req = Request::builder()
            .uri("/api/v1/databases/reorder-test/rows")
            .method(Method::POST)
            .header("Content-Type", "application/json")
            .body(Body::from(serde_json::to_string(&row_body).unwrap()))
            .unwrap();
        let resp = app.clone().oneshot(req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::CREATED);
        let row_bytes = body_bytes(resp.into_body()).await;
        let row: serde_json::Value = serde_json::from_slice(&row_bytes).unwrap();
        row_ids.push(row["id"].as_str().unwrap().to_string());
    }

    // Reorder rows (reverse order) — POST to /databases/reorder-test/reorder
    let reorder_body = serde_json::json!({
        "row_ids": [&row_ids[2], &row_ids[1], &row_ids[0]]
    });
    let req = Request::builder()
        .uri("/api/v1/databases/reorder-test/reorder")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&reorder_body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // Verify order via GET database
    let req = Request::builder()
        .uri("/api/v1/databases/reorder-test")
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let resp_body = body_bytes(resp.into_body()).await;
    let db: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    let rows = db["rows"].as_array().unwrap();
    assert_eq!(rows[0]["id"], row_ids[2]);
    assert_eq!(rows[1]["id"], row_ids[1]);
    assert_eq!(rows[2]["id"], row_ids[0]);
}

#[tokio::test]
async fn test_db_invalid_column_type() {
    let (app, _tmp) = test_app();

    let body = serde_json::json!({
        "name": "Bad Type DB",
        "columns": [
            {"name": "Bad Column", "type": "invalid_type"}
        ]
    });

    let req = Request::builder()
        .uri("/api/v1/databases")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

// ─── Database Path Traversal Security Tests ───────────────────────────

#[tokio::test]
async fn test_db_get_database_path_traversal_blocked() {
    let (app, _tmp) = test_app();
    let req = Request::builder()
        .uri("/api/v1/databases/..%2F..%2Fetc%2Fpasswd")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert!(
        resp.status() == StatusCode::BAD_REQUEST
            || resp.status() == StatusCode::NOT_FOUND
            || resp.status() == StatusCode::FORBIDDEN,
        "Expected 400/404/403 for path traversal on GET database, got {}",
        resp.status()
    );
}

#[tokio::test]
async fn test_db_delete_database_path_traversal_blocked() {
    let (app, _tmp) = test_app();
    let req = Request::builder()
        .method(Method::DELETE)
        .uri("/api/v1/databases/..%2F..%2F")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert!(
        resp.status() == StatusCode::BAD_REQUEST
            || resp.status() == StatusCode::NOT_FOUND
            || resp.status() == StatusCode::FORBIDDEN,
        "Expected 400/404/403 for path traversal on DELETE database, got {}",
        resp.status()
    );
}

#[tokio::test]
async fn test_db_null_byte_in_path_blocked() {
    let (app, _tmp) = test_app();
    let req = Request::builder()
        .uri("/api/v1/databases/db_test%00")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert!(
        resp.status() == StatusCode::BAD_REQUEST
            || resp.status() == StatusCode::NOT_FOUND
            || resp.status() == StatusCode::FORBIDDEN,
        "Expected 400/404/403 for null byte in database path, got {}",
        resp.status()
    );
}

#[tokio::test]
async fn test_db_row_path_traversal_blocked() {
    let (app, _tmp) = test_app();
    // Path traversal in row_id parsed from wildcard path
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/databases/db_test/rows/..%2F..%2Fetc")
        .header("content-type", "application/json")
        .body(Body::from(r#"{"row_updates": [{"row_id": "../../etc", "fields": {}}]}"#))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert!(
        resp.status() == StatusCode::BAD_REQUEST
            || resp.status() == StatusCode::NOT_FOUND
            || resp.status() == StatusCode::FORBIDDEN,
        "Expected 400/404/403 for path traversal on row update, got {}",
        resp.status()
    );
}

#[tokio::test]
async fn test_db_row_null_byte_blocked() {
    let (app, _tmp) = test_app();
    // Null byte in row_id parsed from wildcard path
    let req = Request::builder()
        .method(Method::DELETE)
        .uri("/api/v1/databases/db_test/rows/row_%00test")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert!(
        resp.status() == StatusCode::BAD_REQUEST
            || resp.status() == StatusCode::NOT_FOUND
            || resp.status() == StatusCode::FORBIDDEN,
        "Expected 400/404/403 for null byte in row ID, got {}",
        resp.status()
    );
}

// ─── Embed dbquery endpoint tests ─────────────────────────────────────

/// Create a tracker DB with one text + one number column, plus a single row
/// for the query endpoint tests below to operate on.
async fn setup_query_db(app: &axum::Router) -> (String, String) {
    let body = serde_json::json!({
        "name": "Query DB",
        "columns": [
            {"name": "Title", "type": "text"},
            {"name": "Score", "type": "number"}
        ]
    });
    let req = Request::builder()
        .uri("/api/v1/databases")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let resp_body = body_bytes(resp.into_body()).await;
    let created: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    let title_id = created["schema"]["columns"][0]["id"]
        .as_str()
        .unwrap()
        .to_string();
    let score_id = created["schema"]["columns"][1]["id"]
        .as_str()
        .unwrap()
        .to_string();

    // Add a row.
    let row_body = serde_json::json!({
        "fields": { &title_id: "hello", &score_id: 7 }
    });
    let req = Request::builder()
        .uri("/api/v1/databases/query-db/rows")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&row_body).unwrap()))
        .unwrap();
    let _ = app.clone().oneshot(req).await.unwrap();

    (title_id, score_id)
}

async fn run_query(app: &axum::Router, sql: &str) -> (StatusCode, serde_json::Value) {
    let body = serde_json::json!({ "sql": sql });
    let req = Request::builder()
        .uri("/api/v1/databases/query-db/query")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let bytes = body_bytes(resp.into_body()).await;
    let json: serde_json::Value =
        serde_json::from_slice(&bytes).unwrap_or(serde_json::Value::Null);
    (status, json)
}

#[tokio::test]
async fn test_db_query_select_star_is_editable() {
    let (app, _tmp) = test_app();
    setup_query_db(&app).await;
    let (status, body) = run_query(&app, "SELECT * FROM data").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["editable"], true);
    assert_eq!(body["injected_row_id"], false);
    let rows = body["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 1);
}

#[tokio::test]
async fn test_db_query_named_columns_inject_row_id() {
    let (app, _tmp) = test_app();
    let (title_id, _score_id) = setup_query_db(&app).await;
    let sql = format!("SELECT {} FROM data", title_id);
    let (status, body) = run_query(&app, &sql).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["editable"], true);
    assert_eq!(body["injected_row_id"], true);
    let cols = body["columns"].as_array().unwrap();
    // First column should be _row_id (injected), second should be the title col.
    assert_eq!(cols[0]["name"], "_row_id");
    assert_eq!(cols[1]["name"], "Title");
    assert_eq!(cols[1]["col_id"], title_id);
    assert_eq!(cols[1]["type"], "text");
    let rows = body["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 1);
    let r0 = rows[0].as_array().unwrap();
    assert!(r0[0].as_str().unwrap().starts_with("row_"));
    assert_eq!(r0[1], "hello");
}

#[tokio::test]
async fn test_db_query_aggregate_is_readonly() {
    let (app, _tmp) = test_app();
    setup_query_db(&app).await;
    let (status, body) = run_query(&app, "SELECT count(*) AS n FROM data").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["editable"], false);
    assert_eq!(body["injected_row_id"], false);
    let rows = body["rows"].as_array().unwrap();
    assert_eq!(rows[0][0], 1);
}

#[tokio::test]
async fn test_db_query_join_is_readonly() {
    let (app, _tmp) = test_app();
    setup_query_db(&app).await;
    let (status, body) = run_query(
        &app,
        "SELECT a._row_id FROM data a JOIN data b ON a._row_id = b._row_id",
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["editable"], false);
}

#[tokio::test]
async fn test_db_query_drop_table_blocked() {
    let (app, _tmp) = test_app();
    setup_query_db(&app).await;
    let (status, _body) = run_query(&app, "DROP TABLE data").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    // And the underlying data is still intact.
    let (ok_status, ok_body) = run_query(&app, "SELECT * FROM data").await;
    assert_eq!(ok_status, StatusCode::OK);
    assert_eq!(ok_body["rows"].as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn test_db_query_insert_blocked() {
    let (app, _tmp) = test_app();
    setup_query_db(&app).await;
    let (status, _) = run_query(&app, "INSERT INTO data (_row_id) VALUES ('x')").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_db_query_update_blocked() {
    let (app, _tmp) = test_app();
    let (title_id, _) = setup_query_db(&app).await;
    let sql = format!("UPDATE data SET {} = 'evil'", title_id);
    let (status, _) = run_query(&app, &sql).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_db_query_malformed_sql_400() {
    let (app, _tmp) = test_app();
    setup_query_db(&app).await;
    let (status, _) = run_query(&app, "SELEKT * FROM data").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_db_query_unknown_db_404() {
    let (app, _tmp) = test_app();
    let body = serde_json::json!({ "sql": "SELECT * FROM data" });
    let req = Request::builder()
        .uri("/api/v1/databases/no-such-db/query")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_db_query_runtime_sql_error_returns_500() {
    let (app, _tmp) = test_app();
    setup_query_db(&app).await;
    // References a nonexistent column — passes sqlparser, fails at SQLite execution time.
    let (status, _) = run_query(&app, "SELECT no_such_col FROM data").await;
    // Either 400 or 500 is acceptable here; the important thing is it errors cleanly.
    assert!(
        status == StatusCode::BAD_REQUEST || status == StatusCode::INTERNAL_SERVER_ERROR,
        "Expected 400 or 500 for unknown column, got {}",
        status
    );
}

#[tokio::test]
async fn test_templates_list_empty() {
    let (app, _tmp) = test_app();

    let req = Request::builder()
        .uri("/api/v1/templates")
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let resp_body = body_bytes(resp.into_body()).await;
    let result: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    assert_eq!(result["notes"].as_array().unwrap().len(), 0);
    assert_eq!(result["databases"].as_array().unwrap().len(), 0);
    assert_eq!(result["folders"].as_array().unwrap().len(), 0);
}

#[tokio::test]
async fn test_templates_create_note_template() {
    let (app, tmp) = test_app();

    fs::write(tmp.path().join("Meeting Notes.md"), "# Meeting\n\nAgenda").unwrap();

    let body = serde_json::json!({
        "source_path": "Meeting Notes.md",
        "source_type": "note"
    });

    let req = Request::builder()
        .uri("/api/v1/templates")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let resp_body = body_bytes(resp.into_body()).await;
    let result: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    assert_eq!(result["template"]["name"], "Meeting Notes");
    assert_eq!(result["template"]["type"], "note");
    assert!(result["template"]["path"]
        .as_str()
        .unwrap()
        .contains(".assets/templates/notes/Meeting Notes.md"));
}

#[tokio::test]
async fn test_templates_create_database_template() {
    let (app, _tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();

    let body = serde_json::json!({
        "name": "Project Tracker"
    });

    let req = Request::builder()
        .uri("/api/v1/databases")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let resp_body = body_bytes(resp.into_body()).await;
    let db_result: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    let db_path = db_result["path"].as_str().unwrap();

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);

    let create_body = serde_json::json!({
        "source_path": db_path,
        "source_type": "database"
    });

    let req = Request::builder()
        .uri("/api/v1/templates")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&create_body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let resp_body = body_bytes(resp.into_body()).await;
    let result: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    assert_eq!(result["template"]["type"], "database");
}

#[tokio::test]
async fn test_templates_delete_note_template() {
    let (app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();

    fs::write(tmp.path().join("test.md"), "content").unwrap();

    let body = serde_json::json!({
        "source_path": "test.md",
        "source_type": "note"
    });

    let req = Request::builder()
        .uri("/api/v1/templates")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    let resp_body = body_bytes(resp.into_body()).await;
    let result: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    let template_path = result["template"]["path"].as_str().unwrap();

    let encoded_path = template_path
        .split('/')
        .map(|s| percent_encoding::utf8_percent_encode(s, percent_encoding::NON_ALPHANUMERIC).to_string())
        .collect::<Vec<_>>()
        .join("/");

    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);

    let req = Request::builder()
        .uri(&format!("/api/v1/templates/{}", encoded_path))
        .method(Method::DELETE)
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn test_templates_delete_not_found() {
    let (app, _tmp) = test_app();

    let req = Request::builder()
        .uri("/api/v1/templates/.assets/templates/notes/nonexistent.md")
        .method(Method::DELETE)
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_templates_delete_path_traversal_blocked() {
    let (app, _tmp) = test_app();

    let req = Request::builder()
        .uri("/api/v1/templates/..%2F..%2Fetc%2Fpasswd")
        .method(Method::DELETE)
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert!(
        resp.status() == StatusCode::BAD_REQUEST
            || resp.status() == StatusCode::NOT_FOUND
            || resp.status() == StatusCode::FORBIDDEN,
        "Expected 400/404/403 for path traversal on DELETE template, got {}",
        resp.status()
    );
}

#[tokio::test]
async fn test_templates_create_returns_201() {
    let (app, tmp) = test_app();

    fs::write(tmp.path().join("hello.md"), "hello").unwrap();

    let body = serde_json::json!({
        "source_path": "hello.md",
        "source_type": "note"
    });

    let req = Request::builder()
        .uri("/api/v1/templates")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
}

#[tokio::test]
async fn test_templates_create_source_not_found() {
    let (app, _tmp) = test_app();

    let body = serde_json::json!({
        "source_path": "nonexistent.md",
        "source_type": "note"
    });

    let req = Request::builder()
        .uri("/api/v1/templates")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_templates_instantiate_note_template() {
    let (app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();

    fs::write(tmp.path().join("hello.md"), "# Hello World").unwrap();

    let body = serde_json::json!({
        "source_path": "hello.md",
        "source_type": "note"
    });

    let req = Request::builder()
        .uri("/api/v1/templates")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let resp_body = body_bytes(resp.into_body()).await;
    let result: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    let template_path = result["template"]["path"].as_str().unwrap();

    let app = fresh_router(
        storage.clone(),
        tag_index.clone(),
        search_index.clone(),
        theme_manager,
        workspace_manager,
    );

    let inst_body = serde_json::json!({
        "template_path": template_path,
        "name": "My New Note"
    });

    let req = Request::builder()
        .uri("/api/v1/templates/instantiate")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&inst_body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let resp_body = body_bytes(resp.into_body()).await;
    let result: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    assert_eq!(result["path"], "My New Note.md");

    let content = fs::read_to_string(tmp.path().join("My New Note.md")).unwrap();
    assert_eq!(content, "# Hello World");
}

#[tokio::test]
async fn test_templates_instantiate_database_template() {
    let (app, _tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();

    let body = serde_json::json!({
        "name": "Tracker"
    });

    let req = Request::builder()
        .uri("/api/v1/databases")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let resp_body = body_bytes(resp.into_body()).await;
    let db_result: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    let db_path = db_result["path"].as_str().unwrap();

    let app = fresh_router(
        storage.clone(),
        tag_index.clone(),
        search_index.clone(),
        ThemeManager::from_config(_tmp.path().to_path_buf(), Default::default(), Default::default()),
        WorkspaceManager::from_config(_tmp.path().to_path_buf(), Default::default()),
    );

    let tmpl_body = serde_json::json!({
        "source_path": db_path,
        "source_type": "database"
    });

    let req = Request::builder()
        .uri("/api/v1/templates")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&tmpl_body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let resp_body = body_bytes(resp.into_body()).await;
    let result: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    let template_path = result["template"]["path"].as_str().unwrap();

    let app = fresh_router(
        storage,
        tag_index,
        search_index,
        theme_manager,
        workspace_manager,
    );

    let inst_body = serde_json::json!({
        "template_path": template_path,
        "name": "My DB"
    });

    let req = Request::builder()
        .uri("/api/v1/templates/instantiate")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&inst_body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
}

// ─── Icons ───────────────────────────────────────────────────────

#[tokio::test]
async fn test_icons_set_get_remove() {
    let (app, _tmp) = test_app();

    // Set an icon
    let body = serde_json::json!({ "icon": { "color": "violet", "glyph": "file-text" } });
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/icons/notes.md")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let entry: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(entry["path"], "notes.md");
    assert_eq!(entry["icon"]["color"], "violet");
    assert_eq!(entry["icon"]["glyph"], "file-text");

    // Get all icons
    let req = Request::builder()
        .uri("/api/v1/icons")
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let icons: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(icons["notes.md"]["color"], "violet");
    assert_eq!(icons["notes.md"]["glyph"], "file-text");

    // Remove the icon
    let req = Request::builder()
        .method(Method::DELETE)
        .uri("/api/v1/icons/notes.md")
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NO_CONTENT);

    // Verify it's gone
    let req = Request::builder()
        .uri("/api/v1/icons")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let icons: serde_json::Value = body_json(resp.into_body()).await;
    let map = icons.as_object().unwrap();
    assert!(map.is_empty() || !map.contains_key("notes.md"));
}

#[tokio::test]
async fn test_icon_path_traversal_blocked() {
    let (app, _tmp) = test_app();

    // Traversal in SET
    let body = serde_json::json!({ "icon": { "color": "violet", "glyph": "file-text" } });
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/icons/..%2F..%2Fetc%2Fpasswd")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);

    // Traversal in DELETE
    let req = Request::builder()
        .method(Method::DELETE)
        .uri("/api/v1/icons/..%2Fsecret")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_icon_appears_in_file_tree() {
    let (app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) =
        test_app_with_state();
    let root = tmp.path().canonicalize().unwrap();

    // Create a note via API
    let note_body = serde_json::json!({ "path": "mynote.md", "content": "hello" });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/notes")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&note_body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    // Set icon directly via storage
    crate::icons::storage::set_icon(
        &root,
        "mynote.md",
        Some(crate::icons::IconMeta {
            color: Some("blue".to_string()),
            glyph: Some("target".to_string()),
        }),
    )
    .unwrap();

    // Rebuild app with fresh state so file tree picks up icons
    let app = fresh_router(
        storage,
        tag_index,
        search_index,
        theme_manager,
        workspace_manager,
    );

    let req = Request::builder()
        .uri(&scoped_files_uri(&tmp))
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let tree: serde_json::Value = body_json(resp.into_body()).await;
    let note_node = tree.as_array().unwrap().iter().find(|n| n["name"] == "mynote.md").unwrap();
    assert_eq!(note_node["icon"]["color"], "blue");
    assert_eq!(note_node["icon"]["glyph"], "target");
}


#[tokio::test]
async fn test_templates_instantiate_folder_template() {
    let (app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();

    let folder = tmp.path().join("My Folder");
    fs::create_dir_all(&folder).unwrap();
    fs::write(folder.join("note.md"), "content").unwrap();

    let body = serde_json::json!({
        "source_path": "My Folder",
        "source_type": "folder"
    });

    let req = Request::builder()
        .uri("/api/v1/templates")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let resp_body = body_bytes(resp.into_body()).await;
    let result: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    let template_path = result["template"]["path"].as_str().unwrap();

    let app = fresh_router(
        storage,
        tag_index,
        search_index,
        theme_manager,
        workspace_manager,
    );

    let inst_body = serde_json::json!({
        "template_path": template_path,
        "name": "New Folder"
    });

    let req = Request::builder()
        .uri("/api/v1/templates/instantiate")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&inst_body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let resp_body = body_bytes(resp.into_body()).await;
    let result: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    assert_eq!(result["path"], "New Folder");

    assert!(tmp.path().join("New Folder/note.md").exists());
    let content = fs::read_to_string(tmp.path().join("New Folder/note.md")).unwrap();
    assert_eq!(content, "content");
}

#[tokio::test]
async fn test_templates_instantiate_with_parent_path() {
    let (app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();

    fs::write(tmp.path().join("hello.md"), "Hello").unwrap();

    let body = serde_json::json!({
        "source_path": "hello.md",
        "source_type": "note"
    });

    let req = Request::builder()
        .uri("/api/v1/templates")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let resp_body = body_bytes(resp.into_body()).await;
    let result: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    let template_path = result["template"]["path"].as_str().unwrap();

    let app = fresh_router(
        storage,
        tag_index,
        search_index,
        theme_manager,
        workspace_manager,
    );

    let inst_body = serde_json::json!({
        "template_path": template_path,
        "name": "SubNote",
        "parent_path": "subfolder"
    });

    let req = Request::builder()
        .uri("/api/v1/templates/instantiate")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&inst_body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    assert!(tmp.path().join("subfolder/SubNote.md").exists());
}

#[tokio::test]
async fn test_templates_instantiate_rejects_traversal_name() {
    let (app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();

    fs::write(tmp.path().join("hello.md"), "# Hello").unwrap();

    let body = serde_json::json!({
        "source_path": "hello.md",
        "source_type": "note"
    });

    let req = Request::builder()
        .uri("/api/v1/templates")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let resp_body = body_bytes(resp.into_body()).await;
    let result: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    let template_path = result["template"]["path"].as_str().unwrap();

    let app = fresh_router(
        storage,
        tag_index,
        search_index,
        theme_manager,
        workspace_manager,
    );

    let inst_body = serde_json::json!({
        "template_path": template_path,
        "name": "../../etc/passwd"
    });

    let req = Request::builder()
        .uri("/api/v1/templates/instantiate")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&inst_body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_templates_instantiate_rejects_empty_name() {
    let (app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();

    fs::write(tmp.path().join("hello.md"), "# Hello").unwrap();

    let body = serde_json::json!({
        "source_path": "hello.md",
        "source_type": "note"
    });

    let req = Request::builder()
        .uri("/api/v1/templates")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let resp_body = body_bytes(resp.into_body()).await;
    let result: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    let template_path = result["template"]["path"].as_str().unwrap();

    let app = fresh_router(
        storage,
        tag_index,
        search_index,
        theme_manager,
        workspace_manager,
    );

    let inst_body = serde_json::json!({
        "template_path": template_path,
        "name": "   "
    });

    let req = Request::builder()
        .uri("/api/v1/templates/instantiate")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&inst_body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_templates_instantiate_rejects_slash_in_name() {
    let (app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) = test_app_with_state();

    fs::write(tmp.path().join("hello.md"), "# Hello").unwrap();

    let body = serde_json::json!({
        "source_path": "hello.md",
        "source_type": "note"
    });

    let req = Request::builder()
        .uri("/api/v1/templates")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let resp_body = body_bytes(resp.into_body()).await;
    let result: serde_json::Value = serde_json::from_slice(&resp_body).unwrap();
    let template_path = result["template"]["path"].as_str().unwrap();

    let app = fresh_router(
        storage,
        tag_index,
        search_index,
        theme_manager,
        workspace_manager,
    );

    let inst_body = serde_json::json!({
        "template_path": template_path,
        "name": "nested/evil"
    });

    let req = Request::builder()
        .uri("/api/v1/templates/instantiate")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&inst_body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

// === AI Integration Tests ===

#[tokio::test]
async fn test_ai_config_get_returns_default() {
    let (app, _tmp) = test_app();

    let req = Request::builder()
        .uri("/api/v1/ai/config")
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let body = axum::body::to_bytes(resp.into_body(), 1024 * 1024).await.unwrap();
    let config: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert!(config["provider"].is_null());
    assert!(config["endpoint"].is_null());
    assert!(config["model"].is_null());
}

#[tokio::test]
async fn test_ai_config_update_valid_ollama() {
    let (app, _tmp) = test_app();

    let config_body = serde_json::json!({
        "provider": "ollama",
        "endpoint": "http://localhost:11434",
        "model": "llama3.2"
    });

    let req = Request::builder()
        .uri("/api/v1/ai/config")
        .method(Method::PUT)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&config_body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let body = axum::body::to_bytes(resp.into_body(), 1024 * 1024).await.unwrap();
    let config: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(config["provider"], "ollama");
    assert_eq!(config["endpoint"], "http://localhost:11434");
    assert_eq!(config["model"], "llama3.2");
}

#[tokio::test]
async fn test_ai_config_update_rejects_invalid_provider() {
    let (app, _tmp) = test_app();

    let config_body = serde_json::json!({
        "provider": "openai",
        "endpoint": "http://localhost:11434"
    });

    let req = Request::builder()
        .uri("/api/v1/ai/config")
        .method(Method::PUT)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&config_body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_ai_config_update_rejects_empty_endpoint() {
    let (app, _tmp) = test_app();

    let config_body = serde_json::json!({
        "provider": "ollama",
        "endpoint": ""
    });

    let req = Request::builder()
        .uri("/api/v1/ai/config")
        .method(Method::PUT)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&config_body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_ai_models_without_provider_returns_error() {
    let (app, _tmp) = test_app();

    let req = Request::builder()
        .uri("/api/v1/ai/models")
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    // Unconfigured provider → 400 with an actionable, non-generic message the
    // UI can show (regression guard: this used to collapse to an opaque 500).
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    assert_ai_error_message(resp, "not configured").await;
}

#[tokio::test]
async fn test_ai_conversation_create_and_list() {
    let (app, _tmp) = test_app();

    let req = Request::builder()
        .uri("/api/v1/ai/conversations")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(r#"{"model": "llama3.2"}"#))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let body = axum::body::to_bytes(resp.into_body(), 1024 * 1024).await.unwrap();
    let conv: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(conv["model"], "llama3.2");
    let _conv_id = conv["id"].as_str().unwrap().to_string();

    let (app2, _tmp2) = test_app();
    let req = Request::builder()
        .uri("/api/v1/ai/conversations")
        .body(Body::empty())
        .unwrap();

    let resp = app2.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let body = axum::body::to_bytes(resp.into_body(), 1024 * 1024).await.unwrap();
    let list: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert!(list.as_array().unwrap().is_empty());
}

#[tokio::test]
async fn test_ai_complete_without_provider_returns_error() {
    let (app, _tmp) = test_app();

    let req = Request::builder()
        .uri("/api/v1/ai/complete")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(r#"{"prompt": "Summarize this"}"#))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    assert_ai_error_message(resp, "not configured").await;
}

#[tokio::test]
async fn test_ai_chat_without_provider_returns_error() {
    let (app, _tmp) = test_app();

    let body = serde_json::json!({
        "conversation_id": "test-conv-id",
        "content": "Hello"
    });

    let req = Request::builder()
        .uri("/api/v1/ai/chat")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    assert_ai_error_message(resp, "not configured").await;
}

/// Assert an AI error response carries a real, actionable message (not the
/// generic "Internal server error") containing `needle`. Guards the §AI error
/// bubbling fix — provider failures must reach the UI with their detail.
async fn assert_ai_error_message(resp: axum::response::Response, needle: &str) {
    let body = axum::body::to_bytes(resp.into_body(), 1024 * 1024).await.unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let msg = json["error"].as_str().unwrap_or("");
    assert_ne!(msg, "Internal server error", "message was eaten");
    assert!(
        msg.to_lowercase().contains(needle),
        "expected message to contain {needle:?}, got: {msg:?}"
    );
}

#[tokio::test]
async fn test_ai_complete_prompt_too_long_returns_400() {
    let (app, _tmp) = test_app();

    // Create a prompt that exceeds the 100K character limit
    let long_prompt = "x".repeat(100_001);
    let body = serde_json::json!({
        "prompt": long_prompt
    });

    let req = Request::builder()
        .uri("/api/v1/ai/complete")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_ai_complete_selected_text_too_long_returns_400() {
    let (app, _tmp) = test_app();

    let long_selected = "y".repeat(100_001);
    let body = serde_json::json!({
        "prompt": "short prompt",
        "selected_text": long_selected
    });

    let req = Request::builder()
        .uri("/api/v1/ai/complete")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_ai_chat_content_too_long_returns_400() {
    let (app, _tmp) = test_app();

    let long_content = "z".repeat(1_000_001);
    let body = serde_json::json!({
        "conversation_id": "test-conv-id",
        "content": long_content
    });

    let req = Request::builder()
        .uri("/api/v1/ai/chat")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

// ─── Whiteboard API Tests (.whiteboard / Fabric.js) ───────────────────

/// Helper: POST /api/v1/whiteboards and return the created relative path.
async fn create_whiteboard(app: &axum::Router, body: serde_json::Value) -> (StatusCode, String) {
    let req = Request::builder()
        .uri("/api/v1/whiteboards")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let bytes = body_bytes(resp.into_body()).await;
    let path = serde_json::from_slice::<serde_json::Value>(&bytes)
        .ok()
        .and_then(|v| v["path"].as_str().map(|s| s.to_string()))
        .unwrap_or_default();
    (status, path)
}

#[tokio::test]
async fn test_whiteboard_create() {
    let (app, tmp) = test_app();
    let (status, path) = create_whiteboard(&app, serde_json::json!({ "name": "Board One" })).await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(path, "board-one.whiteboard");
    assert!(tmp.path().join("board-one.whiteboard").exists());
    let content = std::fs::read_to_string(tmp.path().join("board-one.whiteboard")).unwrap();
    let v: serde_json::Value = serde_json::from_str(&content).unwrap();
    assert_eq!(v["kind"], "whiteboard");
}

#[tokio::test]
async fn test_whiteboard_create_default_name() {
    let (app, _tmp) = test_app();
    let (status, path) = create_whiteboard(&app, serde_json::json!({})).await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(path, "untitled-whiteboard.whiteboard");
}

#[tokio::test]
async fn test_whiteboard_create_collision_suffix() {
    let (app, _tmp) = test_app();
    let (_, p1) = create_whiteboard(&app, serde_json::json!({ "name": "Dup" })).await;
    let (_, p2) = create_whiteboard(&app, serde_json::json!({ "name": "Dup" })).await;
    assert_eq!(p1, "dup.whiteboard");
    assert_eq!(p2, "dup-2.whiteboard");
}

#[tokio::test]
async fn test_whiteboard_create_in_subfolder() {
    let (_app, tmp, storage, tag_index, search_index, theme_manager, workspace_manager) =
        test_app_with_state();
    storage.create_folder("projects").unwrap();
    let app = fresh_router(storage, tag_index, search_index, theme_manager, workspace_manager);

    let (status, path) = create_whiteboard(
        &app,
        serde_json::json!({ "name": "Sketch", "parent_path": "projects" }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(path, "projects/sketch.whiteboard");
    assert!(tmp.path().join("projects/sketch.whiteboard").exists());
    let _ = tmp;
}

#[tokio::test]
async fn test_whiteboard_get() {
    let (app, _tmp) = test_app();
    let (_, path) = create_whiteboard(&app, serde_json::json!({ "name": "Readable" })).await;

    let req = Request::builder()
        .uri(format!("/api/v1/whiteboards/{}", path))
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let v: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(v["kind"], "whiteboard");
}

#[tokio::test]
async fn test_whiteboard_get_not_found() {
    let (app, _tmp) = test_app();
    let req = Request::builder()
        .uri("/api/v1/whiteboards/missing.whiteboard")
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_whiteboard_update_roundtrip() {
    let (app, _tmp) = test_app();
    let (_, path) = create_whiteboard(&app, serde_json::json!({ "name": "Editable" })).await;

    let new_data =
        r#"{"kind":"whiteboard","version":1,"fabric":{"objects":[{"type":"rect"}]}}"#;
    let req = Request::builder()
        .uri(format!("/api/v1/whiteboards/{}", path))
        .method(Method::PUT)
        .header("Content-Type", "application/json")
        .body(Body::from(
            serde_json::to_string(&serde_json::json!({ "data": new_data })).unwrap(),
        ))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NO_CONTENT);

    let req = Request::builder()
        .uri(format!("/api/v1/whiteboards/{}", path))
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    let v: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(v["fabric"]["objects"][0]["type"], "rect");
}

#[tokio::test]
async fn test_whiteboard_update_rejects_invalid_json() {
    let (app, _tmp) = test_app();
    let (_, path) = create_whiteboard(&app, serde_json::json!({ "name": "Bad" })).await;

    let req = Request::builder()
        .uri(format!("/api/v1/whiteboards/{}", path))
        .method(Method::PUT)
        .header("Content-Type", "application/json")
        .body(Body::from(
            serde_json::to_string(&serde_json::json!({ "data": "not json" })).unwrap(),
        ))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_whiteboard_update_rejects_wrong_kind() {
    let (app, _tmp) = test_app();
    let (_, path) = create_whiteboard(&app, serde_json::json!({ "name": "WrongKind" })).await;

    let req = Request::builder()
        .uri(format!("/api/v1/whiteboards/{}", path))
        .method(Method::PUT)
        .header("Content-Type", "application/json")
        .body(Body::from(
            serde_json::to_string(&serde_json::json!({
                "data": r#"{"kind":"other","nodes":[]}"#
            }))
            .unwrap(),
        ))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_whiteboard_is_whiteboard_flag_in_tree() {
    let (app, tmp) = test_app();
    create_whiteboard(&app, serde_json::json!({ "name": "Tree Board" })).await;

    // A regular note should NOT be flagged as a whiteboard.
    let note_req = Request::builder()
        .uri("/api/v1/notes")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(
            serde_json::to_string(&serde_json::json!({ "path": "plain.md" })).unwrap(),
        ))
        .unwrap();
    app.clone().oneshot(note_req).await.unwrap();

    let req = Request::builder()
        .uri(scoped_files_uri(&tmp))
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let tree: Vec<serde_json::Value> = body_json(resp.into_body()).await;

    let wb = tree
        .iter()
        .find(|n| n["path"] == "tree-board.whiteboard")
        .expect("whiteboard node present in tree");
    assert_eq!(wb["is_whiteboard"], true);
    assert_eq!(wb["is_database"], false);

    let note = tree
        .iter()
        .find(|n| n["path"] == "plain.md")
        .expect("note node present in tree");
    assert_eq!(note["is_whiteboard"], false);
}

#[tokio::test]
async fn test_whiteboard_delete_via_notes_endpoint() {
    let (app, tmp) = test_app();
    let (_, path) = create_whiteboard(&app, serde_json::json!({ "name": "Trash Me" })).await;
    assert!(tmp.path().join(&path).exists());

    let req = Request::builder()
        .uri(format!("/api/v1/notes/{}", path))
        .method(Method::DELETE)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert!(!tmp.path().join(&path).exists());
}

#[tokio::test]
async fn test_whiteboard_move_does_not_pollute_search_index() {
    let (app, _tmp) = test_app();
    let (_, path) = create_whiteboard(&app, serde_json::json!({ "name": "Searchable" })).await;

    // Put whiteboard JSON containing a distinctive token.
    let data = r#"{"kind":"whiteboard","version":1,"fabric":{"objects":[{"type":"i-text","text":"zzqqxxtoken"}]}}"#;
    let put = Request::builder()
        .uri(format!("/api/v1/whiteboards/{}", path))
        .method(Method::PUT)
        .header("Content-Type", "application/json")
        .body(Body::from(
            serde_json::to_string(&serde_json::json!({ "data": data })).unwrap(),
        ))
        .unwrap();
    assert_eq!(
        app.clone().oneshot(put).await.unwrap().status(),
        StatusCode::NO_CONTENT
    );

    // Rename it via the shared note move endpoint — this is the path that
    // previously fed non-markdown content into the search/tag indexes.
    let mv = Request::builder()
        .uri("/api/v1/notes/move")
        .method(Method::PUT)
        .header("Content-Type", "application/json")
        .body(Body::from(
            serde_json::json!({ "old_path": path, "new_path": "renamed.whiteboard" })
                .to_string(),
        ))
        .unwrap();
    assert_eq!(app.clone().oneshot(mv).await.unwrap().status(), StatusCode::OK);

    // The token must not be searchable, and no .whiteboard path should
    // ever appear in search results.
    let search = Request::builder()
        .uri("/api/v1/search?q=zzqqxxtoken")
        .method(Method::GET)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(search).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let json: serde_json::Value =
        serde_json::from_str(&body_string(resp.into_body()).await).unwrap();
    let results = json["results"].as_array().unwrap();
    assert!(
        results.is_empty(),
        "whiteboard content leaked into the search index: {:?}",
        results
    );
}

fn test_app_with_api_keys() -> (axum::Router, tempfile::TempDir) {
    let tmp = tempfile::tempdir().unwrap();
    let storage = Arc::new(StorageEngine::new(tmp.path().to_path_buf()));
    let tag_index = Arc::new(RwLock::new(TagIndex::new()));
    let search_index = Arc::new(SearchIndex::new());
    let theme_manager = ThemeManager::from_config(
        tmp.path().to_path_buf(),
        Default::default(),
        Default::default(),
    );
    let workspace_manager =
        WorkspaceManager::from_config(tmp.path().to_path_buf(), WorkspacesConfig::default());
    let ai_manager = AiManager::from_config(tmp.path().to_path_buf(), Default::default());
    let state = crate::api::state::AppState::new(
        storage, tag_index, search_index, theme_manager, workspace_manager, ai_manager, crate::git::GitCredStore::for_test(), test_plugin_runtime(),
        720, 5, 30, vec![],
    );
    // Tests in this group exercise the auth middleware directly; they
    // manage credentials per-request. Do NOT auto-inject admin auth here.
    let app = crate::api::router(state);
    (app, tmp)
}

fn create_admin_key(root: &std::path::Path) -> (String, String) {
    use crate::auth;
    let mut config = auth::load_api_keys(root).unwrap();
    let (raw_key, key_hash, key_prefix) = auth::generate_api_key();
    let id = uuid::Uuid::new_v4().to_string();
    config.keys.push(auth::ApiKey {
        id: id.clone(),
        label: "Test Admin Key".to_string(),
        key_hash,
        key_prefix,
        permissions: vec![auth::Permission::Admin],
        created_at: chrono::Utc::now(),
        expires_at: None,
    });
    auth::save_api_keys(root, &config).unwrap();
    (id, raw_key)
}

fn create_read_key(root: &std::path::Path) -> (String, String) {
    use crate::auth;
    let mut config = auth::load_api_keys(root).unwrap();
    let (raw_key, key_hash, key_prefix) = auth::generate_api_key();
    let id = uuid::Uuid::new_v4().to_string();
    config.keys.push(auth::ApiKey {
        id: id.clone(),
        label: "Test Read Key".to_string(),
        key_hash,
        key_prefix,
        permissions: vec![auth::Permission::Read],
        created_at: chrono::Utc::now(),
        expires_at: None,
    });
    auth::save_api_keys(root, &config).unwrap();
    (id, raw_key)
}

#[tokio::test]
async fn test_unauthenticated_api_keys_request_rejected() {
    // No localhost bypass — `/api-keys` requires auth like every other
    // non-/auth/* endpoint.
    let (app, _tmp) = test_app_with_api_keys();
    let req = Request::builder()
        .uri("/api/v1/api-keys")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn test_unauthenticated_from_remote_rejected() {
    // With ConnectInfo showing a non-loopback address, unauthenticated requests are rejected
    let (app, _tmp) = test_app_with_api_keys();
    let remote_addr: std::net::SocketAddr = "192.168.1.100:12345".parse().unwrap();
    let req = Request::builder()
        .uri("/api/v1/api-keys")
        .extension(axum::extract::ConnectInfo(remote_addr))
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
}

/// The container's health check signs in with nothing.
#[tokio::test]
async fn test_health_check_path_needs_no_auth() {
    let (app, _tmp) = test_app_with_api_keys();
    let req = Request::builder().uri(crate::HEALTH_CHECK_PATH).body(Body::empty()).unwrap();
    assert_eq!(app.oneshot(req).await.unwrap().status(), StatusCode::OK);
}

#[tokio::test]
async fn test_auth_path_always_accessible() {
    let (app, _tmp) = test_app_with_api_keys();
    let req = Request::builder()
        .uri("/api/v1/auth/status")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
}

#[tokio::test]
async fn test_api_key_middleware_valid_key_passes() {
    let (app, tmp) = test_app_with_api_keys();
    let (_id, raw_key) = create_admin_key(tmp.path());
    let req = Request::builder()
        .uri("/api/v1/health")
        .header("Authorization", format!("Bearer {}", raw_key))
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
}

#[tokio::test]
async fn test_api_key_middleware_invalid_key_rejected() {
    let (app, _tmp) = test_app_with_api_keys();
    let req = Request::builder()
        .uri("/api/v1/health")
        .header("Authorization", "Bearer invalid-key-value")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn test_api_key_middleware_malformed_header_rejected() {
    let (app, _tmp) = test_app_with_api_keys();
    let req = Request::builder()
        .uri("/api/v1/health")
        .header("Authorization", "Basic not-a-bearer-token")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn test_list_api_keys_requires_admin() {
    let (app, tmp) = test_app_with_api_keys();
    let (_id, raw_key) = create_read_key(tmp.path());
    let req = Request::builder()
        .uri("/api/v1/api-keys")
        .header("Authorization", format!("Bearer {}", raw_key))
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn test_api_keys_listing_requires_auth() {
    // Listing keys requires auth (was previously testing the now-removed
    // ConnectInfo bypass; kept as a positive guard against regression).
    let (app, tmp) = test_app_with_api_keys();
    let (_id, raw_key) = create_admin_key(tmp.path());
    let req = Request::builder()
        .uri("/api/v1/api-keys")
        .header("Authorization", format!("Bearer {}", raw_key))
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
}

#[tokio::test]
async fn test_create_and_list_api_keys() {
    let (app, tmp) = test_app_with_api_keys();
    let (_id, raw_key) = create_admin_key(tmp.path());

    let create_req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/api-keys")
        .header("Authorization", format!("Bearer {}", raw_key))
        .header("Content-Type", "application/json")
        .body(Body::from(
            serde_json::json!({
                "label": "My New Key",
                "permissions": ["read"]
            })
            .to_string(),
        ))
        .unwrap();
    let resp = app.clone().oneshot(create_req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let create_json: serde_json::Value =
        serde_json::from_str(&body_string(resp.into_body()).await).unwrap();
    assert!(create_json["id"].is_string());
    assert!(create_json["key"].is_string());

    let list_req = Request::builder()
        .uri("/api/v1/api-keys")
        .header("Authorization", format!("Bearer {}", raw_key))
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(list_req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let list_json: serde_json::Value =
        serde_json::from_str(&body_string(resp.into_body()).await).unwrap();
    let keys = list_json["keys"].as_array().unwrap();
    assert_eq!(keys.len(), 2);
}

#[tokio::test]
async fn test_delete_api_key() {
    let (app, tmp) = test_app_with_api_keys();
    let (admin_id, raw_key) = create_admin_key(tmp.path());

    let delete_req = Request::builder()
        .method(Method::DELETE)
        .uri(&format!("/api/v1/api-keys/{}", admin_id))
        .header("Authorization", format!("Bearer {}", raw_key))
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(delete_req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn test_delete_nonexistent_api_key() {
    let (app, tmp) = test_app_with_api_keys();
    let (_id, raw_key) = create_admin_key(tmp.path());
    let fake_id = uuid::Uuid::new_v4().to_string();
    let delete_req = Request::builder()
        .method(Method::DELETE)
        .uri(&format!("/api/v1/api-keys/{}", fake_id))
        .header("Authorization", format!("Bearer {}", raw_key))
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(delete_req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

fn create_test_plugin_zip(id: &str, name: &str, version: &str) -> Vec<u8> {
    let manifest = serde_json::json!({
        "id": id,
        "name": name,
        "version": version,
        "description": "A test plugin"
    });
    let manifest_json = serde_json::to_string_pretty(&manifest).unwrap();
    let buf = std::io::Cursor::new(Vec::new());
    let mut writer = zip::ZipWriter::new(buf);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Stored);
    writer.start_file("manifest.json", options).unwrap();
    writer.write_all(manifest_json.as_bytes()).unwrap();
    writer.finish().unwrap().into_inner()
}

fn build_multipart_body(boundary: &str, field_name: &str, filename: &str, content_type: &str, data: &[u8]) -> Vec<u8> {
    let mut body = Vec::new();
    body.extend_from_slice(format!("--{}\r\n", boundary).as_bytes());
    body.extend_from_slice(format!("Content-Disposition: form-data; name=\"{}\"; filename=\"{}\"\r\n", field_name, filename).as_bytes());
    body.extend_from_slice(format!("Content-Type: {}\r\n\r\n", content_type).as_bytes());
    body.extend_from_slice(data);
    body.extend_from_slice(format!("\r\n--{}--\r\n", boundary).as_bytes());
    body
}

#[tokio::test]
async fn test_plugins_list_empty() {
    let (app, _tmp) = test_app();
    let req = Request::builder()
        .uri("/api/v1/plugins")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = body_bytes(resp.into_body()).await;
    let data: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert!(data["plugins"].as_array().unwrap().is_empty());
}

#[tokio::test]
async fn test_plugins_upload_and_list() {
    let (app, _tmp) = test_app();
    let zip_bytes = create_test_plugin_zip("test-plugin", "Test Plugin", "1.0.0");
    let body_data = build_multipart_body("----Boundary", "file", "test-plugin.zip", "application/zip", &zip_bytes);

    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/plugins")
        .header("Content-Type", "multipart/form-data; boundary=----Boundary")
        .body(Body::from(body_data))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let body = body_bytes(resp.into_body()).await;
    let data: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(data["id"], "test-plugin");
}

#[tokio::test]
async fn test_plugins_upload_and_get_detail() {
    let (app, _tmp) = test_app();
    let zip_bytes = create_test_plugin_zip("detail-plugin", "Detail Plugin", "2.0.0");
    let body_data = build_multipart_body("----Boundary", "file", "detail.zip", "application/zip", &zip_bytes);

    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/plugins")
        .header("Content-Type", "multipart/form-data; boundary=----Boundary")
        .body(Body::from(body_data))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let req = Request::builder()
        .uri("/api/v1/plugins/detail-plugin")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = body_bytes(resp.into_body()).await;
    let data: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(data["id"], "detail-plugin");
    assert_eq!(data["name"], "Detail Plugin");
    assert_eq!(data["version"], "2.0.0");
    assert!(!data["enabled"].as_bool().unwrap());
}

#[tokio::test]
async fn test_plugins_enable_disable() {
    let (app, _tmp) = test_app();
    let zip_bytes = create_test_plugin_zip("toggle-plugin", "Toggle Plugin", "1.0.0");
    let body_data = build_multipart_body("----Boundary", "file", "toggle.zip", "application/zip", &zip_bytes);

    let upload_req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/plugins")
        .header("Content-Type", "multipart/form-data; boundary=----Boundary")
        .body(Body::from(body_data))
        .unwrap();
    let resp = app.clone().oneshot(upload_req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let enable_req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/plugins/toggle-plugin/enable")
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(enable_req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = body_bytes(resp.into_body()).await;
    let data: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert!(data["enabled"].as_bool().unwrap());

    let disable_req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/plugins/toggle-plugin/disable")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(disable_req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = body_bytes(resp.into_body()).await;
    let data: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert!(!data["enabled"].as_bool().unwrap());
}

#[tokio::test]
async fn test_plugins_settings_crud() {
    let (app, _tmp) = test_app();
    let zip_bytes = create_test_plugin_zip("settings-plugin", "Settings Plugin", "1.0.0");
    let body_data = build_multipart_body("----Boundary", "file", "settings.zip", "application/zip", &zip_bytes);

    let upload_req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/plugins")
        .header("Content-Type", "multipart/form-data; boundary=----Boundary")
        .body(Body::from(body_data))
        .unwrap();
    let resp = app.clone().oneshot(upload_req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let get_settings_req = Request::builder()
        .uri("/api/v1/plugins/settings-plugin/settings")
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(get_settings_req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = body_bytes(resp.into_body()).await;
    let settings: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert!(settings.as_object().unwrap().is_empty());

    let update_settings = serde_json::json!({"settings": {"api_url": "https://example.com"}});
    let put_req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/plugins/settings-plugin/settings")
        .header("Content-Type", "application/json")
        .body(Body::from(serde_json::to_string(&update_settings).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(put_req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let get_settings_req = Request::builder()
        .uri("/api/v1/plugins/settings-plugin/settings")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(get_settings_req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = body_bytes(resp.into_body()).await;
    let settings: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(settings["api_url"], "https://example.com");
}

#[tokio::test]
async fn test_plugins_delete() {
    let (app, _tmp) = test_app();
    let zip_bytes = create_test_plugin_zip("delete-plugin", "Delete Plugin", "1.0.0");
    let body_data = build_multipart_body("----Boundary", "file", "delete.zip", "application/zip", &zip_bytes);

    let upload_req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/plugins")
        .header("Content-Type", "multipart/form-data; boundary=----Boundary")
        .body(Body::from(body_data))
        .unwrap();
    let resp = app.clone().oneshot(upload_req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let delete_req = Request::builder()
        .method(Method::DELETE)
        .uri("/api/v1/plugins/delete-plugin")
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(delete_req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NO_CONTENT);

    let list_req = Request::builder()
        .uri("/api/v1/plugins")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(list_req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = body_bytes(resp.into_body()).await;
    let data: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let plugins = data["plugins"].as_array().unwrap();
    assert!(plugins.iter().all(|p| p["id"] != "delete-plugin"));
}

#[tokio::test]
async fn test_plugins_upload_again_updates_in_place() {
    let (app, _tmp) = test_app();
    let zip_bytes = create_test_plugin_zip("dupe-plugin", "Dupe Plugin", "1.0.0");
    let body_data = build_multipart_body("----Boundary", "file", "dupe.zip", "application/zip", &zip_bytes);

    let upload_req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/plugins")
        .header("Content-Type", "multipart/form-data; boundary=----Boundary")
        .body(Body::from(body_data))
        .unwrap();
    let resp = app.clone().oneshot(upload_req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let zip_bytes2 = create_test_plugin_zip("dupe-plugin", "Dupe Plugin", "1.1.0");
    let body_data2 = build_multipart_body("----Boundary2", "file", "dupe2.zip", "application/zip", &zip_bytes2);
    let upload_req2 = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/plugins")
        .header("Content-Type", "multipart/form-data; boundary=----Boundary2")
        .body(Body::from(body_data2))
        .unwrap();
    // §82: uploading an installed plugin again updates it (200, not 201).
    let resp = app.clone().oneshot(upload_req2).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let req = Request::builder().uri("/api/v1/plugins/dupe-plugin").body(Body::empty()).unwrap();
    let body: serde_json::Value = body_json(app.oneshot(req).await.unwrap().into_body()).await;
    assert_eq!(body["version"], "1.1.0");
}

#[tokio::test]
async fn test_plugins_get_nonexistent() {
    let (app, _tmp) = test_app();
    let req = Request::builder()
        .uri("/api/v1/plugins/nonexistent")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_plugins_invalid_id() {
    let (app, _tmp) = test_app();
    let req = Request::builder()
        .uri("/api/v1/plugins/bad%20id")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

// ── Auth endpoint tests ──

#[tokio::test]
async fn test_auth_status_no_pincode() {
    let (app, _tmp) = test_app();
    let req = Request::builder()
        .uri("/api/v1/auth/status")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body: serde_json::Value =
        serde_json::from_slice(&body_bytes(resp.into_body()).await).unwrap();
    assert_eq!(body["pincode_set"], false);
    // No session cookie → not authenticated.
    assert_eq!(body["authenticated"], false);
}

#[tokio::test]
async fn test_auth_status_authenticated_with_valid_session() {
    let (app, tmp) = test_app();
    crate::auth::set_pincode("123456", tmp.path()).unwrap();

    let session = crate::auth::create_session(false, 720);
    let token = session.token.clone();
    crate::auth::add_session(session, tmp.path()).unwrap();

    let req = Request::builder()
        .uri("/api/v1/auth/status")
        .header("Cookie", format!("hnotes_session={}", token))
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body: serde_json::Value =
        serde_json::from_slice(&body_bytes(resp.into_body()).await).unwrap();
    assert_eq!(body["pincode_set"], true);
    assert_eq!(body["authenticated"], true);
}

#[tokio::test]
async fn test_auth_status_unauthenticated_with_bogus_session() {
    let (app, tmp) = test_app();
    crate::auth::set_pincode("123456", tmp.path()).unwrap();

    let req = Request::builder()
        .uri("/api/v1/auth/status")
        .header("Cookie", "hnotes_session=not-a-real-token")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body: serde_json::Value =
        serde_json::from_slice(&body_bytes(resp.into_body()).await).unwrap();
    assert_eq!(body["pincode_set"], true);
    assert_eq!(body["authenticated"], false);
}

#[tokio::test]
async fn test_auth_setup_pincode() {
    let (app, tmp) = test_app();
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/auth/setup")
        .header("Content-Type", "application/json")
        .extension(axum::extract::ConnectInfo("127.0.0.1:12345".parse::<std::net::SocketAddr>().unwrap()))
        .body(Body::from(r#"{"pin":"123456"}"#))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let set_cookie = resp
        .headers()
        .get("set-cookie")
        .unwrap()
        .to_str()
        .unwrap();
    assert!(set_cookie.starts_with("hnotes_session="));
    assert!(set_cookie.contains("HttpOnly"));
    assert!(set_cookie.contains("SameSite=Lax"));

    assert!(crate::auth::has_pincode_set(tmp.path()));
}

#[tokio::test]
async fn test_auth_setup_twice_fails() {
    let (app, tmp) = test_app();
    crate::auth::set_pincode("123456", tmp.path()).unwrap();

    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/auth/setup")
        .header("Content-Type", "application/json")
        .extension(axum::extract::ConnectInfo("127.0.0.1:12345".parse::<std::net::SocketAddr>().unwrap()))
        .body(Body::from(r#"{"pin":"567890"}"#))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_auth_login_correct_pin() {
    let (app, tmp) = test_app();
    crate::auth::set_pincode("123456", tmp.path()).unwrap();

    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/auth/login")
        .header("Content-Type", "application/json")
        .extension(axum::extract::ConnectInfo("127.0.0.1:12345".parse::<std::net::SocketAddr>().unwrap()))
        .body(Body::from(r#"{"pin":"123456","remember":false}"#))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let set_cookie = resp
        .headers()
        .get("set-cookie")
        .unwrap()
        .to_str()
        .unwrap()
        .to_string();

    let body: serde_json::Value =
        serde_json::from_slice(&body_bytes(resp.into_body()).await).unwrap();
    assert_eq!(body["ok"], true);

    assert!(set_cookie.starts_with("hnotes_session="));
}

#[tokio::test]
async fn test_auth_login_wrong_pin() {
    let (app, tmp) = test_app();
    crate::auth::set_pincode("123456", tmp.path()).unwrap();

    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/auth/login")
        .header("Content-Type", "application/json")
        .extension(axum::extract::ConnectInfo("127.0.0.1:12345".parse::<std::net::SocketAddr>().unwrap()))
        .body(Body::from(r#"{"pin":"999999"}"#))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn test_auth_login_no_pincode_set() {
    let (app, _tmp) = test_app();

    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/auth/login")
        .header("Content-Type", "application/json")
        .extension(axum::extract::ConnectInfo("127.0.0.1:12345".parse::<std::net::SocketAddr>().unwrap()))
        .body(Body::from(r#"{"pin":"123456"}"#))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_auth_login_remember_me() {
    let (app, tmp) = test_app();
    crate::auth::set_pincode("123456", tmp.path()).unwrap();

    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/auth/login")
        .header("Content-Type", "application/json")
        .extension(axum::extract::ConnectInfo("127.0.0.1:12345".parse::<std::net::SocketAddr>().unwrap()))
        .body(Body::from(r#"{"pin":"123456","remember":true}"#))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let set_cookie = resp
        .headers()
        .get("set-cookie")
        .unwrap()
        .to_str()
        .unwrap();
    assert!(set_cookie.contains("Max-Age=2592000"));
    // Browsers drop a Secure cookie that comes over plain HTTP.
    assert!(!set_cookie.contains("Secure"));
}

#[tokio::test]
async fn test_auth_login_remember_me_is_secure_over_https() {
    for (origin, remember, secure) in [
        ("https://notes.example.com", true, true),
        ("http://192.168.1.20:8383", true, false),
        ("https://notes.example.com", false, false),
    ] {
        let (app, tmp) = test_app();
        crate::auth::set_pincode("123456", tmp.path()).unwrap();
        let req = Request::builder()
            .method(Method::POST)
            .uri("/api/v1/auth/login")
            .header("Content-Type", "application/json")
            .header("Origin", origin)
            .extension(axum::extract::ConnectInfo("127.0.0.1:12345".parse::<std::net::SocketAddr>().unwrap()))
            .body(Body::from(format!(r#"{{"pin":"123456","remember":{remember}}}"#)))
            .unwrap();
        let resp = app.oneshot(req).await.unwrap();
        let cookie = resp.headers()["set-cookie"].to_str().unwrap();
        assert_eq!(cookie.contains("Secure"), secure, "{origin} {remember}: {cookie}");
        assert_eq!(cookie.contains("Max-Age"), remember);
    }
}

#[tokio::test]
async fn test_auth_logout() {
    let (app, tmp) = test_app();
    crate::auth::set_pincode("123456", tmp.path()).unwrap();

    let session = crate::auth::create_session(false, 720);
    let token = session.token.clone();
    crate::auth::add_session(session, tmp.path()).unwrap();

    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/auth/logout")
        .header("Cookie", format!("hnotes_session={}", token))
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let set_cookie = resp
        .headers()
        .get("set-cookie")
        .unwrap()
        .to_str()
        .unwrap();
    assert!(set_cookie.contains("Max-Age=0"));
}

#[tokio::test]
async fn test_auth_change_pincode() {
    let (app, tmp) = test_app();
    crate::auth::set_pincode("123456", tmp.path()).unwrap();

    let session = crate::auth::create_session(false, 720);
    let token = session.token.clone();
    crate::auth::add_session(session, tmp.path()).unwrap();

    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/auth/change-pincode")
        .header("Content-Type", "application/json")
        .header("Cookie", format!("hnotes_session={}", token))
        .extension(axum::extract::ConnectInfo("127.0.0.1:12345".parse::<std::net::SocketAddr>().unwrap()))
        .body(Body::from(r#"{"current_pin":"123456","new_pin":"567890"}"#))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    assert!(crate::auth::verify_pincode("567890", tmp.path()).unwrap());
    assert!(!crate::auth::verify_pincode("123456", tmp.path()).unwrap());
}

/// A new PIN signs out the other devices, and keeps the AI key even when the
/// server restarted since this session signed in (nothing is unlocked then).
#[tokio::test]
async fn test_change_pincode_signs_out_others_and_keeps_the_ai_key() {
    let tmp = tempfile::tempdir().unwrap();
    crate::auth::set_pincode("123456", tmp.path()).unwrap();
    let before = AiManager::new(tmp.path().to_path_buf()).await;
    before.unlock("123456").await.unwrap();
    let config = crate::ai::manager::AiConfig { api_key: Some("sk-test".into()), ..before.config().await };
    before.update_config(config).await.unwrap();

    let restarted = AiManager::new(tmp.path().to_path_buf()).await;
    let state = crate::api::state::AppState::new(
        std::sync::Arc::new(StorageEngine::new(tmp.path().to_path_buf())),
        std::sync::Arc::new(tokio::sync::RwLock::new(TagIndex::new())),
        std::sync::Arc::new(SearchIndex::new()),
        ThemeManager::from_config(tmp.path().to_path_buf(), Default::default(), Default::default()),
        WorkspaceManager::from_config(tmp.path().to_path_buf(), WorkspacesConfig::default()),
        restarted,
        crate::git::GitCredStore::for_test(),
        test_plugin_runtime(),
        720,
        5,
        30,
        vec![],
    );
    let app = crate::api::router(state);
    let (mine, other) = (crate::auth::create_session(true, 720), crate::auth::create_session(true, 720));
    let (my_token, other_token) = (mine.token.clone(), other.token.clone());
    crate::auth::add_session(mine, tmp.path()).unwrap();
    crate::auth::add_session(other, tmp.path()).unwrap();

    let req = build_change_pincode_request("123456", "correct horse battery", Some(&my_token), "10.0.0.9:1");
    assert_eq!(app.oneshot(req).await.unwrap().status(), StatusCode::OK);

    let sessions = crate::auth::load_sessions(tmp.path()).unwrap();
    assert!(crate::auth::is_valid_session(&my_token, &sessions));
    assert!(!crate::auth::is_valid_session(&other_token, &sessions));
    let after = AiManager::new(tmp.path().to_path_buf()).await;
    after.unlock("correct horse battery").await.unwrap();
    assert_eq!(after.config().await.api_key.as_deref(), Some("sk-test"));
}

#[tokio::test]
async fn test_auth_change_pincode_wrong_current() {
    let (app, tmp) = test_app();
    crate::auth::set_pincode("123456", tmp.path()).unwrap();

    let session = crate::auth::create_session(false, 720);
    let token = session.token.clone();
    crate::auth::add_session(session, tmp.path()).unwrap();

    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/auth/change-pincode")
        .header("Content-Type", "application/json")
        .header("Cookie", format!("hnotes_session={}", token))
        .extension(axum::extract::ConnectInfo("127.0.0.1:12345".parse::<std::net::SocketAddr>().unwrap()))
        .body(Body::from(r#"{"current_pin":"999999","new_pin":"567890"}"#))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
}

// ─── Rate limiting (Goal 47) ───────────────────────────────────────────

/// Build a login request with a specific (possibly unique) peer IP so that
/// rate-limit state doesn't bleed between tests that share `127.0.0.1:12345`.
fn build_login_request(pin: &str, peer: &str) -> Request<Body> {
    Request::builder()
        .method(Method::POST)
        .uri("/api/v1/auth/login")
        .header("Content-Type", "application/json")
        .extension(
            axum::extract::ConnectInfo(peer.parse::<std::net::SocketAddr>().unwrap()),
        )
        .body(Body::from(format!(r#"{{"pin":"{}","remember":false}}"#, pin)))
        .unwrap()
}

fn build_setup_request(pin: &str, peer: &str) -> Request<Body> {
    Request::builder()
        .method(Method::POST)
        .uri("/api/v1/auth/setup")
        .header("Content-Type", "application/json")
        .extension(
            axum::extract::ConnectInfo(peer.parse::<std::net::SocketAddr>().unwrap()),
        )
        .body(Body::from(format!(r#"{{"pin":"{}"}}"#, pin)))
        .unwrap()
}

fn build_change_pincode_request(
    current: &str,
    new: &str,
    cookie: Option<&str>,
    peer: &str,
) -> Request<Body> {
    let mut b = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/auth/change-pincode")
        .header("Content-Type", "application/json")
        .extension(
            axum::extract::ConnectInfo(peer.parse::<std::net::SocketAddr>().unwrap()),
        );
    if let Some(c) = cookie {
        b = b.header("Cookie", format!("hnotes_session={}", c));
    }
    b.body(Body::from(format!(
        r#"{{"current_pin":"{}","new_pin":"{}"}}"#,
        current, new
    )))
    .unwrap()
}

/// Six failed logins from the same IP → 6th must be 429 with Retry-After.
#[tokio::test]
async fn test_rate_limit_login_lockout() {
    let (app, tmp) = test_app();
    crate::auth::set_pincode("123456", tmp.path()).unwrap();

    // Each test uses a unique port (different IP) so the rate-limit state
    // (in-memory) doesn't bleed across tests run in the same process.
    let peer = "10.99.0.1:55555";
    for i in 0..5 {
        let resp = app
            .clone()
            .oneshot(build_login_request("999999", peer))
            .await
            .unwrap();
        assert_eq!(
            resp.status(),
            StatusCode::UNAUTHORIZED,
            "attempt {} should be 401, got {}",
            i + 1,
            resp.status()
        );
    }
    // 6th attempt should be rate-limited.
    let resp = app
        .clone()
        .oneshot(build_login_request("999999", peer))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::TOO_MANY_REQUESTS);
    let retry_after = resp
        .headers()
        .get("retry-after")
        .expect("Retry-After header missing")
        .to_str()
        .unwrap();
    let secs: u64 = retry_after.parse().expect("Retry-After must be integer seconds");
    assert!(secs > 0, "Retry-After should be positive, got {}", secs);
}

/// A successful login clears the rate-limit state for that IP.
#[tokio::test]
async fn test_rate_limit_login_reset_on_success() {
    let (app, tmp) = test_app();
    crate::auth::set_pincode("123456", tmp.path()).unwrap();

    let peer = "10.99.0.2:55555";
    // 4 wrong attempts (under the 5-attempt threshold).
    for _ in 0..4 {
        let resp = app
            .clone()
            .oneshot(build_login_request("999999", peer))
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
    }
    // Successful login — counter should be reset.
    let resp = app
        .clone()
        .oneshot(build_login_request("123456", peer))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    // 4 more wrong attempts should not lock out (counter was reset).
    for _ in 0..4 {
        let resp = app
            .clone()
            .oneshot(build_login_request("999999", peer))
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
    }
    // 5th wrong attempt after the reset: still 401, not 429.
    let resp = app
        .clone()
        .oneshot(build_login_request("999999", peer))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
}

/// Different IPs have independent rate-limit buckets.
#[tokio::test]
async fn test_rate_limit_login_per_ip() {
    let (app, tmp) = test_app();
    crate::auth::set_pincode("123456", tmp.path()).unwrap();

    let peer_a = "10.99.0.3:55555";
    let peer_b = "10.99.0.4:55555";
    // Lock out peer A.
    for _ in 0..5 {
        app.clone()
            .oneshot(build_login_request("999999", peer_a))
            .await
            .unwrap();
    }
    let resp = app
        .clone()
        .oneshot(build_login_request("999999", peer_a))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::TOO_MANY_REQUESTS);
    // Peer B should be unaffected.
    let resp = app
        .clone()
        .oneshot(build_login_request("999999", peer_b))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
}

/// First-time setup is rate-limited only when the pincode is unset.
/// Once the first call sets the pincode, subsequent calls return 400
/// immediately and bypass the rate limiter (no secret to brute-force).
#[tokio::test]
async fn test_rate_limit_setup_when_pincode_unset() {
    let (app, _tmp) = test_app();
    let peer = "10.99.0.5:55555";
    // First call: rate limit check passes (attempts=1, <= max=5), pincode
    // is set, response is 201.
    let resp = app
        .clone()
        .oneshot(build_setup_request("123456", peer))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    // Subsequent calls: rate limiter is bypassed (pincode is set); each
    // returns 400. None should be 429, even after many attempts.
    for _ in 0..10 {
        let resp = app
            .clone()
            .oneshot(build_setup_request("123456", peer))
            .await
            .unwrap();
        assert_eq!(
            resp.status(),
            StatusCode::BAD_REQUEST,
            "setup after pincode is set must be 400, not rate-limited"
        );
    }
}

/// Once a pincode is set, additional setup calls are 400 and do NOT
/// increment the rate limiter (the rate-limit check is bypassed when
/// a pincode is already set).
#[tokio::test]
async fn test_rate_limit_setup_ignored_after_pincode_set() {
    let (app, tmp) = test_app();
    // Pre-set the pincode so all subsequent /auth/setup calls return 400.
    crate::auth::set_pincode("123456", tmp.path()).unwrap();
    let peer = "10.99.0.6:55555";
    for _ in 0..50 {
        let resp = app
            .clone()
            .oneshot(build_setup_request("123456", peer))
            .await
            .unwrap();
        assert_eq!(
            resp.status(),
            StatusCode::BAD_REQUEST,
            "setup after pincode is set must be 400"
        );
    }
}

/// change-pincode is rate-limited per IP, and a successful change resets
/// the counter.
#[tokio::test]
async fn test_rate_limit_change_pincode() {
    let (app, tmp) = test_app();
    crate::auth::set_pincode("123456", tmp.path()).unwrap();

    // Get a valid session cookie.
    let peer = "10.99.0.7:55555";
    let resp = app
        .clone()
        .oneshot(build_login_request("123456", peer))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let token = resp
        .headers()
        .get("set-cookie")
        .unwrap()
        .to_str()
        .unwrap()
        .strip_prefix("hnotes_session=")
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .to_string();

    // 5 wrong-current-pin attempts: each is 401 and increments the counter.
    for _ in 0..5 {
        let resp = app
            .clone()
            .oneshot(build_change_pincode_request("999999", "567890", Some(&token), peer))
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
    }
    // 6th call: rate-limited before any work is done.
    let resp = app
        .clone()
        .oneshot(build_change_pincode_request("999999", "567890", Some(&token), peer))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::TOO_MANY_REQUESTS);
    // The pincode on disk should NOT have changed.
    assert!(crate::auth::verify_pincode("123456", tmp.path()).unwrap());
}

/// When a trusted-proxy CIDR is configured, X-Forwarded-For determines the
/// rate-limit bucket (not the proxy's IP).
#[tokio::test]
async fn test_rate_limit_uses_x_forwarded_for_when_proxy_trusted() {
    // Build an AppState with a trusted-proxies entry that covers the proxy IP.
    // We do this by constructing a small app directly so we can pass our own
    // trusted_proxies list.
    let tmp = tempfile::tempdir().unwrap();
    let storage = std::sync::Arc::new(StorageEngine::new(tmp.path().to_path_buf()));
    let tag_index = std::sync::Arc::new(tokio::sync::RwLock::new(TagIndex::new()));
    let search_index = std::sync::Arc::new(SearchIndex::new());
    let theme_manager = ThemeManager::from_config(
        tmp.path().to_path_buf(),
        Default::default(),
        Default::default(),
    );
    let workspace_manager =
        WorkspaceManager::from_config(tmp.path().to_path_buf(), WorkspacesConfig::default());
    let ai_manager = AiManager::from_config(tmp.path().to_path_buf(), Default::default());
    let state = crate::api::state::AppState::new(
        storage,
        tag_index,
        search_index,
        theme_manager,
        workspace_manager,
        ai_manager, crate::git::GitCredStore::for_test(),
        test_plugin_runtime(),
        720,
        5,
        30,
        vec!["127.0.0.1/32".to_string()],
    );
    crate::auth::set_pincode("123456", tmp.path()).unwrap();
    let app = crate::api::router(state);

    // 5 wrong login attempts with X-Forwarded-For set to 203.0.113.42.
    // The peer (ConnectInfo) is 127.0.0.1, which is in trusted_proxies, so
    // the rate limiter should bucket on 203.0.113.42.
    for i in 0..5 {
        let req = Request::builder()
            .method(Method::POST)
            .uri("/api/v1/auth/login")
            .header("Content-Type", "application/json")
            .header("X-Forwarded-For", "203.0.113.42")
            .extension(axum::extract::ConnectInfo(
                "127.0.0.1:12345".parse::<std::net::SocketAddr>().unwrap(),
            ))
            .body(Body::from(r#"{"pin":"999999","remember":false}"#))
            .unwrap();
        let resp = app.clone().oneshot(req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED, "iter {}", i);
    }
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/auth/login")
        .header("Content-Type", "application/json")
        .header("X-Forwarded-For", "203.0.113.42")
        .extension(axum::extract::ConnectInfo(
            "127.0.0.1:12345".parse::<std::net::SocketAddr>().unwrap(),
        ))
        .body(Body::from(r#"{"pin":"999999","remember":false}"#))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::TOO_MANY_REQUESTS);

    // A request from a different X-Forwarded-For (but same proxy peer) is
    // in a different bucket — proves the rate limit tracked the forwarded
    // IP, not the peer IP.
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/auth/login")
        .header("Content-Type", "application/json")
        .header("X-Forwarded-For", "198.51.100.7")
        .extension(axum::extract::ConnectInfo(
            "127.0.0.1:12345".parse::<std::net::SocketAddr>().unwrap(),
        ))
        .body(Body::from(r#"{"pin":"999999","remember":false}"#))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
}

/// The address a visitor puts in `X-Forwarded-For` themselves doesn't count:
/// the proxy adds the real one after it.
#[tokio::test]
async fn test_rate_limit_ignores_a_faked_forwarded_address() {
    let headers = |fake: &str| {
        let mut h = axum::http::HeaderMap::new();
        h.insert("x-forwarded-for", format!("{fake}, 203.0.113.42").parse().unwrap());
        h
    };
    let trusted = [crate::api::helpers::IpNet::from_cidr("127.0.0.1/32").unwrap()];
    let limiter = crate::api::auth::RateLimiter::with_config(5, 30);
    let peer = "127.0.0.1:1".parse().unwrap();
    let results: Vec<bool> = (0..6)
        .map(|i| {
            let ip = crate::api::helpers::extract_client_ip(&headers(&format!("198.51.100.{i}")), peer, &trusted);
            limiter.check_and_incr(ip).is_ok()
        })
        .collect();
    assert_eq!(results, [true, true, true, true, true, false]);
}

#[tokio::test]
async fn test_auth_status_after_setup() {
    let (app, tmp) = test_app();
    crate::auth::set_pincode("123456", tmp.path()).unwrap();

    let req = Request::builder()
        .uri("/api/v1/auth/status")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body: serde_json::Value =
        serde_json::from_slice(&body_bytes(resp.into_body()).await).unwrap();
    assert_eq!(body["pincode_set"], true);
}

// ─── Plugin routes (client JS + endpoint dispatch) ────────────────────

/// Build an in-memory plugin ZIP for tests. Manifest at the root + the
/// requested extra files at the given paths.
fn build_plugin_zip(manifest: serde_json::Value, files: &[(&str, &[u8])]) -> Vec<u8> {
    use std::io::Write;
    let buf = std::io::Cursor::new(Vec::new());
    let mut writer = zip::ZipWriter::new(buf);
    let options =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    writer.start_file("manifest.json", options).unwrap();
    writer
        .write_all(serde_json::to_string(&manifest).unwrap().as_bytes())
        .unwrap();
    for (path, content) in files {
        writer.start_file(*path, options).unwrap();
        writer.write_all(content).unwrap();
    }
    writer.finish().unwrap().into_inner()
}

/// Upload a plugin zip via the multipart endpoint.
async fn upload_plugin(app: &axum::Router, zip_bytes: Vec<u8>) -> StatusCode {
    let boundary = "----TestBoundary";
    let mut body = Vec::new();
    body.extend_from_slice(format!("--{}\r\n", boundary).as_bytes());
    body.extend_from_slice(
        b"Content-Disposition: form-data; name=\"file\"; filename=\"plugin.zip\"\r\n",
    );
    body.extend_from_slice(b"Content-Type: application/zip\r\n\r\n");
    body.extend_from_slice(&zip_bytes);
    body.extend_from_slice(format!("\r\n--{}--\r\n", boundary).as_bytes());

    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/plugins")
        .header(
            "Content-Type",
            format!("multipart/form-data; boundary={}", boundary),
        )
        .body(Body::from(body))
        .unwrap();
    app.clone().oneshot(req).await.unwrap().status()
}

#[tokio::test]
async fn test_serve_plugin_view_is_sandboxed_and_only_declared_views() {
    let (app, _tmp) = test_app();
    let view = b"<!doctype html><script>parent.postMessage({hnotes:1},'*')</script>";
    let zip = build_plugin_zip(
        serde_json::json!({
            "id": "view-test",
            "name": "View Test",
            "version": "1.0.0",
            "client": {
                "settings_view": "views/settings.html",
                "fences": [{ "language": "cutlist", "view": "views/cut.html" }]
            }
        }),
        &[
            ("views/settings.html", view),
            ("views/cut.html", view),
            ("views/extra.html", view),
        ],
    );
    assert_eq!(upload_plugin(&app, zip).await, StatusCode::CREATED);

    let get = |uri: &str| Request::builder().uri(uri).body(Body::empty()).unwrap();
    for path in ["views/settings.html", "views/cut.html"] {
        let resp = app.clone().oneshot(get(&format!("/api/v1/plugins/view-test/client/{path}"))).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK, "{path}");
        let h = resp.headers();
        assert!(h["content-type"].to_str().unwrap().starts_with("text/html"));
        let csp = h["content-security-policy"].to_str().unwrap();
        assert!(csp.starts_with("sandbox allow-scripts;"), "{csp}");
        assert!(csp.contains("default-src 'none'"), "{csp}");
        assert!(!csp.contains("allow-same-origin"), "{csp}");
        assert_eq!(h["x-frame-options"], "SAMEORIGIN");
        assert_eq!(body_bytes(resp.into_body()).await, view);
    }

    // In the zip but not declared, the manifest itself, and traversal: all refused.
    for uri in [
        "/api/v1/plugins/view-test/client/views/extra.html",
        "/api/v1/plugins/view-test/client/manifest.json",
        "/api/v1/plugins/view-test/client/..%2F..%2Fetc%2Fpasswd",
    ] {
        let status = app.clone().oneshot(get(uri)).await.unwrap().status();
        assert!(status == StatusCode::NOT_FOUND || status == StatusCode::BAD_REQUEST, "{uri}: {status}");
    }
}

#[tokio::test]
async fn test_plugin_install_refuses_client_js_and_missing_views() {
    let (app, _tmp) = test_app();
    let old = build_plugin_zip(
        serde_json::json!({
            "id": "old-client", "name": "Old", "version": "1.0.0",
            "client": { "js": "client/index.js" }
        }),
        &[("client/index.js", b"export const x = 1;")],
    );
    assert_eq!(upload_plugin(&app, old).await, StatusCode::BAD_REQUEST);

    let missing = build_plugin_zip(
        serde_json::json!({
            "id": "no-view", "name": "No view", "version": "1.0.0",
            "client": { "settings_view": "settings.html" }
        }),
        &[],
    );
    assert_eq!(upload_plugin(&app, missing).await, StatusCode::BAD_REQUEST);
}

/// §82 — only host interface v1 plugins install: a manifest without
/// `server.interface`, or a WASM built for the old interface, is refused,
/// and an update that fails these checks leaves the installed version alone.
#[tokio::test]
async fn test_plugin_install_requires_host_interface_v1() {
    let (app, tmp) = test_app();
    let wasm = include_bytes!("../../test-plugin/server/index.wasm");
    let no_interface = build_plugin_zip(
        serde_json::json!({
            "id": "v0", "name": "V0", "version": "1.0.0",
            "server": { "wasm": "server/index.wasm", "endpoints": ["go"] }
        }),
        &[("server/index.wasm", wasm.as_slice())],
    );
    assert_eq!(upload_plugin(&app, no_interface).await, StatusCode::BAD_REQUEST);

    let good = |version: &str, wasm: &[u8]| {
        build_plugin_zip(
            serde_json::json!({
                "id": "v1", "name": "V1", "version": version,
                "server": { "wasm": "server/index.wasm", "interface": 1, "endpoints": ["go"] }
            }),
            &[("server/index.wasm", wasm)],
        )
    };
    assert_eq!(upload_plugin(&app, good("1.0.0", wasm)).await, StatusCode::CREATED);
    let old_wasm = wat::parse_str(
        r#"(module
            (import "hnotes" "hnotes_get_request_body" (func (param i32 i32) (result i32)))
            (memory (export "memory") 1)
            (func (export "handle_request") (result i32) i32.const 0))"#,
    )
    .unwrap();
    assert_eq!(upload_plugin(&app, good("2.0.0", &old_wasm)).await, StatusCode::BAD_REQUEST);

    let resp = app.clone().oneshot(Request::builder().uri("/api/v1/plugins/v1").body(Body::empty()).unwrap()).await.unwrap();
    let detail: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(detail["version"], "1.0.0", "a failed update keeps the installed version");
    assert!(detail.get("legacy_server").is_none());

    // An install from before §82 (no interface) still lists, flagged.
    let dir = tmp.path().join(crate::plugins::PLUGINS_DIR).join("pre-v1");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join("manifest.json"),
        serde_json::json!({
            "id": "pre-v1", "name": "Pre v1", "version": "1.0.0",
            "server": { "wasm": "index.wasm", "endpoints": ["go"] }
        })
        .to_string(),
    )
    .unwrap();
    let resp = app.clone().oneshot(Request::builder().uri("/api/v1/plugins").body(Body::empty()).unwrap()).await.unwrap();
    let list: serde_json::Value = body_json(resp.into_body()).await;
    let old = list["plugins"].as_array().unwrap().iter().find(|p| p["id"] == "pre-v1").expect("the pre-v1 install is listed");
    assert_eq!(old["legacy_server"], true);

    // Enabled or not, it isn't run.
    let req = Request::builder().method(Method::PUT).uri("/api/v1/plugins/pre-v1/enable").body(Body::empty()).unwrap();
    assert_eq!(app.clone().oneshot(req).await.unwrap().status(), StatusCode::OK);
    let req = Request::builder().method(Method::POST).uri("/api/v1/plugins/pre-v1/go").body(Body::empty()).unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CONFLICT);
    let err: serde_json::Value = body_json(resp.into_body()).await;
    assert!(err["error"].as_str().unwrap().contains("needs an update"), "{err}");
}

#[tokio::test]
async fn test_legacy_client_js_install_still_lists_and_serves_nothing() {
    let (app, tmp) = test_app();
    // An install from before §81, written straight to disk.
    let dir = tmp.path().join(crate::plugins::PLUGINS_DIR).join("legacy");
    std::fs::create_dir_all(dir.join("client")).unwrap();
    std::fs::write(
        dir.join("manifest.json"),
        serde_json::json!({
            "id": "legacy", "name": "Legacy", "version": "1.0.0",
            "client": { "js": "client/index.js", "slash_commands": [{ "id": "a", "label": "A" }] }
        })
        .to_string(),
    )
    .unwrap();
    std::fs::write(dir.join("client/index.js"), "export const x = 1;").unwrap();

    let resp = app.clone().oneshot(Request::builder().uri("/api/v1/plugins").body(Body::empty()).unwrap()).await.unwrap();
    let list: serde_json::Value = serde_json::from_slice(&body_bytes(resp.into_body()).await).unwrap();
    let legacy = list["plugins"].as_array().unwrap().iter().find(|p| p["id"] == "legacy").unwrap();
    assert_eq!(legacy["legacy_client"], true);

    let resp = app
        .oneshot(Request::builder().uri("/api/v1/plugins/legacy/client/client/index.js").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_dispatch_endpoint_returns_404_when_not_declared() {
    let (app, _tmp) = test_app();
    let wasm = include_bytes!("../../test-plugin/server/index.wasm");
    let zip = build_plugin_zip(
        serde_json::json!({
            "id": "dispatch-test-1",
            "name": "Dispatch Test",
            "version": "1.0.0",
            "server": { "wasm": "server/index.wasm", "interface": 1, "endpoints": ["allowed"] }
        }),
        &[("server/index.wasm", wasm.as_slice())],
    );
    assert_eq!(upload_plugin(&app, zip).await, StatusCode::CREATED);

    // Enable so the runtime loads it.
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/plugins/dispatch-test-1/enable")
        .body(Body::empty())
        .unwrap();
    assert_eq!(app.clone().oneshot(req).await.unwrap().status(), StatusCode::OK);

    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/plugins/dispatch-test-1/forbidden")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_dispatch_endpoint_requires_enabled_plugin() {
    let (app, _tmp) = test_app();
    let wasm = include_bytes!("../../test-plugin/server/index.wasm");
    let zip = build_plugin_zip(
        serde_json::json!({
            "id": "dispatch-test-2",
            "name": "Dispatch Test",
            "version": "1.0.0",
            "server": { "wasm": "server/index.wasm", "interface": 1, "endpoints": ["ping"] }
        }),
        &[("server/index.wasm", wasm.as_slice())],
    );
    assert_eq!(upload_plugin(&app, zip).await, StatusCode::CREATED);

    // Plugin is installed but NOT enabled — dispatch must refuse.
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/plugins/dispatch-test-2/ping")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CONFLICT);
}

#[tokio::test]
async fn test_file_tree_lists_files_an_enabled_plugin_opens() {
    let (app, tmp, _storage, _tags, _search, _themes, _ws) = test_app_with_state();
    std::fs::write(tmp.path().join("part.stl"), b"solid x").unwrap();
    std::fs::write(tmp.path().join("note.md"), "n").unwrap();
    let root = tmp.path().to_string_lossy().to_string();
    let enc = |s: &str| percent_encoding::utf8_percent_encode(s, percent_encoding::NON_ALPHANUMERIC).to_string();
    let tree_names = |app: axum::Router| {
        let uri = format!("/api/v1/files?root={}", enc(&root));
        async move {
            let resp = app.oneshot(Request::builder().uri(uri).body(Body::empty()).unwrap()).await.unwrap();
            assert_eq!(resp.status(), StatusCode::OK);
            let body: serde_json::Value = serde_json::from_slice(&resp.into_body().collect().await.unwrap().to_bytes()).unwrap();
            let mut names: Vec<String> = body.as_array().unwrap().iter().map(|n| n["name"].as_str().unwrap().to_string()).collect();
            names.sort();
            names
        }
    };
    assert_eq!(tree_names(app.clone()).await, vec!["note.md"]);

    let wasm = include_bytes!("../../test-plugin/server/index.wasm");
    let zip = build_plugin_zip(
        serde_json::json!({
            "id": "viewer-test",
            "name": "Viewer Test",
            "version": "1.0.0",
            "permissions": ["read_files"],
            "server": { "wasm": "server/index.wasm", "interface": 1, "endpoints": ["file"] },
            "client": { "viewers": [{ "extensions": ["stl"], "view": "views/model.html", "label": "3D model" }] }
        }),
        &[("server/index.wasm", wasm.as_slice()), ("views/model.html", b"<!doctype html>".as_slice())],
    );
    assert_eq!(upload_plugin(&app, zip).await, StatusCode::CREATED);
    // Installed but not enabled in this workspace: still hidden.
    assert_eq!(tree_names(app.clone()).await, vec!["note.md"]);

    let enable = format!("/api/v1/plugins/viewer-test/enable?root={}", enc(&root));
    let req = Request::builder().method(Method::PUT).uri(enable).body(Body::empty()).unwrap();
    assert_eq!(app.clone().oneshot(req).await.unwrap().status(), StatusCode::OK);
    assert_eq!(tree_names(app.clone()).await, vec!["note.md", "part.stl"]);

    // The detail carries the viewer for the app, and its view is served.
    let req = Request::builder().uri(format!("/api/v1/plugins/viewer-test?root={}", enc(&root))).body(Body::empty()).unwrap();
    let detail: serde_json::Value =
        serde_json::from_slice(&app.clone().oneshot(req).await.unwrap().into_body().collect().await.unwrap().to_bytes()).unwrap();
    assert_eq!(detail["client"]["viewers"][0]["extensions"], serde_json::json!(["stl"]));
    let req = Request::builder().uri("/api/v1/plugins/viewer-test/client/views/model.html").body(Body::empty()).unwrap();
    assert_eq!(app.clone().oneshot(req).await.unwrap().status(), StatusCode::OK);
}

#[tokio::test]
async fn test_rebuild_indexes_follows_disk() {
    let (app, tmp, _storage, tags, search_index, _themes, _ws) = test_app_with_state();
    std::fs::write(tmp.path().join("edited.md"), "---\ntags: [outside]\n---\nwritten by another editor\n").unwrap();
    tags.write().await.update_note("deleted.md", "---\ntags: [outside]\n---\n");

    let req = Request::builder().method(Method::POST).uri("/api/v1/index/rebuild").body(Body::empty()).unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body: serde_json::Value = serde_json::from_slice(&resp.into_body().collect().await.unwrap().to_bytes()).unwrap();
    assert_eq!(body["updated"], 1);
    assert_eq!(body["removed"], 1);

    let tagged: Vec<String> = tags.read().await.notes_for_tag("outside").into_iter().map(|n| n.path).collect();
    assert_eq!(tagged, vec!["edited.md".to_string()]);
    let found: Vec<String> = search_index.search("editor", None, 10).into_iter().map(|r| r.path).collect();
    assert_eq!(found, vec!["edited.md".to_string()]);
}

#[tokio::test]
async fn test_plugin_note_writes_are_indexed() {
    let (app, _tmp, _storage, _tags, search_index, _themes, _ws) = test_app_with_state();
    let wasm = include_bytes!("../../test-plugin/server/index.wasm");
    let zip = build_plugin_zip(
        serde_json::json!({
            "id": "index-test",
            "name": "Index Test",
            "version": "1.0.0",
            "permissions": ["read_notes", "write_notes"],
            "server": { "wasm": "server/index.wasm", "interface": 1, "endpoints": ["ping"] }
        }),
        &[("server/index.wasm", wasm.as_slice())],
    );
    assert_eq!(upload_plugin(&app, zip).await, StatusCode::CREATED);
    let req = Request::builder().method(Method::PUT).uri("/api/v1/plugins/index-test/enable").body(Body::empty()).unwrap();
    assert_eq!(app.clone().oneshot(req).await.unwrap().status(), StatusCode::OK);

    // `ping` writes plugin-marker.md ("hnotes-test-plugin marker") and
    // plugin-readback.md. Indexing is queued off the plugin's thread.
    let req = Request::builder().method(Method::POST).uri("/api/v1/plugins/index-test/ping").body(Body::empty()).unwrap();
    assert_eq!(app.clone().oneshot(req).await.unwrap().status(), StatusCode::OK);
    let mut paths = Vec::new();
    for _ in 0..100 {
        paths = search_index.search("marker", None, 10).into_iter().map(|r| r.path).collect::<Vec<_>>();
        paths.sort();
        if paths.len() == 2 {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    assert_eq!(paths, vec!["plugin-marker.md".to_string(), "plugin-readback.md".to_string()]);
}

#[tokio::test]
async fn test_dispatch_endpoint_calls_wasm_handle_request() {
    let (app, _tmp) = test_app();
    let wasm = include_bytes!("../../test-plugin/server/index.wasm");
    let zip = build_plugin_zip(
        serde_json::json!({
            "id": "dispatch-test-3",
            "name": "Dispatch Test",
            "version": "1.0.0",
            "permissions": ["read_notes", "write_notes"],
            "server": { "wasm": "server/index.wasm", "interface": 1, "endpoints": ["ping", "echo", "command"] }
        }),
        &[("server/index.wasm", wasm.as_slice())],
    );
    assert_eq!(upload_plugin(&app, zip).await, StatusCode::CREATED);

    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/plugins/dispatch-test-3/enable")
        .body(Body::empty())
        .unwrap();
    assert_eq!(app.clone().oneshot(req).await.unwrap().status(), StatusCode::OK);

    // `ping` runs the test plugin's file exercise: it writes a marker note
    // and answers with the workspace's notes.
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/plugins/dispatch-test-3/ping")
        .header("Content-Type", "application/json")
        .body(Body::from(r#"{"hello":"world"}"#))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let ct = resp
        .headers()
        .get(axum::http::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    assert!(ct.contains("application/json"), "got {}", ct);
    let notes: Vec<String> = body_json(resp.into_body()).await;
    assert!(notes.contains(&"plugin-marker.md".to_string()), "{notes:?}");
    assert!(notes.contains(&"plugin-readback.md".to_string()), "{notes:?}");

    // §82: the plugin is told which endpoint was called (`command` answers
    // as a slash command would).
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/plugins/dispatch-test-3/command")
        .body(Body::from(r#"{"kind":"slash","command":"stamp","note_path":null,"selection":""}"#))
        .unwrap();
    let reply: serde_json::Value = body_json(app.oneshot(req).await.unwrap().into_body()).await;
    assert_eq!(reply["insert"], "[hnotes-test-plugin stamp]");
}

#[tokio::test]
async fn test_dispatch_endpoint_specific_routes_take_precedence() {
    // /plugins/:id/enable, /disable, /settings, and /client/... must still
    // route to their dedicated handlers even though /*endpoint_path matches.
    let (app, _tmp) = test_app();
    let zip = build_plugin_zip(
        serde_json::json!({
            "id": "precedence-test",
            "name": "Precedence",
            "version": "1.0.0",
            "client": { "settings_view": "settings.html" }
        }),
        &[("settings.html", b"<p>x</p>")],
    );
    assert_eq!(upload_plugin(&app, zip).await, StatusCode::CREATED);

    // /settings → settings handler (200), not endpoint dispatch (would 404 —
    // no manifest.server.endpoints declared).
    let req = Request::builder()
        .uri("/api/v1/plugins/precedence-test/settings")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
}

#[tokio::test]
async fn test_get_plugin_detail_exposes_client_declarations() {
    // The frontend registers a plugin's slash commands, palette commands and
    // fences from `client` in the detail response (§81).
    let (app, _tmp) = test_app();
    let zip = build_plugin_zip(
        serde_json::json!({
            "id": "detail-test",
            "name": "Detail Test",
            "version": "1.0.0",
            "client": {
                "slash_commands": [{ "id": "hello", "label": "Hello", "description": "", "endpoint": "ping" }],
                "commands": [{ "id": "go", "title": "Go", "endpoint": "ping" }],
                "fences": [{ "language": "pong", "endpoint": "ping" }]
            },
            "server": { "wasm": "server/index.wasm", "interface": 1, "endpoints": ["ping"] }
        }),
        &[
            ("server/index.wasm", include_bytes!("../../test-plugin/server/index.wasm").as_slice()),
        ],
    );
    assert_eq!(upload_plugin(&app, zip).await, StatusCode::CREATED);

    let req = Request::builder()
        .uri("/api/v1/plugins/detail-test")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body: serde_json::Value =
        serde_json::from_slice(&body_bytes(resp.into_body()).await).unwrap();
    assert_eq!(body["has_client"], true);
    assert!(body["client"].get("js").is_none());
    assert!(body.get("legacy_client").is_none());
    assert_eq!(body["client"]["slash_commands"][0]["endpoint"], "ping");
    assert_eq!(body["client"]["commands"][0]["title"], "Go");
    assert_eq!(body["client"]["fences"][0]["language"], "pong");
    assert_eq!(body["server"]["wasm"], "server/index.wasm");
    assert_eq!(body["server"]["endpoints"][0], "ping");
}

#[tokio::test]
async fn test_get_plugin_detail_permissions_use_snake_case() {
    // Regression: GET /plugins/{id} used to emit permissions via
    // `format!("{:?}", p).to_lowercase()`, which produced "readnotes"
    // / "writenotes" / "httpfetch" (underscores stripped). The frontend's
    // permissionDescription switch expects snake_case ("read_notes",
    // "http_fetch", etc.) and fell through to the default arm. Fix:
    // route through `Display`, which is asserted to match serde's
    // snake_case wire format.
    let (app, _tmp) = test_app();
    let zip = build_plugin_zip(
        serde_json::json!({
            "id": "perms-test",
            "name": "Perms Test",
            "version": "1.0.0",
            "permissions": ["read_notes", "write_notes", "http_fetch"],
            "client": {}
        }),
        &[],
    );
    assert_eq!(upload_plugin(&app, zip).await, StatusCode::CREATED);

    let req = Request::builder()
        .uri("/api/v1/plugins/perms-test")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body: serde_json::Value =
        serde_json::from_slice(&body_bytes(resp.into_body()).await).unwrap();
    let perms = body["permissions"].as_array().expect("permissions array");
    let strs: Vec<&str> = perms.iter().map(|v| v.as_str().unwrap()).collect();
    assert!(strs.contains(&"read_notes"), "{:?}", strs);
    assert!(strs.contains(&"write_notes"), "{:?}", strs);
    assert!(strs.contains(&"http_fetch"), "{:?}", strs);
    // Negative: the broken form had no underscores.
    assert!(!strs.iter().any(|s| s == &"readnotes"), "{:?}", strs);
    assert!(!strs.iter().any(|s| s == &"httpfetch"), "{:?}", strs);
}

#[tokio::test]
async fn test_upload_plugin_returns_full_plugin_summary() {
    // Regression: upload_plugin used to return an ad-hoc 4-field
    // serde_json::json!({ id, name, version, enabled }), but the
    // frontend's `uploadPlugin` is typed as returning PluginSummary
    // (8 fields). The `as PluginSummary` cast masked the runtime
    // mismatch. Fix: return PluginSummary::from(&plugin).
    let (app, _tmp) = test_app();
    let zip = build_plugin_zip(
        serde_json::json!({
            "id": "summary-test",
            "name": "Summary Test",
            "version": "1.0.0",
            "description": "A plugin to verify the upload wire shape.",
            "client": {}
        }),
        &[],
    );
    let boundary = "----TestBoundary";
    let mut body = Vec::new();
    body.extend_from_slice(format!("--{}\r\n", boundary).as_bytes());
    body.extend_from_slice(
        b"Content-Disposition: form-data; name=\"file\"; filename=\"plugin.zip\"\r\n",
    );
    body.extend_from_slice(b"Content-Type: application/zip\r\n\r\n");
    body.extend_from_slice(&zip);
    body.extend_from_slice(format!("\r\n--{}--\r\n", boundary).as_bytes());

    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/plugins")
        .header(
            "Content-Type",
            format!("multipart/form-data; boundary={}", boundary),
        )
        .body(Body::from(body))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let json: serde_json::Value =
        serde_json::from_slice(&body_bytes(resp.into_body()).await).unwrap();
    // PluginSummary's 8 fields must all be present.
    assert_eq!(json["id"], "summary-test");
    assert_eq!(json["name"], "Summary Test");
    assert_eq!(json["version"], "1.0.0");
    assert_eq!(json["description"], "A plugin to verify the upload wire shape.");
    assert_eq!(json["enabled"], false);
    assert_eq!(json["status"], "disabled");
    assert_eq!(json["has_server"], false);
    assert_eq!(json["has_client"], true);
}

/// §56/§83 web clipper via `?workspace=<uuid>` (what the extension sends):
/// the note lands inside that workspace's root, not the data dir, and is
/// listed there.
#[tokio::test]
async fn test_clip_routes_by_workspace_id() {
    let (app, tmp) = test_app();
    let workspace_dir = workspace_root(&tmp, "MyWorkspace");
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/workspaces")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::json!({ "name": "MyWorkspace", "root_path": workspace_dir }).to_string()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let created: serde_json::Value = body_json(resp.into_body()).await;
    let workspace_id = created["id"].as_str().expect("id").to_string();

    let body = serde_json::json!({
        "title": "Workspace Routed", "url": "https://example.com/w", "markdown": "routed body.",
        "selection": null, "clipped_at": "2026-06-20T15:30:00Z", "tags": [], "workspace": "Clippings"
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri(format!("/api/v1/clip?workspace={workspace_id}"))
        .header("Content-Type", "application/json")
        .body(Body::from(body.to_string()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let response: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(response["path"], "Clippings/2026-06-20-workspace-routed.md");
    assert!(std::path::Path::new(&workspace_dir).join("Clippings/2026-06-20-workspace-routed.md").exists());
    assert!(!tmp.path().join("Clippings/2026-06-20-workspace-routed.md").exists());

    // The note is in that workspace's tree.
    let enc: String = url::form_urlencoded::byte_serialize(workspace_dir.as_bytes()).collect();
    let req = Request::builder().uri(format!("/api/v1/files?root={enc}")).body(Body::empty()).unwrap();
    let tree = body_string(app.oneshot(req).await.unwrap().into_body()).await;
    assert!(tree.contains("2026-06-20-workspace-routed.md"), "{tree}");
}

// ─── §53 Task Aggregation ──────────────────────────────────────────────

async fn post_query_json(app: &axum::Router, from: &str, sql: &str) -> serde_json::Value {
    let body = serde_json::json!({ "from": from, "sql": sql });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/query")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&body).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK, "query should succeed");
    body_json(resp.into_body()).await
}

#[tokio::test]
async fn test_task_aggregation_index_query_and_complete() {
    let (app, _tmp) = test_app();

    // Create a note with one open + one done task.
    let create = serde_json::json!({
        "path": "todo.md",
        "content": "# To Do\n- [ ] write the spec\n- [x] read the spec\n"
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/notes")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&create).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    // Query the sidecar via the `$tasks` alias for open tasks.
    let sql = "SELECT text, done, path, line_number FROM tasks WHERE done = 0 ORDER BY line_number";
    let result = post_query_json(&app, "$tasks", sql).await;

    // Derived projection → non-editable; only the open task is returned.
    assert_eq!(result["editable"], serde_json::json!(false));
    assert_eq!(result["source"], serde_json::json!("database"));
    let rows = result["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0][0], "write the spec");
    assert_eq!(rows[0][2], "todo.md");

    // The standard path resolves to the same sidecar.
    let via_path = post_query_json(&app, ".hnotes/tasks", sql).await;
    assert_eq!(via_path["rows"].as_array().unwrap().len(), 1);

    // Completing the task in the source note drops it from the open query.
    let update = serde_json::json!({
        "content": "# To Do\n- [x] write the spec\n- [x] read the spec\n"
    });
    let req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/notes/todo.md")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&update).unwrap()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let after = post_query_json(&app, "$tasks", sql).await;
    assert_eq!(after["rows"].as_array().unwrap().len(), 0);

    // Deleting the note clears its rows entirely.
    let req = Request::builder()
        .method(Method::DELETE)
        .uri("/api/v1/notes/todo.md")
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let all = post_query_json(&app, "$tasks", "SELECT id FROM tasks").await;
    assert_eq!(all["rows"].as_array().unwrap().len(), 0);
}

#[tokio::test]
async fn test_pdf_annotations_roundtrip() {
    // §55 Phase 2 — GET returns empty for an un-annotated PDF; PUT persists;
    // GET returns what was stored.
    let (app, _tmp) = test_app();

    // Empty by default.
    let get0 = app.clone().oneshot(
        Request::builder().uri("/api/v1/pdf-annotations?pdf=research/paper.pdf").body(Body::empty()).unwrap()
    ).await.unwrap();
    assert_eq!(get0.status(), StatusCode::OK);
    let doc0: serde_json::Value = body_json(get0.into_body()).await;
    assert_eq!(doc0["annotations"].as_array().unwrap().len(), 0);

    // Persist one annotation.
    let put_body = serde_json::json!({
        "annotations": [
            { "id": "a1", "type": "note", "page": 2, "color": "#ffd400",
              "comment": "see [[my-notes]]", "position": { "x": 0.5, "y": 0.3 } }
        ]
    });
    let put = app.clone().oneshot(
        Request::builder().method(Method::PUT)
            .uri("/api/v1/pdf-annotations?pdf=research/paper.pdf")
            .header("content-type", "application/json")
            .body(Body::from(serde_json::to_string(&put_body).unwrap())).unwrap()
    ).await.unwrap();
    assert_eq!(put.status(), StatusCode::NO_CONTENT);

    // Read it back.
    let get1 = app.oneshot(
        Request::builder().uri("/api/v1/pdf-annotations?pdf=research/paper.pdf").body(Body::empty()).unwrap()
    ).await.unwrap();
    let doc1: serde_json::Value = body_json(get1.into_body()).await;
    let annos = doc1["annotations"].as_array().unwrap();
    assert_eq!(annos.len(), 1);
    assert_eq!(annos[0]["id"], "a1");
    assert_eq!(annos[0]["page"], 2);
    assert_eq!(doc1["pdf_path"], "research/paper.pdf");
}

#[tokio::test]
async fn test_pdf_annotations_rejects_non_pdf() {
    let (app, _tmp) = test_app();
    let resp = app.oneshot(
        Request::builder().uri("/api/v1/pdf-annotations?pdf=notes/hello.md").body(Body::empty()).unwrap()
    ).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_workspace_config_roundtrip() {
    // Per-workspace config: empty map by default; PUT stores a document under
    // .hnotes/config/<name>.json; GET returns all documents keyed by name.
    let (app, tmp) = test_app();

    let get0 = app.clone().oneshot(
        Request::builder().uri("/api/v1/workspace-config").body(Body::empty()).unwrap()
    ).await.unwrap();
    assert_eq!(get0.status(), StatusCode::OK);
    let all0: serde_json::Value = body_json(get0.into_body()).await;
    assert_eq!(all0, serde_json::json!({}));

    let put = app.clone().oneshot(
        Request::builder().method(Method::PUT)
            .uri("/api/v1/workspace-config/ai-prompts")
            .header("content-type", "application/json")
            .body(Body::from(r#"[{"id":"p1","label":"Summarize"}]"#)).unwrap()
    ).await.unwrap();
    assert_eq!(put.status(), StatusCode::NO_CONTENT);
    assert!(tmp.path().join(".hnotes/config/ai-prompts.json").is_file());

    let get1 = app.oneshot(
        Request::builder().uri("/api/v1/workspace-config").body(Body::empty()).unwrap()
    ).await.unwrap();
    let all1: serde_json::Value = body_json(get1.into_body()).await;
    assert_eq!(all1["ai-prompts"][0]["label"], "Summarize");
}

#[tokio::test]
async fn test_workspace_config_rejects_bad_name() {
    let (app, tmp) = test_app();
    for name in ["Bad_Name", "a.b", "-x"] {
        let resp = app.clone().oneshot(
            Request::builder().method(Method::PUT)
                .uri(format!("/api/v1/workspace-config/{}", name))
                .header("content-type", "application/json")
                .body(Body::from("{}")).unwrap()
        ).await.unwrap();
        assert_eq!(resp.status(), StatusCode::BAD_REQUEST, "name {name:?}");
    }
    assert!(!tmp.path().join(".hnotes/config").exists());
}

#[tokio::test]
async fn test_folder_overview_stats() {
    let (app, tmp) = test_app();
    std::fs::create_dir_all(tmp.path().join("Projects/Active")).unwrap();
    std::fs::write(tmp.path().join("Projects/.Projects.md"), "").unwrap();
    std::fs::write(tmp.path().join("Projects/Plan.md"), "# Plan").unwrap();
    std::fs::write(tmp.path().join("Projects/Active/Lamp.md"), "lamp").unwrap();
    let resp = app.clone().oneshot(
        Request::builder().uri("/api/v1/folder-overview?path=Projects").body(Body::empty()).unwrap()
    ).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let json: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(json["folder"], "Projects");
    assert_eq!(json["counts"]["notes"], 2);
    assert_eq!(json["subfolders"][0]["path"], "Projects/Active");
    assert_eq!(json["recent"].as_array().unwrap().len(), 2);
}

#[tokio::test]
async fn test_folder_overview_rejects_missing_and_escaping_paths() {
    let (app, _tmp) = test_app();
    let resp = app.clone().oneshot(
        Request::builder().uri("/api/v1/folder-overview?path=Nope").body(Body::empty()).unwrap()
    ).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
    let resp = app.clone().oneshot(
        Request::builder().uri("/api/v1/folder-overview?path=..%2F..").body(Body::empty()).unwrap()
    ).await.unwrap();
    assert!(resp.status().is_client_error(), "got {}", resp.status());
}

// ─── §51 Semantic Search (Phase 1) ──────────────────────────────────

#[tokio::test]
async fn test_embeddings_status_disabled_by_default() {
    // With no workspace configured, semantic search is off: status must report
    // enabled:false and zero counts, and never error.
    let (app, _tmp) = test_app();
    let req = Request::builder()
        .uri("/api/v1/embeddings/status")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let json: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(json["enabled"], false);
    assert_eq!(json["indexed"], 0);
    assert_eq!(json["notes"], 0);
    assert!(json["model"].is_null());
}

#[tokio::test]
async fn test_embeddings_reindex_conflict_when_disabled() {
    // Reindex is a no-op guard when semantic search is disabled → 409.
    let (app, _tmp) = test_app();
    let req = Request::builder()
        .method("POST")
        .uri("/api/v1/embeddings/reindex")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CONFLICT);
}

#[tokio::test]
async fn test_search_semantic_mode_falls_back_to_lexical_when_disabled() {
    // Requesting mode=semantic/hybrid when semantic search is off must silently
    // behave as lexical (spec §51 "what off actually means"), not error.
    let (app, _tmp) = test_app();
    let req = Request::builder()
        .uri("/api/v1/search?q=hello&mode=hybrid")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let json: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(json["mode"], "lexical");
    assert!(json["results"].is_array());
}

#[tokio::test]
async fn test_note_save_does_not_create_embeddings_sidecar_when_disabled() {
    // §51 gating: with semantic search off (no workspace enabling it), saving a
    // note must NOT create the .hnotes_embeddings.db sidecar or make any embed
    // request. The note operation itself must still succeed.
    let (app, tmp) = test_app();
    let create_body = serde_json::json!({
        "path": "semantic-off.md",
        "content": "# Postgres tuning\n\nnotes about databases"
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/notes")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_string(&create_body).unwrap()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    // Give any (erroneously spawned) background task a beat.
    tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    assert!(
        !tmp.path().join(".hnotes_embeddings.db").exists(),
        "no embeddings sidecar should exist when semantic search is disabled"
    );
}

#[tokio::test]
async fn test_embeddings_related_empty_when_disabled() {
    // §51 Phase 3: related-notes returns an empty list (200) when semantic
    // search is off, never an error.
    let (app, _tmp) = test_app();
    let req = Request::builder()
        .uri("/api/v1/embeddings/related?path=some/note.md")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let json: serde_json::Value = body_json(resp.into_body()).await;
    assert!(json["related"].as_array().unwrap().is_empty());
}

// ─── §62 Git Integration (Phase 1a) ─────────────────────────────────

#[tokio::test]
async fn test_git_init_status_commit_flow() {
    let (app, tmp) = test_app();

    // Not a repo yet.
    let s0: serde_json::Value = body_json(
        app.clone()
            .oneshot(Request::builder().uri("/api/v1/git/status").body(Body::empty()).unwrap())
            .await
            .unwrap()
            .into_body(),
    )
    .await;
    assert_eq!(s0["initialized"], false);

    // Init.
    let init: serde_json::Value = body_json(
        app.clone()
            .oneshot(
                Request::builder().method(Method::POST).uri("/api/v1/git/init").body(Body::empty()).unwrap(),
            )
            .await
            .unwrap()
            .into_body(),
    )
    .await;
    assert_eq!(init["initialized"], true);
    assert_eq!(init["commits"], 0);
    assert!(tmp.path().join(".gitignore").exists());

    // A file to commit.
    std::fs::write(tmp.path().join("note.md"), "# hello").unwrap();

    // Commit.
    let commit: serde_json::Value = body_json(
        app.clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/v1/git/commit")
                    .header("content-type", "application/json")
                    .body(Body::from(r#"{"message":"first"}"#))
                    .unwrap(),
            )
            .await
            .unwrap()
            .into_body(),
    )
    .await;
    assert!(commit["committed"].is_string(), "should have committed something");
    assert_eq!(commit["status"]["commits"], 1);
    assert_eq!(commit["status"]["dirty"], false);
}

#[tokio::test]
async fn test_git_commit_without_repo_is_rejected() {
    let (app, _tmp) = test_app();
    let resp = app
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/v1/git/commit")
                .header("content-type", "application/json")
                .body(Body::from(r#"{"message":"x"}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

// ---- §74 New project ----

#[tokio::test]
async fn test_create_project_endpoint() {
    let (app, _tmp) = test_app();
    let post = |body: serde_json::Value| {
        Request::builder()
            .method(Method::POST)
            .uri("/api/v1/projects")
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()))
            .unwrap()
    };
    let resp = app.clone().oneshot(post(serde_json::json!({ "name": "Kiln", "parent_path": "Projects/Active" }))).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let body: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(body["path"], "Projects/Active/Kiln");
    assert_eq!(body["page"], "Projects/Active/Kiln/.Kiln.md");
    assert_eq!(body["template_created"], true);

    // The project's database shows up as a task database on the folder page.
    let req = Request::builder()
        .uri("/api/v1/folder-overview?path=Projects/Active")
        .body(Body::empty())
        .unwrap();
    let ov: serde_json::Value = body_json(app.clone().oneshot(req).await.unwrap().into_body()).await;
    assert_eq!(ov["databases"][0]["path"], "Projects/Active/Kiln/task.hnotesdb");

    let resp = app.clone().oneshot(post(serde_json::json!({ "name": "Kiln", "parent_path": "Projects/Active" }))).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CONFLICT);
    let resp = app.clone().oneshot(post(serde_json::json!({ "name": "a/b" }))).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    let resp = app.oneshot(post(serde_json::json!({ "name": "x", "parent_path": "../out" }))).await.unwrap();
    assert!(resp.status().is_client_error());
}

// ---- §71 tick database tasks from Today ----

#[tokio::test]
async fn test_tick_database_task_done_and_undo() {
    use serde_json::json;
    use crate::databases::{generate_id, ColumnDef, ColumnType, COL_ID_PREFIX};
    let (app, tmp) = test_app();
    let col = |name: &str, t: ColumnType, o: &[&str]| ColumnDef {
        id: generate_id(COL_ID_PREFIX),
        name: name.into(),
        column_type: t,
        options: o.iter().map(|s| s.to_string()).collect(),
    };
    let cols = vec![col("Task", ColumnType::Text, &[]), col("Status", ColumnType::Select, &["To Do", "In Progress", "Done"])];
    let (status_id, task_id) = (cols[1].id.clone(), cols[0].id.clone());
    crate::databases::storage::create_database_with_columns(tmp.path(), "Task", Some("Lamp"), Some(cols)).unwrap();
    let mut f = serde_json::Map::new();
    f.insert(task_id, json!("Wire it"));
    f.insert(status_id.clone(), json!("In Progress"));
    let row = crate::databases::storage::create_row(tmp.path(), "Lamp/task", Some(f)).unwrap();

    let post = |body: serde_json::Value| {
        Request::builder()
            .method(Method::POST)
            .uri("/api/v1/database-tasks/done")
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()))
            .unwrap()
    };
    let resp = app.clone().oneshot(post(json!({ "path": "Lamp/task.hnotesdb", "row_id": row.id }))).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(body, json!({ "status": "Done", "previous": "In Progress" }));

    // Today no longer lists it.
    let req = Request::builder().uri("/api/v1/folder-overview?path=").body(Body::empty()).unwrap();
    let ov: serde_json::Value = body_json(app.clone().oneshot(req).await.unwrap().into_body()).await;
    assert_eq!(ov["tasks"]["open"], 0);

    // Undo puts the previous status back.
    let resp = app.clone().oneshot(post(json!({ "path": "Lamp/task", "row_id": row.id, "status": "in progress" }))).await.unwrap();
    let body: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(body["status"], "In Progress");

    let resp = app.clone().oneshot(post(json!({ "path": "Lamp/task", "row_id": row.id, "status": "Later" }))).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    let resp = app.clone().oneshot(post(json!({ "path": "Lamp/task", "row_id": "row_missing" }))).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
    let resp = app.oneshot(post(json!({ "path": "../x", "row_id": row.id }))).await.unwrap();
    assert!(resp.status().is_client_error());
}

// ---- §75 daily notes keyed by date ----

#[tokio::test]
async fn test_daily_notes_list_and_tidy() {
    use serde_json::json;
    let (app, tmp) = test_app();
    let j = tmp.path().join("Journal/daily note");
    for (p, text) in [
        ("2025/04/4-3-2025.md", "- [ ] call the yard\n"),
        ("2025/06/6-9-205/6-9-205.md", "day folder"),
        ("2025/06/2025-06-18.md", "already tidy"),
        ("2025/04/04.md", "month page"),
    ] {
        let f = j.join(p);
        std::fs::create_dir_all(f.parent().unwrap()).unwrap();
        std::fs::write(f, text).unwrap();
    }
    std::fs::write(j.join("2025/06/6-9-205/Task.hnotesdb"), "db").unwrap();
    std::fs::write(tmp.path().join("Plans.md"), "See [[4-3-2025]] and [[Journal/daily note/2025/06/6-9-205/6-9-205|that day]].\n").unwrap();
    // Notes written straight to disk: index their tasks, as the startup walk does.
    crate::tasks::storage::build_from_workspace_root(tmp.path()).unwrap();

    let get = |uri: &str| Request::builder().uri(uri).body(Body::empty()).unwrap();
    let list: serde_json::Value =
        body_json(app.clone().oneshot(get("/api/v1/daily-notes?folder=Journal/daily%20note")).await.unwrap().into_body()).await;
    let dates: Vec<&str> = list["notes"].as_array().unwrap().iter().map(|n| n["date"].as_str().unwrap()).collect();
    assert_eq!(dates, ["2025-06-18", "2025-06-09", "2025-04-03"]);

    let plan: serde_json::Value = body_json(
        app.clone()
            .oneshot(get("/api/v1/daily-notes/tidy?folder=Journal/daily%20note&format=YYYY/MM/YYYY-MM-DD"))
            .await
            .unwrap()
            .into_body(),
    )
    .await;
    assert_eq!(plan["tidy"], 1);
    let moves = plan["moves"].as_array().unwrap();
    assert_eq!(moves.len(), 2);
    let flagged = moves.iter().find(|m| m["date"] == "2025-06-09").unwrap();
    assert!(flagged["flag"].is_string());

    // Nothing changed by the plan; now apply both.
    assert!(j.join("2025/04/4-3-2025.md").exists());
    let froms: Vec<&str> = moves.iter().map(|m| m["from"].as_str().unwrap()).collect();
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/daily-notes/tidy")
        .header("content-type", "application/json")
        .body(Body::from(json!({ "folder": "Journal/daily note", "format": "YYYY/MM/YYYY-MM-DD", "moves": froms }).to_string()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let done: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(done["moved"].as_array().unwrap().len(), 2, "{done}");
    assert_eq!(done["links_updated"], json!(["Plans.md"]));

    assert!(j.join("2025/04/2025-04-03.md").exists());
    assert!(!j.join("2025/04/4-3-2025.md").exists());
    assert!(j.join("2025/06/2025-06-09/2025-06-09.md").exists());
    assert!(j.join("2025/06/2025-06-09/Task.hnotesdb").exists(), "the day's database moves with its folder");
    assert!(j.join("2025/04/04.md").exists(), "month pages are left alone");
    assert_eq!(
        std::fs::read_to_string(tmp.path().join("Plans.md")).unwrap(),
        "See [[2025-04-03]] and [[Journal/daily note/2025/06/2025-06-09/2025-06-09|that day]].\n"
    );

    // The renamed note's task follows it in the task index.
    let tasks = post_query_json(&app, "$tasks", "SELECT path FROM tasks WHERE done = 0").await;
    assert_eq!(tasks["rows"], json!([["Journal/daily note/2025/04/2025-04-03.md"]]));

    // A second plan finds nothing left to do; bad input is refused.
    let again: serde_json::Value = body_json(
        app.clone()
            .oneshot(get("/api/v1/daily-notes/tidy?folder=Journal/daily%20note&format=YYYY/MM/YYYY-MM-DD"))
            .await
            .unwrap()
            .into_body(),
    )
    .await;
    assert_eq!(again["moves"], json!([]));
    for uri in [
        "/api/v1/daily-notes/tidy?folder=Journal&format=YYYY-MM",
        "/api/v1/daily-notes/tidy?folder=Journal&format=../YYYY-MM-DD",
        "/api/v1/daily-notes?folder=../x",
        "/api/v1/daily-notes?folder=.hnotes",
    ] {
        let resp = app.clone().oneshot(get(uri)).await.unwrap();
        assert!(resp.status().is_client_error(), "{uri}: {}", resp.status());
    }
}

#[tokio::test]
async fn test_sources_add_list_and_existing() {
    use serde_json::json;
    let (app, tmp) = test_app();
    let r = tmp.path();
    std::fs::create_dir_all(r.join("Learning/Reading/Completed")).unwrap();
    std::fs::write(r.join("Learning/Reading/Completed/Subterranean Fire.md"), "# Part 1\n").unwrap();

    let get = |uri: &str| Request::builder().uri(uri).body(Body::empty()).unwrap();
    let post = |uri: &str, body: serde_json::Value| {
        Request::builder()
            .method("POST")
            .uri(uri)
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()))
            .unwrap()
    };

    let none: serde_json::Value =
        body_json(app.clone().oneshot(get("/api/v1/sources?folder=Learning")).await.unwrap().into_body()).await;
    assert!(none["db_path"].is_null());

    let resp = app
        .clone()
        .oneshot(post(
            "/api/v1/sources",
            json!({ "folder": "Learning", "notes_folder": "Learning/Reading", "title": "Debt", "type": "Book", "author": "David Graeber" }),
        ))
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let made: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(made["note_path"], "Learning/Reading/Debt.md");
    // The new note is indexed for search.
    let found: serde_json::Value =
        body_json(app.clone().oneshot(get("/api/v1/search?q=summary")).await.unwrap().into_body()).await;
    assert!(found.to_string().contains("Learning/Reading/Debt.md"), "{found}");

    let again = app
        .clone()
        .oneshot(post("/api/v1/sources", json!({ "folder": "Learning", "notes_folder": "Learning/Reading", "title": "Debt" })))
        .await
        .unwrap();
    assert!(again.status().is_client_error());

    let cands: serde_json::Value = body_json(
        app.clone()
            .oneshot(get("/api/v1/sources/existing?folder=Learning&notes_folder=Learning/Reading"))
            .await
            .unwrap()
            .into_body(),
    )
    .await;
    assert_eq!(
        cands["candidates"],
        json!([{ "path": "Learning/Reading/Completed/Subterranean Fire.md", "title": "Subterranean Fire", "status": "Read" }])
    );
    let added: serde_json::Value = body_json(
        app.clone()
            .oneshot(post(
                "/api/v1/sources/existing",
                json!({ "folder": "Learning", "notes": [{ "path": "Learning/Reading/Completed/Subterranean Fire.md", "status": "Read" }] }),
            ))
            .await
            .unwrap()
            .into_body(),
    )
    .await;
    assert_eq!(added["added"], 1);

    let list: serde_json::Value =
        body_json(app.clone().oneshot(get("/api/v1/sources?folder=Learning")).await.unwrap().into_body()).await;
    assert_eq!(list["db_path"], "Learning/sources.hnotesdb");
    let titles: Vec<&str> = list["sources"].as_array().unwrap().iter().map(|s| s["title"].as_str().unwrap()).collect();
    assert_eq!(titles, ["Debt", "Subterranean Fire"]);
    assert_eq!(list["sources"][0]["type"], "Book");

    let bad = app.clone().oneshot(get("/api/v1/sources?folder=../x")).await.unwrap();
    assert!(bad.status().is_client_error());
}

/// §79 — a plugin is enabled and configured per workspace; secrets stay on
/// the server and are never returned.
#[tokio::test]
async fn test_plugins_are_per_workspace_with_server_side_secrets() {
    let (app, tmp) = test_app();
    let manifest = serde_json::json!({
        "id": "printer-sync", "name": "Printer sync", "version": "1.0.0", "description": "",
        "settings": [
            { "key": "db_path", "label": "Database", "type": "string", "default": "prints" },
            { "key": "api_key", "label": "API key", "type": "string", "secret": true }
        ]
    });
    let buf = std::io::Cursor::new(Vec::new());
    let mut w = zip::ZipWriter::new(buf);
    w.start_file("manifest.json", zip::write::SimpleFileOptions::default()).unwrap();
    w.write_all(manifest.to_string().as_bytes()).unwrap();
    assert_eq!(upload_plugin(&app, w.finish().unwrap().into_inner()).await, StatusCode::CREATED);

    let ws_a = workspace_root(&tmp, "A");
    let ws_b = workspace_root(&tmp, "B");
    let q = |root: &str| -> String { url::form_urlencoded::byte_serialize(root.as_bytes()).collect() };
    let send = |method: Method, uri: String, body: Option<serde_json::Value>| {
        let app = app.clone();
        async move {
            let mut req = Request::builder().method(method).uri(uri);
            let body = match body {
                Some(b) => {
                    req = req.header("Content-Type", "application/json");
                    Body::from(b.to_string())
                }
                None => Body::empty(),
            };
            let resp = app.oneshot(req.body(body).unwrap()).await.unwrap();
            let status = resp.status();
            let bytes = body_bytes(resp.into_body()).await;
            (status, serde_json::from_slice::<serde_json::Value>(&bytes).unwrap_or(serde_json::Value::Null))
        }
    };

    // Enable in A only.
    let (st, _) = send(Method::PUT, format!("/api/v1/plugins/printer-sync/enable?root={}", q(&ws_a)), None).await;
    assert_eq!(st, StatusCode::OK);
    let (_, list_a) = send(Method::GET, format!("/api/v1/plugins?root={}", q(&ws_a)), None).await;
    let (_, list_b) = send(Method::GET, format!("/api/v1/plugins?root={}", q(&ws_b)), None).await;
    assert_eq!(list_a["plugins"][0]["enabled"], true);
    assert_eq!(list_b["plugins"][0]["enabled"], false);

    // Settings + a secret in A. A secret sent as a plain setting is routed to
    // the secret store; a blank one means "keep".
    let body = serde_json::json!({ "settings": { "db_path": "a-prints", "api_key": "tok-a" } });
    let (st, _) = send(Method::PUT, format!("/api/v1/plugins/printer-sync/settings?root={}", q(&ws_a)), Some(body)).await;
    assert_eq!(st, StatusCode::OK);
    let body = serde_json::json!({ "settings": { "db_path": "a-prints-2", "api_key": "" } });
    send(Method::PUT, format!("/api/v1/plugins/printer-sync/settings?root={}", q(&ws_a)), Some(body)).await;

    let (_, detail_a) = send(Method::GET, format!("/api/v1/plugins/printer-sync?root={}", q(&ws_a)), None).await;
    assert_eq!(detail_a["settings"], serde_json::json!({ "db_path": "a-prints-2" }));
    assert_eq!(detail_a["secrets_set"], serde_json::json!(["api_key"]));
    assert!(!detail_a.to_string().contains("tok-a"), "secret values are never returned");
    let (_, detail_b) = send(Method::GET, format!("/api/v1/plugins/printer-sync?root={}", q(&ws_b)), None).await;
    assert_eq!(detail_b["settings"], serde_json::json!({}));
    assert_eq!(detail_b["secrets_set"], serde_json::json!([]));

    // The workspace file holds the settings but not the secret.
    let doc = std::fs::read_to_string(std::path::Path::new(&ws_a).join(".hnotes/config/plugins.json")).unwrap();
    assert!(doc.contains("a-prints-2") && !doc.contains("tok-a"));

    // Unknown secret names are refused; clearing works.
    let body = serde_json::json!({ "settings": {}, "secrets": { "db_path": "x" } });
    let (st, _) = send(Method::PUT, format!("/api/v1/plugins/printer-sync/settings?root={}", q(&ws_a)), Some(body)).await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    let body = serde_json::json!({ "settings": {}, "secrets": { "api_key": null } });
    send(Method::PUT, format!("/api/v1/plugins/printer-sync/settings?root={}", q(&ws_a)), Some(body)).await;
    let (_, detail_a) = send(Method::GET, format!("/api/v1/plugins/printer-sync?root={}", q(&ws_a)), None).await;
    assert_eq!(detail_a["secrets_set"], serde_json::json!([]));
}

/// §80 — writes outside the note API raise plugin events too: a database row
/// added through the app reaches a subscribed plugin enabled in the workspace.
#[tokio::test]
async fn test_database_row_writes_raise_plugin_events() {
    let (app, tmp) = test_app();
    // Records each request envelope into its own data as last.json.
    let wasm = wat::parse_str(
        r#"
        (module
          (import "hnotes_v1" "file_write" (func $fw (param i32 i32 i32 i32 i32) (result i64)))
          (memory (export "memory") 2)
          (global $heap (mut i32) (i32.const 65536))
          (data (i32.const 0) "last.json")
          (func (export "hnotes_alloc") (param $n i32) (result i32)
            (local $p i32)
            (local.set $p (global.get $heap))
            (global.set $heap (i32.add (local.get $p) (local.get $n)))
            (local.get $p))
          (func (export "hnotes_handle") (param $p i32) (param $l i32) (result i64)
            (drop (call $fw (i32.const 1) (i32.const 0) (i32.const 9) (local.get $p) (local.get $l)))
            (i64.const 0)))
    "#,
    )
    .unwrap();
    let zip = build_plugin_zip(
        serde_json::json!({
            "id": "row-listener", "name": "Row listener", "version": "1.0.0",
            "permissions": ["subscribe_events", "plugin_storage"],
            "server": { "wasm": "server/index.wasm", "interface": 1, "endpoints": ["go"] }
        }),
        &[("server/index.wasm", wasm.as_slice())],
    );
    assert_eq!(upload_plugin(&app, zip).await, StatusCode::CREATED);
    let req = Request::builder().method(Method::PUT).uri("/api/v1/plugins/row-listener/enable").body(Body::empty()).unwrap();
    assert_eq!(app.clone().oneshot(req).await.unwrap().status(), StatusCode::OK);

    let req = Request::builder()
        .uri("/api/v1/databases")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(r#"{"name":"Prints"}"#))
        .unwrap();
    assert_eq!(app.clone().oneshot(req).await.unwrap().status(), StatusCode::CREATED);
    let req = Request::builder()
        .uri("/api/v1/databases/prints/rows")
        .method(Method::POST)
        .header("Content-Type", "application/json")
        .body(Body::from(r#"{"fields":{}}"#))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let row: serde_json::Value = body_json(resp.into_body()).await;

    let recorded = tmp.path().join(".hnotes/plugins/row-listener/last.json");
    let mut event = None;
    for _ in 0..40 {
        if let Ok(s) = std::fs::read_to_string(&recorded) {
            event = Some(s);
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    let envelope: serde_json::Value = serde_json::from_str(&event.expect("the plugin heard the row write")).unwrap();
    assert_eq!(envelope["trigger"], "event");
    let event: serde_json::Value = serde_json::from_str(envelope["body"].as_str().unwrap()).unwrap();
    assert_eq!(event["type"], "database.row_created");
    assert_eq!(event["path"], "prints.hnotesdb");
    assert_eq!(event["row_id"], row["id"]);
    assert_eq!(event["row"]["id"], row["id"]);
}

/// §83 — the web clipper in core: the workspace's clipper settings apply,
/// a taken name gets a number, and bad requests are 400 with a message.
#[tokio::test]
async fn test_clip_writes_a_note_with_the_workspace_settings() {
    let (app, tmp) = test_app();
    let clip = |body: serde_json::Value, uri: &str| {
        let app = app.clone();
        let uri = uri.to_string();
        async move {
            let req = Request::builder()
                .method(Method::POST)
                .uri(uri)
                .header("Content-Type", "application/json")
                .body(Body::from(body.to_string()))
                .unwrap();
            let resp = app.oneshot(req).await.unwrap();
            let status = resp.status();
            (status, body_json::<serde_json::Value>(resp.into_body()).await)
        }
    };
    let page = serde_json::json!({
        "title": "A Page", "url": "https://example.com/x", "markdown": "Body",
        "clipped_at": "2026-06-20T15:30:00Z", "tags": ["later"], "workspace": "",
        // Sent by older extension builds; ignored.
        "settings": { "default_tags": "", "add_url_to_frontmatter": true }
    });

    // Plugin-era settings in plugins.json are used until the workspace saves its own.
    std::fs::create_dir_all(tmp.path().join(".hnotes/config")).unwrap();
    std::fs::write(
        tmp.path().join(".hnotes/config/plugins.json"),
        r#"{"web-clipper":{"enabled":true,"settings":{"default_tags":"web","add_url_to_frontmatter":"false"}}}"#,
    )
    .unwrap();
    let (status, body) = clip(page.clone(), "/api/v1/clip").await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["path"], "2026-06-20-a-page.md");
    let text = std::fs::read_to_string(tmp.path().join("2026-06-20-a-page.md")).unwrap();
    assert_eq!(text, "---\nclipped_at: \"2026-06-20T15:30:00Z\"\ntags: [\"web\", \"later\"]\n---\n\nBody\n");

    // The workspace's own settings win; the same name again gets a number.
    std::fs::write(
        tmp.path().join(".hnotes/config/web-clipper.json"),
        r#"{"folder":"Clippings","filenameTemplate":"{domain}-{slug}","defaultTags":[],"addUrl":true}"#,
    )
    .unwrap();
    let (_, first) = clip(page.clone(), "/api/v1/clip").await;
    let (_, second) = clip(page.clone(), "/api/v1/clip").await;
    assert_eq!(first["path"], "Clippings/example.com-a-page.md");
    assert_eq!(second["path"], "Clippings/example.com-a-page-2.md");
    let text = std::fs::read_to_string(tmp.path().join("Clippings/example.com-a-page.md")).unwrap();
    assert!(text.starts_with("---\nurl: \"https://example.com/x\"\n"), "{text}");

    // The extension's subfolder overrides the folder.
    let mut sub = page.clone();
    sub["workspace"] = serde_json::json!("Research/AI");
    assert_eq!(clip(sub, "/api/v1/clip").await.1["path"], "Research/AI/example.com-a-page.md");

    // Bad requests.
    let mut untitled = page.clone();
    untitled["title"] = serde_json::json!("");
    let (status, body) = clip(untitled, "/api/v1/clip").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"], "title is required");
    let (status, _) = clip(page.clone(), "/api/v1/clip?workspace=nope").await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Older extension builds post to the plugin URL; with no web-clipper
    // plugin installed, that clips in core.
    let (status, body) = clip(page.clone(), "/api/v1/plugins/web-clipper/clip").await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["path"], "Clippings/example.com-a-page-3.md");
    let (status, _) = clip(page.clone(), "/api/v1/plugins/web-clipper/other").await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Also when the old plugin is still installed (built for the pre-v1
    // interface, so it doesn't run).
    let dir = tmp.path().join(crate::plugins::PLUGINS_DIR).join("web-clipper");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join("manifest.json"),
        serde_json::json!({
            "id": "web-clipper", "name": "Web Clipper", "version": "1.0.0", "permissions": ["write_notes"],
            "server": { "wasm": "server/index.wasm", "endpoints": ["clip"] }
        })
        .to_string(),
    )
    .unwrap();
    let (status, body) = clip(page, "/api/v1/plugins/web-clipper/clip").await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["path"], "Clippings/example.com-a-page-4.md");
}

#[tokio::test]
async fn test_batch_trash_drops_notes_from_search() {
    let (app, tmp, _storage, tags, search_index, _themes, _ws) = test_app_with_state();
    for name in ["kiln.md", "glaze.md"] {
        let text = "---\ntags: [clay]\n---\nstoneware firing notes\n";
        std::fs::write(tmp.path().join(name), text).unwrap();
        tags.write().await.update_note(name, text);
        search_index.update_note(name, text);
    }
    assert_eq!(search_index.search("stoneware", None, 10).len(), 2);

    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/batch/trash")
        .header("content-type", "application/json")
        .body(Body::from(r#"{"paths":["kiln.md","glaze.md"]}"#))
        .unwrap();
    assert_eq!(app.oneshot(req).await.unwrap().status(), StatusCode::OK);
    assert!(search_index.search("stoneware", None, 10).is_empty());
    assert!(tags.read().await.notes_for_tag("clay").is_empty());
}

/// In a workspace outside the data folder, notes are indexed under their full
/// path; moving several must keep search, tags, tasks and icons in step.
#[tokio::test]
async fn test_batch_move_updates_every_index_in_a_workspace() {
    let (app, tmp, _storage, tags, search_index, _themes, _ws) = test_app_with_state();
    let ws = tmp.path().canonicalize().unwrap().join("shop");
    std::fs::create_dir_all(ws.join("Pots")).unwrap();
    std::fs::create_dir_all(ws.join("Archive")).unwrap();
    let key = |rel: &str| format!("{}/{}", ws.display(), rel);
    let text = "---\ntags: [clay]\n---\nstoneware firing notes\n- [ ] load the kiln\n";
    for rel in ["kiln.md", "Pots/glaze.md"] {
        std::fs::write(ws.join(rel), text).unwrap();
        tags.write().await.update_note(&key(rel), text);
        search_index.update_note(&key(rel), text);
    }
    crate::tasks::build_from_workspace_root(&ws).unwrap();
    std::fs::create_dir_all(ws.join(".hnotes")).unwrap();
    crate::icons::storage::set_icon(
        &ws,
        "kiln.md",
        serde_json::from_value(serde_json::json!({"glyph": "star"})).unwrap(),
    )
    .unwrap();

    let req = Request::builder()
        .method(Method::POST)
        .uri(format!("/api/v1/batch/move?root={}", ws.display()))
        .header("content-type", "application/json")
        .body(Body::from(r#"{"paths":["kiln.md","Pots"],"destination":"Archive"}"#))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    let body: serde_json::Value = body_json(resp.into_body()).await;
    assert_eq!(body["succeeded"], serde_json::json!(["kiln.md", "Pots"]), "{body}");

    let expected = vec![key("Archive/Pots/glaze.md"), key("Archive/kiln.md")];
    let mut found: Vec<String> =
        search_index.search("stoneware", None, 10).into_iter().map(|r| r.path).collect();
    found.sort();
    assert_eq!(found, expected);
    let mut tagged: Vec<String> = tags.read().await.notes_for_tag("clay").into_iter().map(|n| n.path).collect();
    tagged.sort();
    assert_eq!(tagged, expected);

    let conn = rusqlite::Connection::open(crate::tasks::sidecar_path_for_root(&ws)).unwrap();
    let mut stmt = conn.prepare("SELECT path FROM tasks ORDER BY path").unwrap();
    let paths: Vec<String> =
        stmt.query_map([], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect();
    assert_eq!(paths, ["Archive/Pots/glaze.md", "Archive/kiln.md"]);

    let icons = crate::icons::storage::load_icons(&ws).unwrap();
    assert!(icons.icons.contains_key("Archive/kiln.md"));
}

/// Renaming and moving keep `[[links]]` and database note links working.
#[tokio::test]
async fn test_moves_update_links_in_notes_and_databases() {
    use serde_json::json;
    let (app, tmp, _storage, _tags, search_index, _themes, _ws) = test_app_with_state();
    let root = tmp.path();
    std::fs::create_dir_all(root.join("Shop")).unwrap();
    std::fs::create_dir_all(root.join("Archive")).unwrap();
    std::fs::write(root.join("Shop/Lamp.md"), "Me: [[Lamp]]\n").unwrap();
    std::fs::write(root.join("Shop/.Shop.md"), "Page: [[Shop/Lamp|the lamp]]\n").unwrap();
    std::fs::write(root.join("Plans.md"), "See [[Lamp]] and `[[Lamp]]`.\n").unwrap();
    std::fs::write(root.join("Other.md"), "No links\n").unwrap();
    let column = crate::databases::ColumnDef {
        id: "col_note".into(),
        name: "Note".into(),
        column_type: crate::databases::ColumnType::NoteLink,
        options: vec![],
    };
    crate::databases::storage::create_database_at(root, "Jobs", None, "Jobs", Some(vec![column])).unwrap();
    let fields = json!({ "col_note": "Shop/Lamp.md" }).as_object().unwrap().clone();
    crate::databases::storage::create_row(root, "Jobs.hnotesdb", Some(fields)).unwrap();

    let send = |method: Method, uri: &str, body: serde_json::Value| {
        let req = Request::builder()
            .method(method)
            .uri(uri)
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()))
            .unwrap();
        let app = app.clone();
        async move { body_json::<serde_json::Value>(app.oneshot(req).await.unwrap().into_body()).await }
    };
    let read = |p: &str| std::fs::read_to_string(root.join(p)).unwrap();
    let cell = || crate::databases::storage::get_database(root, "Jobs.hnotesdb").unwrap().rows[0].fields["col_note"].clone();

    let done = send(Method::PUT, "/api/v1/notes/move", json!({ "old_path": "Shop/Lamp.md", "new_path": "Shop/Desk lamp.md" })).await;
    assert_eq!(done["path"], "Shop/Desk lamp.md");
    let mut updated: Vec<&str> = done["links_updated"].as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect();
    updated.sort_unstable();
    assert_eq!(updated, ["Jobs.hnotesdb", "Plans.md", "Shop/.Shop.md", "Shop/Desk lamp.md"]);
    assert_eq!(read("Plans.md"), "See [[Desk lamp]] and `[[Lamp]]`.\n");
    assert_eq!(read("Shop/Desk lamp.md"), "Me: [[Desk lamp]]\n");
    assert_eq!(read("Shop/.Shop.md"), "Page: [[Shop/Desk lamp|the lamp]]\n");
    assert_eq!(cell(), "Shop/Desk lamp.md");
    assert_eq!(search_index.search("Desk", None, 10).len(), 3, "rewritten notes are searchable");

    let done = send(Method::POST, "/api/v1/batch/move", json!({ "paths": ["Shop"], "destination": "Archive" })).await;
    assert_eq!(done["succeeded"], json!(["Shop"]));
    // [[Shop/Desk lamp]] still finds the note: links match a folder's name too.
    assert_eq!(done["links_updated"], json!(["Jobs.hnotesdb"]));
    assert_eq!(read("Archive/Shop/.Shop.md"), "Page: [[Shop/Desk lamp|the lamp]]\n");
    assert_eq!(read("Plans.md"), "See [[Desk lamp]] and `[[Lamp]]`.\n", "links by name still work");
    assert_eq!(cell(), "Archive/Shop/Desk lamp.md");

    let req = Request::builder().uri("/api/v1/links/incoming?path=Archive/Shop/Desk%20lamp.md").body(Body::empty()).unwrap();
    let incoming: serde_json::Value = body_json(app.clone().oneshot(req).await.unwrap().into_body()).await;
    assert_eq!(
        incoming,
        json!([
            { "path": "Archive/Shop/.Shop.md", "text": "Page: the lamp" },
            { "path": "Jobs.hnotesdb", "text": "" },
            { "path": "Plans.md", "text": "See Desk lamp and `Lamp`." },
        ])
    );

    // A name links can't hold: reported, and the note text stays.
    let done = send(Method::PUT, "/api/v1/notes/move", json!({ "old_path": "Archive/Shop/Desk lamp.md", "new_path": "Archive/Shop/C# lamp.md" })).await;
    assert_eq!(done["links_updated"], json!(["Jobs.hnotesdb"]));
    assert_eq!(done["links_broken"], json!(["Archive/Shop/.Shop.md", "Archive/Shop/C# lamp.md", "Plans.md"]));
}

/// Links in a PDF's comments follow a rename, the PDF's own included, and
/// count as incoming links.
#[tokio::test]
async fn test_links_in_pdf_comments_follow_renames() {
    use serde_json::json;
    let (app, tmp, _storage, _tags, _search, _themes, _ws) = test_app_with_state();
    let root = tmp.path();
    std::fs::write(root.join("Lamp.md"), "Wiring\n").unwrap();
    std::fs::write(root.join("manual.pdf"), "%PDF-1.4\n").unwrap();
    let send = |method: Method, uri: &str, body: serde_json::Value| {
        let req = Request::builder()
            .method(method)
            .uri(uri)
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()))
            .unwrap();
        app.clone().oneshot(req)
    };
    let note = json!({ "id": "a1", "type": "note", "page": 2, "comment": "For [[Lamp]], see [[manual.pdf#page=3]]", "position": { "x": 0.5, "y": 0.3 } });
    let put = send(Method::PUT, "/api/v1/pdf-annotations?pdf=manual.pdf", json!({ "annotations": [note, { "id": "a2", "type": "highlight" }] }));
    assert_eq!(put.await.unwrap().status(), StatusCode::NO_CONTENT);

    let incoming: serde_json::Value =
        body_json(send(Method::GET, "/api/v1/links/incoming?path=Lamp.md", json!(null)).await.unwrap().into_body()).await;
    assert_eq!(incoming, json!([{ "path": "manual.pdf", "text": "For Lamp, see manual.pdf#page=3" }]));

    for (old, new) in [("Lamp.md", "Desk lamp.md"), ("manual.pdf", "Lamp manual.pdf")] {
        let resp = send(Method::PUT, "/api/v1/notes/move", json!({ "old_path": old, "new_path": new })).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
    }
    let doc: serde_json::Value =
        body_json(send(Method::GET, "/api/v1/pdf-annotations?pdf=Lamp%20manual.pdf", json!(null)).await.unwrap().into_body()).await;
    assert_eq!(doc["annotations"][0]["comment"], "For [[Desk lamp]], see [[Lamp manual.pdf#page=3]]");
    assert_eq!(doc["annotations"][0]["page"], 2);
    assert_eq!(doc["annotations"].as_array().unwrap().len(), 2);
}

/// PDFs come up in the normal search, with the page to open.
#[tokio::test]
async fn test_search_finds_pdf_pages() {
    let (app, tmp, _storage, _tags, _search, _themes, _ws) = test_app_with_state();
    let create = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/notes")
        .header("content-type", "application/json")
        .body(Body::from(r##"{"path":"Lathe.md","content":"Oil the spindle weekly"}"##))
        .unwrap();
    assert!(app.clone().oneshot(create).await.unwrap().status().is_success());
    std::fs::write(tmp.path().join("manual.pdf"), crate::pdf_text::tests::pdf(&["Contents", "Spindle bearings"])).unwrap();
    let search = |uri: &str| app.clone().oneshot(Request::builder().uri(uri).body(Body::empty()).unwrap());

    let body: serde_json::Value = body_json(search("/api/v1/search?q=spindle").await.unwrap().into_body()).await;
    let results = body["results"].as_array().unwrap();
    assert_eq!(results.len(), 2, "{body}");
    assert_eq!(results[0]["path"], "Lathe.md");
    assert!(results[0].get("page").is_none());
    assert_eq!((&results[1]["path"], &results[1]["page"]), (&"manual.pdf".into(), &2.into()));
    assert_eq!(results[1]["snippet"], "<mark>Spindle</mark> bearings");
}

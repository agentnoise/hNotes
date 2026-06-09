# Code Review — Section 6: Tags / Themes / Workspaces / Search / AI

**Reviewed:** 2026-06-02
**Scope:** `src/tags/` (754 LOC), `src/themes/` (614 LOC), `src/workspaces/` (664 LOC), `src/search/` (558 LOC), `src/ai/` (3,873 LOC). Total: 6,659 LOC.
**Approach:** Strategic reads (skim for anti-patterns in 5 focus areas, deep-read suspicious areas)
**Severity:** P1 (critical) / P2 (important) / P3 (nice-to-have)

---

## Summary

This section covers 5 loosely-related modules. The `WorkspaceManager` and `ThemeManager` use a clean pattern: in-memory `Arc<RwLock<Config>>` with atomic disk persistence, duplicate-name checks under write lock (TOCTOU-safe), in-memory revert on disk write failure. The `AiManager` does the same plus an SSRF guard. The `TagIndex` and `SearchIndex` are in-memory only, built by re-scanning the workspace on demand.

The biggest issues are:
1. **P1: `ApiKey` is stored in plaintext in `AiConfig`** (manager.rs:117) — Anthropic API key is read from disk and held in memory in cleartext, written to disk on every config update.
2. **P1: `validate_endpoint_url` SSRF guard has bypasses for `localhost` and `host.docker.internal`** — by design but worth confirming; the whitelist of "OK" domains is a real attack surface.
3. **P2: `SearchIndex` and `TagIndex` are in-memory only** — every server restart requires a full re-scan, blocking the startup.

---

## Findings

### Security

#### [P1-001] `ApiKey` stored plaintext in `AiConfig`
**Status:** Open
**File:** `src/ai/manager.rs:117`
**Issue:** `pub api_key: Option<String>` — serde-defaulted, no encryption, written to `.ai-config.json` on disk. The `#[allow(dead_code)]` constant `AI_CONFIG_FILE: &str = ".ai-config.json"` (line 102) confirms this is a planned pattern.
**Issue:** A read of the data dir (e.g., through the plugin sandbox, or a backup leak) exposes the Anthropic key. Compared to API key auth (Section 3, which uses SHA-256 hashes), the AI key is treated as the lowest-sensitivity item.
**Fix:** Either:
- Use the API key auth module's pattern: hash the key on store, retrieve a one-time copy on use, never persist cleartext
- Or: encrypt with a key derived from the pincode (which the user knows)
- Or: prompt the user for the API key on each session and don't persist (UX cost)

For an MVP, plaintext with filesystem permissions is acceptable, but the comment on line 116 ("protect via filesystem permissions") is insufficient. The data dir is commonly world-readable on misconfigured setups.

#### [P1-002] `validate_endpoint_url` allows `localhost`/`127.0.0.1`/`::1`
**Status:** Open (by design)
**File:** `src/ai/manager.rs:54-56`
**Issue:** The endpoint URL validator explicitly allows `localhost`, `127.0.0.1`, `::1`, `0.0.0.0`, `host.containers.internal`, `host.docker.internal`. This is intentional for local Ollama, but it means a user can configure their AI endpoint to point at any service on the host's loopback. If the host is running a service on `127.0.0.1:80` that the AI provider can interact with, the AI can be used as a proxy.
**Issue:** A malicious plugin with `HttpFetch` permission could call the AI endpoint with a crafted URL to make it act as a proxy to local services.
**Fix:** Either:
- Require an "Allow local endpoints" toggle in AI config, separate from the SSRF guard
- Or: distinguish "Ollama" as a special provider with its own loopback-only endpoint, and reject loopback URLs for generic providers
- Or: document the trade-off and require the user to opt-in to loopback for each provider

For an MVP this is acceptable, but the `host.docker.internal` bypass (line 64) is a real path that any compromised container could use to reach the host's internal services.

#### [P1-003] `validate_endpoint_url` doesn't resolve DNS
**Status:** Open
**File:** `src/ai/manager.rs:30-88`
**Issue:** The validator checks if the literal hostname is in the private ranges, but doesn't resolve the hostname. A user can configure `https://internal.evil.com/` where `evil.com` is a DNS that resolves to `127.0.0.1`. The validator returns `Ok(())` because the hostname is not a private IP. The actual HTTP request then resolves the DNS and reaches the private network.
**Fix:** Resolve the hostname (via `tokio::net::lookup_host` or `resolve` crate) and check the resolved IP. Same TOCTOU concern as Section 4 P2-003 (redirect resolution), but worse because the attacker controls the DNS.

#### [P1-004] `AiManager.update_config` writes to disk without holding the write lock
**Status:** Open
**File:** `src/ai/manager.rs:196-212`
**Issue:** The in-memory state is updated inside a `write()` block (line 197-199), then released, then the disk write happens. Two concurrent `update_config` calls could:
1. Both acquire the write lock serially
2. First updates memory, releases lock
3. Second updates memory to its own value, releases lock
4. First writes to disk
5. Second writes to disk (overwriting First's write)

End state: memory is Second's value, disk is Second's value. So actually it's safe for the *content* of the config. But if First's config is partially applied (e.g., provider=anthropic, api_key=A) and Second's is (provider=ollama, endpoint=B), and First's disk write happens AFTER Second's, the disk has First's config. Memory has Second's. Inconsistency.
**Fix:** Hold the write lock for the entire duration of the in-memory + disk update, OR use a single transaction (the ThemeManager does this correctly — see Section 6 P2-007).

#### [P2-001] `conversations_dir` doesn't fully prevent path traversal
**Status:** Open
**File:** `src/ai/manager.rs:232-241`
**Issue:** The function replaces `/`, `\`, `..`, and `\0`. But the order of operations is: replace `/` and `\` with `_` (good), then replace `..` with `__` (good), then replace `\0` with `""` (good). What about a workspace_id like `..\` (backslash + dots)? After step 1, it becomes `.._` (backslash gone). Then step 2: `..` is replaced with `__`? Let me check: `.replace("..", "__")` replaces the first `..` substring. `.._` has `..` at the start, so it becomes `___`. Safe.
But what about `....`? `replace("..", "__")` is greedy and replaces all `..` substrings. `....` → `____`. Safe.
What about `\0` only (null bytes)? Replaced with empty. But `\0` is invalid in filesystem paths; some OSes treat it as a path terminator. The Linux kernel treats it as part of the filename, so a directory named `\0` is valid but weird. OK.
**Status:** Actually OK. The replacements are order-correct.
**Fix:** None needed; document the order of replacements in a comment.

#### [P2-002] `validate_conversation_id` allows very long strings
**Status:** Open
**File:** `src/ai/manager.rs:14-28`
**Issue:** The validator rejects `..`, `/`, `\`, `\0`, empty, but accepts strings up to any length. A 1MB conversation ID would be a filename. The OS limits filename length (255 bytes on ext4, 1024 on some others), so the eventual `std::fs::write` would fail with a filesystem error.
**Fix:** Cap length at 128 chars:
```rust
if id.len() > 128 {
    return Err(ProviderError::Other("Conversation ID too long".to_string()));
}
```

#### [P2-003] `list_conversations` silently skips corrupt JSON files
**Status:** Open
**File:** `src/ai/manager.rs:255-260`
**Issue:** `if let Ok(content) = std::fs::read_to_string(&path) { if let Ok(conv) = serde_json::from_str::<Conversation>(&content) { ... } }` — both error cases are silently dropped. A corrupt conversation file is invisible.
**Fix:** `tracing::warn!` on read failure and parse failure with the path.

#### [P2-004] `api_key` in `update_config` is required for Anthropic but not stripped on persist
**Status:** Open
**File:** `src/ai/manager.rs:165-175`
**Issue:** Anthropic requires `api_key` to be set. The validator checks for non-empty. But the `update_config` doesn't strip the key on the way out. If a user switches from Anthropic to Ollama, the old `api_key` is still in the on-disk config. The disk file `.ai-config.json` retains the plaintext key even though it's no longer used.
**Fix:** On provider change, null out the `api_key` if the new provider doesn't need it.

#### [P2-005] `Workspace.root_path` is stored as a string, not validated
**Status:** Open
**File:** `src/workspaces/mod.rs:19`
**Issue:** `root_path: String` — the workspace's root path is just a string. There's no check that the path exists, is a directory, or is even absolute. A user could create a workspace with `root_path = "/etc"` and then the file API would happily serve the system's `/etc/passwd` as a "note". This is a real escalation risk.
**Fix:** Validate `root_path` on workspace create/update:
- Must be absolute
- Must exist
- Must be a directory
- Should not be a system directory (`/etc`, `/var`, `/usr`, `/proc`, `/sys`, `/dev`) — though this is environment-specific
- Should not be the user's home directory (to avoid leaking ssh keys, etc.)

This is also cross-section with Section 1 P2-007 which already noted that the `?root=` query parameter is a security risk. Workspace root_path is the *trusted* version of that same concept; if the validation is missing, the trust is misplaced.

#### [P2-006] `Theme` is keyed by `id` (UUID), not by name
**Status:** Open (likely intentional, but worth confirming)
**File:** `src/themes/mod.rs:12-21`
**Issue:** Two themes can have the same display name but different IDs. The duplicate-name check (line 108) prevents same-name at create time, but a user editing theme A's name to match theme B's name would fail (good). But the UI might show both with the same name, confusing the user.
**Fix:** Document the name-uniqueness rule; consider allowing "scoped" names (like "peaches - dark" vs "peaches - light").

#### [P2-007] `ActiveTheme` not transactional (compare ThemeManager.save_active)
**Status:** Open (positive example of correct code)
**File:** `src/themes/mod.rs:179-199`
**Issue:** The ThemeManager's `save_active` does the in-memory update, then disk write, then reverts on failure. This is the correct pattern. Worth comparing to AiManager (P1-004) which doesn't do this.

#### [P3-001] `provider()` is called per chat request — no caching
**Status:** Open
**File:** `src/ai/manager.rs:217-230`
**Issue:** Every chat request constructs a new `OllamaProvider` or `AnthropicProvider`. This is cheap (no I/O), but the `client: reqwest::Client` is shared (good). Each provider just wraps the client + config. OK.

---

### DRY (Don't Repeat Yourself)

#### [P2-008] `WorkspaceManager` and `ThemeManager` are nearly identical
**Status:** ✅ Closed (sprint8-config-manager-unify, 2026-06-08)
**Files:** `src/workspaces/mod.rs:50-209`, `src/themes/mod.rs:65-228`
**Issue:** Both have:
- `Arc<RwLock<Config>>` field
- `new(data_dir)` constructor that loads from disk
- `config()` / `active()` async read methods
- `create_X` with duplicate-name check under write lock
- `update_X` with optional new_name atomic check
- `delete_X` with id find
- `persist()` that calls `atomic_write_json` via `spawn_blocking`
- `load_config()` from disk

The only differences:
- Theme has two locks (`config` and `active`); Workspace has one
- Theme has `save_active` (which Workspace doesn't need)
- The duplicate-name check is the same code

**Resolution:** Added a `ConfigCollection` trait to `src/storage/managed.rs` exposing `items()` / `items_mut()` over the manager's `Vec<NamedItem>`, plus three generic helpers — `create_in`, `update_in`, `delete_in` — that own the write-lock + duplicate-name-check + persist loop. Implemented `ConfigCollection` for `WorkspacesConfig` and `ThemesConfig`. Each manager's `create_*` / `update_*` / `delete_*` is now a single-line forwarder; the shared algorithm lives in one place. `delete_in` takes an `after_delete: FnOnce(&mut C)` closure run inside the write lock before persist, so `WorkspaceManager::delete_workspace` can still clear `active_workspace_id` atomically. `WorkspaceManager::set_active` / `clear_active` and `ThemeManager::save_active` kept as bespoke methods — the active-id pointer lives in a different shape per manager (inside `WorkspacesConfig` for Workspace; separate `Arc<RwLock<ActiveTheme>>` file for Theme) and `save_active` has rollback-on-disk-failure semantics that don't fit the generic CRUD shape. Net **-72 LOC** across the two managers; +7 new unit tests on the helpers (covering create-persists, create-rejects-dup, update-applies / update-missing-id / update-name-collision, delete-runs-after-delete, delete-missing-id). 967/967 backend tests pass.

#### [P2-009] `AiManager` has the same pattern again (third instance)
**Status:** Open — out of scope for the Workspace/Theme unification
**Files:** `src/ai/manager.rs:123-329`
**Issue:** Same shape as ThemeManager and WorkspaceManager. The `update_config` and `save_conversation_internal` are also similar. This is a strong DRY case.
**Fix:** AiManager doesn't fit the `ConfigCollection`-trait shape that P2-008 introduced — it has an unlock/rotate/locked-state lifecycle (P1-G encryption-at-rest), `update_config` is a full-config replacement rather than a NamedItem-collection mutation, and the encrypted persist path goes through `persist_locked` / `persist_metadata_only` rather than the generic `persist_json_async`. Honest closure would be either (a) document AiManager as a deliberate outlier with a different shape, or (b) extract a smaller `EncryptedConfigManager` abstraction that captures just the AiManager-specific load/persist/rotate triad. Lower priority than the Workspace/Theme win was — defer until there's a third encrypted manager to share the abstraction with.

#### [P2-010] `SearchIndex` and `TagIndex` are both in-memory indexes built by re-scanning
**Status:** ✅ Closed as stale 2026-06-09 — walk-and-scan already extracted (Pattern 5, Sprint 4); parallel-API framing is not DRY
**Files:** `src/search/index.rs`, `src/tags/index.rs`
**Issue:** Both have:
- `build_from_workspace_roots(roots)` method that clears + scans + populates
- `update_note(path, content)` for incremental updates
- `remove_path(path)` for deletions
- `*` query method

The code is similar but the storage is different (Tantivy vs HashMap). The walk-and-read pattern is shared.
**Audit 2026-06-09:** Two findings, both already addressed or mis-classified:
  1. **Walk-and-scan pattern** — already extracted. `search/index.rs:401` (`collect_md_contents_for_search`) and `tags/index.rs:34` (`collect_md_contents`) both call `crate::storage::helpers::walk_md_files` directly. The cr's proposed `walk_files_for_indexing(roots, callback)` IS `walk_md_files` — and the cr's own fix text acknowledges this ("already in `storage::helpers::walk_md_files`. Both indexes use it"). Closure missed in the post-Pattern-5 sweep; same closure as P2-011 directly below should have applied here too.
  2. **Similar `update_note` / `remove_path` APIs** — parallel APIs, not shared logic. Same signatures, completely different bodies (SearchIndex uses Tantivy `delete_term` + `add_document`; TagIndex parses tags into a `HashMap<String, HashSet<String>>`). Unifying would require inventing a generic "incremental index" trait abstracting two storage backends — the kind of premature abstraction this audit pattern catches. Not real DRY.
**Resolution:** Critique-only close. No code change. Walk extraction landed in Pattern 5; `walk_md_files` is a thin `walk_workspace` + `.md`-extension filter and is used by both index modules.

#### [P2-011] `walk_for_databases` (Section 5) and `walk_md_files` (storage) both walk the workspace
**Status:** ✅ Closed (Pattern 5, Sprint 4)
**Issue:** Three different "walk the workspace" implementations:
- `walk_md_files` in `storage/helpers.rs` — collects `.md` files
- `walk_for_databases` in `databases/storage.rs` — collects `.hnotesdb` files
- (Implicit) plugin `walk_dir` in `runtime.rs:716` — collects all non-hidden files

Each handles hidden directories slightly differently. The plugin walker doesn't filter extensions, just hidden.
**Resolution:** Pattern 5 (Sprint 4) extracted the canonical `walk_workspace<F>` in `storage/helpers.rs`. Verified 2026-06-07: `walk_for_databases` (databases/storage.rs:678-686) and the plugin walker (runtime.rs:795) both delegate to `crate::storage::walk_workspace`. `walk_md_files` is a thin `walk_workspace` + `.md` extension filter. Dot-entry skipping and recursion semantics live in one place; per-call-site filtering stays at the call site. No more divergence risk.

#### [P2-012] `validate_endpoint_url` and `is_url_allowed_with_perms` (Section 4) duplicate SSRF logic
**Status:** ✅ Closed (Pattern 4 — `src/security/url.rs` extracted with `OutboundPolicy` + `check_url_static` + `check_url`. AI manager + plugin runtime collapsed to ~5-line wrappers; -257 LOC at call sites)
**Files:** `src/ai/manager.rs:30-88`, `src/plugins/runtime.rs:1057-1096`
**Issue:** Both check: scheme is http/https, host is not loopback/private/.local/.localhost. The plugin version allows `host.containers.internal` (Section 4 P2-003 not flagged, but the AI manager allows the same). The plugin version uses `url::Url::parse`; the AI manager uses string manipulation.

---

### Efficiency

#### [P2-013] `SearchIndex` and `TagIndex` are in-memory only, rebuilt on startup
**Status:** Open
**Files:** `src/search/index.rs`, `src/tags/index.rs`
**Issue:** `Index::create_in_ram` (line 54 of search/index.rs) — every server restart loses the index. The `build_from_workspace_roots` method must re-walk the entire workspace. For a 10K-note workspace, this could take several seconds. The startup is blocked.
**Fix:** Persist the Tantivy index to disk (`Index::create_in_dir`). For the tag index, write a `.tag-index.json` snapshot on every update.

#### [P2-014] `build_from_workspace_roots` is called from many places, no cache
**Status:** Open (depends on caller)
**File:** `src/tags/index.rs:79-110`, `src/search/index.rs:66-100`
**Issue:** The `TagIndex::build_from_workspace_roots` is the same code as the search one — same root walking, same canonicalize trick, same prefix logic. And it's called on every startup (probably) and on tag add/edit/delete. No incremental updates across the whole workspace.
**Fix:** Both indexes need to be notified of file changes. The existing `update_note` and `remove_path` methods exist for this, but who calls them? Need to check the storage layer's CRUD hooks. If they're not wired, the indexes drift from reality.

#### [P2-015] `conversations_dir` recomputed per call
**Status:** Open
**File:** `src/ai/manager.rs:232-241`
**Issue:** Every call to `list_conversations`, `get_conversation`, etc. recomputes the directory path (3 string replacements). For a hot path, this is fine; for cold paths, also fine.
**Fix:** None needed.

#### [P2-016] `list_conversations` reads every conversation file on every call
**Status:** Open
**File:** `src/ai/manager.rs:243-269`
**Issue:** No caching. A user with 1000 conversations calling `list_conversations` (e.g., the chat UI on every refresh) would read 1000 files.
**Fix:** Cache the list (e.g., in-memory `Arc<RwLock<HashMap<String, ConversationSummary>>>`) and invalidate on `save_conversation` / `delete_conversation`.

#### [P2-017] Tantivy `IndexWriter` is a `std::sync::Mutex` (blocking)
**Status:** Open
**File:** `src/search/index.rs:16, 61, 68, 93, 103, 117`
**Issue:** `writer: std::sync::Mutex<IndexWriter>` — every write holds the mutex across the full Tantivy commit. Multiple concurrent `update_note` calls will serialize. For high-write workloads, this is a bottleneck.
**Fix:** Use a `tokio::sync::Mutex` or a `dashmap` of per-note writers. Or: batch updates in a background task.

#### [P2-018] `read_to_string` in `apply_pragmas` and `load_themes_config` is blocking
**Status:** Open
**Files:** `src/themes/mod.rs:214, 223`, `src/ai/manager.rs:134`
**Issue:** `tokio::fs::read_to_string` is used in themes (good, async), but `std::fs::read_to_string` is used in `AiManager::new` (line 134). The constructor is async but does blocking I/O. For a fast startup, this is sub-millisecond, but it's a code smell.
**Fix:** Use `tokio::fs::read_to_string` in `AiManager::new`.

#### [P3-002] `is_loopback` check in `is_private_or_reserved` is redundant
**Status:** Open
**File:** `src/ai/manager.rs:93, 96`
**Issue:** The function checks `is_loopback` in both v4 and v6 branches, but the caller `validate_endpoint_url` (line 69) already checked `is_loopback` for IP literals before calling `is_private_or_reserved`. So the second check is redundant.
**Fix:** Remove the redundant `is_loopback` from `is_private_or_reserved`.

#### [P3-003] `validate_endpoint_url` does multiple `.to_lowercase()` calls
**Status:** Open
**File:** `src/ai/manager.rs:63, 80`
**Issue:** `host_lower = host.to_lowercase()` is computed, then `domain = host_lower` (no copy), then `domain.ends_with(...)`. But the function is called rarely, so this is negligible.

---

### Extensibility

#### [P2-019] `TagIndex` only supports frontmatter tags
**Status:** Open
**File:** `src/tags/extractor.rs:7-9`
**Issue:** "Tags in fenced code blocks, inline code, headings, etc. are irrelevant since only the frontmatter is parsed" — by design. But the comment on line 7 says "Inline `#tag` syntax in note content is NOT recognized" — a user might expect `#tag` syntax (like Twitter, Roam) to be indexed.
**Fix:** Document the choice (frontmatter-only) in the user-facing docs. Or: add an option to enable inline tag parsing.

#### [P2-020] `SearchIndex` doesn't support fuzzy matching
**Status:** Open
**File:** `src/search/index.rs:36-100`
**Issue:** Standard Tantivy query parser; no fuzzy or wildcard support. A user searching for "embdeding" (typo) won't find "embedding".
**Fix:** Add fuzzy queries (`Term::with_distance` or `~N` syntax) for typo tolerance.

#### [P2-021] `SearchIndex` only indexes markdown content
**Status:** Open
**File:** `src/search/index.rs:82`
**Issue:** `collect_md_contents_for_search` only collects `.md` files. Whiteboards and diagrams are not searchable.
**Fix:** Add a `searchable_text` extraction for canvas files (whiteboard → text labels; diagram → node labels). Index them in the same Tantivy index.

#### [P2-022] `Workspace.settings` is `HashMap<String, String>` — untyped
**Status:** Open
**File:** `src/workspaces/mod.rs:21`
**Issue:** `settings: HashMap<String, String>` — the schema is open-ended. The frontend reads `settings["theme"]` etc. (per-workspace theme). There's no way to know what keys are valid.
**Fix:** Make this a typed struct or document the known keys. Currently the per-workspace theme lives in this map; if the schema is open-ended, future features can add keys but can't enforce types.

#### [P2-023] `AiManager.provider()` is the only way to get a `Box<dyn Provider>`
**Status:** Open
**File:** `src/ai/manager.rs:217-230`
**Issue:** Adding a new provider (e.g., OpenAI) requires:
- New `OpenAIProvider` struct implementing `Provider`
- New arm in `provider()` match
- New arm in `update_config` validation
- New `is_xxx_supported` helper

The match statements are not extensible.
**Fix:** Use a `ProviderFactory` trait or a registration system.

#### [P2-024] AI tools are a long list of hardcoded functions
**Status:** Open
**File:** `src/ai/tools.rs:1-100` (1181 LOC total)
**Issue:** The AI tool set is hardcoded. Adding a new tool (e.g., "create whiteboard", "search notes") requires editing `tools.rs`. For an open system, this is restrictive.
**Fix:** Make tool registration runtime-configurable (e.g., a `Vec<ToolDefinition>` that plugins can contribute to).

#### [P2-025] Search index is rebuilt from scratch on `build_from_workspace_roots`
**Status:** Open
**File:** `src/search/index.rs:67-72`
**Issue:** `delete_all_documents()` then re-add everything. For 10K notes, this is 10K deletions + 10K inserts. Incremental updates would be faster.
**Fix:** `build_from_workspace_roots` is fine for cold-start. Hot updates should use `update_note` / `remove_path` exclusively. The two paths should not interleave.

#### [P2-026] `Theme` has no per-theme metadata (e.g., author, description)
**Status:** Open
**File:** `src/themes/mod.rs:12-21`
**Issue:** A user-created theme is just an ID + name + light/dark CSS maps. No author, description, version, etc. Hard to share themes.
**Fix:** Add `description`, `author`, `version` optional fields.

---

### Theme Compliance

N/A — backend has no UI. The themes themselves are CSS variable maps; the *compliance* (light/dark pair coverage) is a frontend concern (Section 12).

---

## Cross-Section Patterns

- **Manager pattern (Arc<RwLock<T>> + atomic disk persistence + duplicate-name check under write lock)** appears 3 times: `ThemeManager`, `WorkspaceManager`, `AiManager`. This is the "right" pattern but it's duplicated. Section 3 also has 3 auth managers with the same shape. A project-wide `JsonConfigManager<T>` trait would consolidate all 6 instances.
- **SSRF guard duplicated** between `validate_endpoint_url` (AI) and `is_url_allowed_with_perms` (plugins). Both check the same things; one allows loopback intentionally (AI for local Ollama), the other has a `LocalHttpFetch` carve-out.
- **In-memory indexes lost on restart** — both `TagIndex` and `SearchIndex`. The pattern is "OK for MVP, painful for production".
- **`blocking()` triple-match pattern** (Section 1 P2-001) — the AI module's `update_config` uses `tokio::task::spawn_blocking` with a `.await.map_err()??` chain, which is the same pattern in different clothing.

## Recommended Fix Order

1. **P1-001**: Encrypt or hash-strip the AI api_key. Currently plaintext on disk.
2. **P1-003**: Add DNS resolution to `validate_endpoint_url` (or document the trade-off).
3. **P1-004**: Hold write lock across disk write in `AiManager::update_config` (use ThemeManager pattern).
4. **P2-005**: Validate `Workspace.root_path` on create/update. Critical for security.
5. **P2-008 + P2-009**: Extract `JsonConfigManager<T>` trait. Consolidates 3+3 = 6 instances.
6. **P2-012**: Extract `is_safe_outbound_url` helper. Cross-section dedup.
7. **P2-013**: Persist `SearchIndex` and `TagIndex` to disk. Cold-start time matters.
8. **P2-014**: Wire the per-file update hooks so indexes don't drift.
9. **P2-021**: Index canvas files in search.
10. **P2-002**: Cap conversation ID length.

## Notes for Future Sections

- The `Theme` struct's `light`/`dark` maps are the contract for Section 12 (Frontend theme compliance). The frontend will iterate the map and apply each CSS variable. Any new mode (e.g., "sepia") would need backend changes.
- The `SearchIndex` is exposed to the frontend as the search UI. The frontend in Section 10 (Editors) will reference `SearchResult { path, title, snippet, score }`.
- The `TagIndex` powers the tag tree in the file tree UI (Section 7/9). The `tag` query string format is the contract.
- The `Workspace` settings map is the per-workspace override for theme/mode. The `ThemeManager` reads/writes this. The frontend (Section 9) needs to handle the per-workspace vs global scope.
- The `AiManager` and `provider` trait are the contract for the AI chat feature. The `ToolCall` / `ToolResult` types are the contract for tool-calling; the frontend renders them in the chat UI.
- The `validate_endpoint_url` SSRF guard is the same shape as Section 4's plugin URL guard. A unified `src/security/url.rs` would serve both.
- The "Manager with Arc<RwLock> + atomic_write_json" pattern is now used 6 times across the codebase (Theme, Workspace, AI config, Pincode, Sessions, API keys). It's the right pattern but ripe for a trait extraction.

//! §62 Phase 2 — git remote credentials, encrypted at rest.
//!
//! The remote URL is *not* secret and lives in the repo's own git config
//! (`origin`); this module owns only the sensitive part — the push/pull token
//! (an HTTPS Personal Access Token). Tokens are encrypted with a pincode-derived
//! ChaCha20-Poly1305 key ([`crate::security::secret`]), mirroring `ai::manager`:
//! the key is derived once on login (`unlock`) and cached in memory, so pushes
//! don't re-pay the Argon2id cost.
//!
//! Storage is a single global file in the app data dir (`.git-creds.json`),
//! keyed by workspace root — never inside a workspace, so a token can never be
//! committed or synced by accident. Per-workspace because a user may push
//! different workspaces to different remotes with different tokens.

use std::collections::BTreeMap;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tokio::sync::RwLock;

use crate::security::secret::{self, EncryptedSecret};

const CREDS_FILE: &str = ".git-creds.json";

/// Non-secret credential info for the remote-config UI.
#[derive(Debug, Clone, Serialize, Default)]
pub struct RemoteCredInfo {
    /// HTTPS auth username (for a GitHub PAT this is ignored by the server,
    /// but some hosts require it). Defaults to `git` when unset.
    pub username: Option<String>,
    /// Whether an encrypted token is stored for this workspace.
    pub has_token: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct RemoteEntry {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    username: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    token: Option<EncryptedSecret>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct OnDisk {
    /// Base64 KDF salt (standard, no-pad). Generated on first unlock and
    /// stable thereafter so the cached key decrypts every stored token.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    salt_b64: Option<String>,
    /// Per-workspace-root credential entries.
    #[serde(default)]
    remotes: BTreeMap<String, RemoteEntry>,
}

/// In-memory credential store. Cheap to clone (`Arc` inside).
#[derive(Debug, Clone)]
pub struct GitCredStore {
    path: PathBuf,
    /// Pincode-derived key, cached after `unlock`. `None` = locked; a token
    /// can be neither stored nor read while locked.
    key: Arc<RwLock<Option<[u8; 32]>>>,
    /// Stable KDF salt (loaded from disk or minted on first unlock).
    salt: Arc<RwLock<Option<[u8; 16]>>>,
}

/// No PIN has been typed since the server started, so nothing can be decrypted.
fn locked() -> io::Error {
    io::Error::new(
        io::ErrorKind::PermissionDenied,
        "The git token is locked because hnotes restarted. Sign out in Settings \u{2192} Security, then sign in again.",
    )
}

fn read_ondisk(path: &Path) -> OnDisk {
    match std::fs::read_to_string(path) {
        Ok(s) => serde_json::from_str(&s).unwrap_or_default(),
        Err(_) => OnDisk::default(),
    }
}

fn decode_salt(b64: &str) -> Option<[u8; 16]> {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD_NO_PAD
        .decode(b64)
        .ok()
        .and_then(|v| <[u8; 16]>::try_from(v.as_slice()).ok())
}

fn key_for(root: &Path) -> String {
    root.to_string_lossy().into_owned()
}

impl GitCredStore {
    /// Load from the app data dir (does not derive a key — that needs the
    /// pincode via `unlock`).
    pub async fn new(data_dir: impl Into<PathBuf>) -> Self {
        let path = data_dir.into().join(CREDS_FILE);
        let salt = read_ondisk(&path)
            .salt_b64
            .as_deref()
            .and_then(decode_salt);
        Self {
            path,
            key: Arc::new(RwLock::new(None)),
            salt: Arc::new(RwLock::new(salt)),
        }
    }

    /// Test-only: a locked store pointed at a unique temp file. Used by API
    /// tests that construct `AppState` but never exercise git credentials.
    #[cfg(test)]
    pub fn for_test() -> Self {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        Self {
            path: std::env::temp_dir().join(format!(".git-creds-test-{nanos}.json")),
            key: Arc::new(RwLock::new(None)),
            salt: Arc::new(RwLock::new(None)),
        }
    }

    /// Derive and cache the encryption key from the user's pincode. Called on
    /// login/setup. Mints (and persists) a salt on first use. Never fails on a
    /// missing creds file — the store is simply empty.
    pub async fn unlock(&self, pincode: &str) -> io::Result<()> {
        let mut salt_guard = self.salt.write().await;
        let salt = match *salt_guard {
            Some(s) => s,
            None => {
                use ring::rand::{SecureRandom, SystemRandom};
                let mut s = [0u8; 16];
                SystemRandom::new()
                    .fill(&mut s)
                    .map_err(|_| io::Error::other("rng"))?;
                *salt_guard = Some(s);
                // Persist the salt so the same key derives after a restart.
                let mut doc = read_ondisk(&self.path);
                use base64::Engine;
                doc.salt_b64 =
                    Some(base64::engine::general_purpose::STANDARD_NO_PAD.encode(s));
                crate::storage::helpers::atomic_write_json(&self.path, &doc)?;
                s
            }
        };
        drop(salt_guard);

        let pin = pincode.to_string();
        let key = tokio::task::spawn_blocking(move || secret::derive_key(&pin, &salt))
            .await
            .map_err(|e| io::Error::other(format!("derive task: {}", e)))??;
        *self.key.write().await = Some(key);
        Ok(())
    }

    /// Re-encrypt every stored token under a new pincode, with a new salt. A
    /// token the current pincode can't read is kept as it is.
    pub async fn rotate(&self, current_pin: &str, new_pin: &str) -> io::Result<()> {
        use base64::Engine;
        use ring::rand::{SecureRandom, SystemRandom};
        self.unlock(current_pin).await?;
        let old_key = self.key.read().await.ok_or_else(|| io::Error::other("git credentials are locked"))?;

        let mut salt = [0u8; 16];
        SystemRandom::new().fill(&mut salt).map_err(|_| io::Error::other("rng"))?;
        let pin = new_pin.to_string();
        let new_key = tokio::task::spawn_blocking(move || secret::derive_key(&pin, &salt))
            .await
            .map_err(|e| io::Error::other(format!("derive task: {}", e)))??;

        let mut doc = read_ondisk(&self.path);
        for (root, entry) in doc.remotes.iter_mut() {
            let Some(token) = &entry.token else { continue };
            match secret::decrypt_with_key(&old_key, token) {
                Ok(plain) => entry.token = Some(secret::encrypt_with_key(&new_key, &plain, &salt)?),
                Err(e) => tracing::warn!(root = %root, error = %e, "git token unreadable; not re-encrypted"),
            }
        }
        doc.salt_b64 = Some(base64::engine::general_purpose::STANDARD_NO_PAD.encode(salt));
        crate::storage::helpers::atomic_write_json(&self.path, &doc)?;
        *self.salt.write().await = Some(salt);
        *self.key.write().await = Some(new_key);
        Ok(())
    }

    /// Non-secret info for the UI: username + whether a token is stored.
    pub async fn info(&self, root: &Path) -> RemoteCredInfo {
        let doc = read_ondisk(&self.path);
        match doc.remotes.get(&key_for(root)) {
            Some(entry) => RemoteCredInfo {
                username: entry.username.clone(),
                has_token: entry.token.is_some(),
            },
            None => RemoteCredInfo::default(),
        }
    }

    /// Store (or replace) the encrypted token + username for a workspace.
    /// Requires `unlock` first. Passing `token: None` keeps any existing
    /// token and only updates the username.
    pub async fn set(
        &self,
        root: &Path,
        username: Option<String>,
        token: Option<String>,
    ) -> io::Result<()> {
        let mut doc = read_ondisk(&self.path);
        let entry = doc.remotes.entry(key_for(root)).or_default();
        entry.username = username.filter(|u| !u.trim().is_empty());

        if let Some(tok) = token {
            let key = self
                .key
                .read()
                .await
                .ok_or_else(locked)?;
            let salt = self
                .salt
                .read()
                .await
                .ok_or_else(|| io::Error::other("missing salt"))?;
            entry.token = Some(secret::encrypt_with_key(&key, tok.as_bytes(), &salt)?);
        }
        crate::storage::helpers::atomic_write_json(&self.path, &doc)
    }

    /// Remove the stored token (and username) for a workspace. Used by the
    /// "disconnect remote" action.
    pub async fn clear(&self, root: &Path) -> io::Result<()> {
        let mut doc = read_ondisk(&self.path);
        if doc.remotes.remove(&key_for(root)).is_some() {
            crate::storage::helpers::atomic_write_json(&self.path, &doc)?;
        }
        Ok(())
    }

    /// Decrypt the stored token for use at push/pull time.
    /// `Ok(None)` = no token stored; `Err` = locked or corrupt.
    pub async fn resolve(&self, root: &Path) -> io::Result<Option<(String, String)>> {
        let doc = read_ondisk(&self.path);
        let entry = match doc.remotes.get(&key_for(root)) {
            Some(e) => e,
            None => return Ok(None),
        };
        let enc = match &entry.token {
            Some(t) => t,
            None => return Ok(None),
        };
        let key = self
            .key
            .read()
            .await
            .ok_or_else(locked)?;
        let plain = secret::decrypt_with_key(&key, enc)?;
        let token = String::from_utf8_lossy(&plain).into_owned();
        let username = entry.username.clone().unwrap_or_else(|| "git".to_string());
        Ok(Some((username, token)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[tokio::test]
    async fn set_resolve_roundtrip_after_unlock() {
        let dir = TempDir::new().unwrap();
        let store = GitCredStore::new(dir.path()).await;
        store.unlock("1234").await.unwrap();

        let root = Path::new("/ws/one");
        store
            .set(root, Some("alice".into()), Some("ghp_secret".into()))
            .await
            .unwrap();

        let info = store.info(root).await;
        assert!(info.has_token);
        assert_eq!(info.username.as_deref(), Some("alice"));

        let (user, token) = store.resolve(root).await.unwrap().unwrap();
        assert_eq!(user, "alice");
        assert_eq!(token, "ghp_secret");
    }

    #[tokio::test]
    async fn token_survives_a_pin_change() {
        let dir = tempfile::tempdir().unwrap();
        let root = Path::new("/ws/a");
        let store = GitCredStore::new(dir.path()).await;
        store.unlock("1234").await.unwrap();
        store.set(root, Some("me".into()), Some("tok".into())).await.unwrap();

        // Right after a restart: nothing is unlocked yet.
        let store = GitCredStore::new(dir.path()).await;
        store.rotate("1234", "a longer one").await.unwrap();
        assert_eq!(store.resolve(root).await.unwrap(), Some(("me".into(), "tok".into())));

        let store = GitCredStore::new(dir.path()).await;
        store.unlock("a longer one").await.unwrap();
        assert_eq!(store.resolve(root).await.unwrap(), Some(("me".into(), "tok".into())));
    }

    #[tokio::test]
    async fn a_locked_token_says_to_sign_in_again() {
        let dir = TempDir::new().unwrap();
        let root = Path::new("/ws/one");
        let store = GitCredStore::new(dir.path()).await;
        store.unlock("123456").await.unwrap();
        store.set(root, None, Some("tok".into())).await.unwrap();

        let err = GitCredStore::new(dir.path()).await.resolve(root).await.unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::PermissionDenied);
        assert!(err.to_string().contains("sign in again"));
    }

    #[tokio::test]
    async fn token_survives_restart_with_same_pin() {
        let dir = TempDir::new().unwrap();
        let root = Path::new("/ws/two");
        {
            let store = GitCredStore::new(dir.path()).await;
            store.unlock("4321").await.unwrap();
            store.set(root, None, Some("tok".into())).await.unwrap();
        }
        // Fresh store (simulated restart) re-derives the key from the same pin.
        let store2 = GitCredStore::new(dir.path()).await;
        store2.unlock("4321").await.unwrap();
        let (user, token) = store2.resolve(root).await.unwrap().unwrap();
        assert_eq!(user, "git"); // default when unset
        assert_eq!(token, "tok");
    }

    #[tokio::test]
    async fn locked_store_cannot_store_or_resolve() {
        let dir = TempDir::new().unwrap();
        let store = GitCredStore::new(dir.path()).await;
        let root = Path::new("/ws/three");
        // Storing a token while locked is an error.
        assert!(store.set(root, None, Some("x".into())).await.is_err());
        // Username-only writes are allowed while locked.
        store.set(root, Some("bob".into()), None).await.unwrap();
        assert_eq!(store.info(root).await.username.as_deref(), Some("bob"));
    }

    #[tokio::test]
    async fn clear_removes_token() {
        let dir = TempDir::new().unwrap();
        let store = GitCredStore::new(dir.path()).await;
        store.unlock("1111").await.unwrap();
        let root = Path::new("/ws/four");
        store.set(root, None, Some("t".into())).await.unwrap();
        store.clear(root).await.unwrap();
        assert!(!store.info(root).await.has_token);
        assert!(store.resolve(root).await.unwrap().is_none());
    }
}

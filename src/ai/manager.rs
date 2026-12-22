use std::io;
use std::path::PathBuf;
use std::sync::Arc;
use tokio::sync::RwLock;

use crate::ai::anthropic::AnthropicProvider;
use crate::ai::conversation::{Conversation, ConversationSummary};
use crate::ai::ollama::OllamaProvider;
use crate::ai::provider::{Provider, ProviderError};
use crate::storage::helpers::atomic_write_json;

use serde::{Deserialize, Serialize};

pub fn validate_conversation_id(id: &str) -> Result<(), ProviderError> {
    if id.is_empty() {
        return Err(ProviderError::Other("Conversation ID cannot be empty".to_string()));
    }
    if id.contains('/') || id.contains('\\') {
        return Err(ProviderError::Other("Conversation ID cannot contain path separators".to_string()));
    }
    if id.contains("..") {
        return Err(ProviderError::Other("Conversation ID cannot contain path traversal sequences".to_string()));
    }
    if id.contains('\0') {
        return Err(ProviderError::Other("Conversation ID cannot contain null bytes".to_string()));
    }
    Ok(())
}

/// Validate that an AI endpoint URL is safe to call.
///
/// Thin wrapper over the shared [`crate::security::url::check_url`] using
/// [`OutboundPolicy::ai_endpoint`] — allow loopback + container-runtime
/// hostnames, block LAN, resolve DNS so a hostname pointing at `10.0.0.1`
/// gets rejected at save time. Reasons surface as
/// [`ProviderError::Other`] strings safe for client display.
pub async fn validate_endpoint_url(url_str: &str) -> Result<(), ProviderError> {
    let policy = crate::security::url::OutboundPolicy::ai_endpoint();
    crate::security::url::check_url(url_str, &policy)
        .await
        .map_err(ProviderError::Other)
}

const AI_CONFIG_FILE: &str = ".ai-config.json";
const CONVERSATIONS_DIR: &str = ".ai/conversations";

/// In-memory + API-request shape. The `api_key` field is always plaintext
/// here; encryption only happens at the disk boundary inside the manager.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AiConfig {
    #[serde(default)]
    pub provider: Option<String>,
    #[serde(default)]
    pub endpoint: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    /// API key for providers that require one (e.g. Anthropic). Plaintext
    /// in memory; encrypted at rest. See `OnDiskAiConfig`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub api_key: Option<String>,
    #[serde(default)]
    pub options: Option<serde_json::Value>,
}

/// What actually lands on disk. The plaintext `api_key` field is kept
/// for ONE-WAY migration: legacy installs deserialize it on first load
/// and then drop it when the manager re-saves with `api_key_encrypted`
/// populated. Fresh installs never emit a plaintext `api_key`.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct OnDiskAiConfig {
    #[serde(default)]
    provider: Option<String>,
    #[serde(default)]
    endpoint: Option<String>,
    #[serde(default)]
    model: Option<String>,
    /// Migration field. Read once, then dropped on next save.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    api_key: Option<String>,
    /// Pincode-encrypted api_key. Replaces the legacy plaintext field.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    api_key_encrypted: Option<crate::security::secret::EncryptedSecret>,
    #[serde(default)]
    options: Option<serde_json::Value>,
}

#[derive(Debug, Clone)]
pub struct AiManager {
    data_dir: PathBuf,
    config: Arc<RwLock<AiConfig>>,
    /// Set after the user unlocks the manager with their pincode. Used
    /// to encrypt the api_key on subsequent `update_config` writes
    /// without re-paying the Argon2id cost on every save. `None` means
    /// the manager hasn't been unlocked yet — `update_config` will
    /// refuse to persist a new api_key in that state to avoid silent
    /// downgrade to plaintext.
    encryption_key: Arc<RwLock<Option<[u8; 32]>>>,
    /// Stable salt for the encryption key. Generated on first unlock
    /// and persisted inside the on-disk encrypted blob.
    encryption_salt: Arc<RwLock<Option<[u8; 16]>>>,
    client: reqwest::Client,
}

impl AiManager {
    pub async fn new(data_dir: PathBuf) -> Self {
        let config_path = data_dir.join(AI_CONFIG_FILE);
        let (config, salt_seed) = if config_path.exists() {
            let content = std::fs::read_to_string(&config_path).unwrap_or_default();
            let on_disk: OnDiskAiConfig = serde_json::from_str(&content).unwrap_or_default();
            // At startup we have no pincode, so we can't decrypt the
            // encrypted api_key. We DO surface the legacy plaintext one
            // (if present) so tests and tools that bypass the unlock
            // flow keep working; the first call to `unlock` migrates it.
            let salt_seed = on_disk
                .api_key_encrypted
                .as_ref()
                .and_then(|enc| {
                    use base64::Engine;
                    let b64 = base64::engine::general_purpose::STANDARD_NO_PAD;
                    b64.decode(&enc.salt_b64).ok()
                })
                .and_then(|v| <[u8; 16]>::try_from(v.as_slice()).ok());
            let cfg = AiConfig {
                provider: on_disk.provider,
                endpoint: on_disk.endpoint,
                model: on_disk.model,
                api_key: on_disk.api_key,
                options: on_disk.options,
            };
            (cfg, salt_seed)
        } else {
            (AiConfig::default(), None)
        };

        Self {
            data_dir,
            config: Arc::new(RwLock::new(config)),
            encryption_key: Arc::new(RwLock::new(None)),
            encryption_salt: Arc::new(RwLock::new(salt_seed)),
            client: reqwest::Client::new(),
        }
    }

    pub async fn config(&self) -> AiConfig {
        self.config.read().await.clone()
    }

    /// Construct an AiManager from existing config without touching disk.
    /// The resulting manager is NOT unlocked — `update_config` won't
    /// persist the api_key until `unlock` is called. Used only by tests
    /// that want to drive the manager without going through the file
    /// system, so the constructor is gated to test builds.
    #[cfg(test)]
    pub fn from_config(data_dir: std::path::PathBuf, config: AiConfig) -> Self {
        Self {
            data_dir,
            config: std::sync::Arc::new(tokio::sync::RwLock::new(config)),
            encryption_key: std::sync::Arc::new(tokio::sync::RwLock::new(None)),
            encryption_salt: std::sync::Arc::new(tokio::sync::RwLock::new(None)),
            client: reqwest::Client::new(),
        }
    }

    /// True iff the manager has cached a pincode-derived encryption key
    /// and is ready to encrypt api_key writes. Test-only observability;
    /// production callers don't branch on lock state.
    #[cfg(test)]
    pub async fn is_unlocked(&self) -> bool {
        self.encryption_key.read().await.is_some()
    }

    /// Unlock the manager with the user's pincode. Called from the auth
    /// flow on successful login/setup. Derives the encryption key,
    /// decrypts the on-disk api_key into in-memory plaintext, and
    /// migrates legacy plaintext-on-disk keys in one shot.
    ///
    /// Returns Ok even when no api_key is present on disk; the manager
    /// is still considered unlocked so subsequent `update_config` calls
    /// can encrypt-on-save. Wrong-pin decryption failures DO return Err
    /// so the caller can decide whether to surface the warning.
    pub async fn unlock(&self, pincode: &str) -> Result<(), ProviderError> {
        // Pin down the salt: if the on-disk blob carries one, reuse it
        // (deterministic key derivation across restarts). Otherwise
        // generate a fresh one — this is the "first setup" path.
        let mut salt_guard = self.encryption_salt.write().await;
        let salt = match *salt_guard {
            Some(s) => s,
            None => {
                use ring::rand::{SecureRandom, SystemRandom};
                let mut s = [0u8; 16];
                SystemRandom::new()
                    .fill(&mut s)
                    .map_err(|_| ProviderError::Other("rng".to_string()))?;
                *salt_guard = Some(s);
                s
            }
        };
        drop(salt_guard);

        let pin = pincode.to_string();
        let key = tokio::task::spawn_blocking(move || {
            crate::security::secret::derive_key(&pin, &salt)
                .map_err(|e| ProviderError::Other(format!("derive key: {}", e)))
        })
        .await
        .map_err(|e| ProviderError::Other(format!("derive task: {}", e)))??;

        // Read on-disk config so we know whether to decrypt or migrate.
        let path = self.data_dir.join(AI_CONFIG_FILE);
        let path_clone = path.clone();
        let on_disk: OnDiskAiConfig = tokio::task::spawn_blocking(move || {
            if !path_clone.exists() {
                return Ok::<OnDiskAiConfig, io::Error>(OnDiskAiConfig::default());
            }
            let content = std::fs::read_to_string(&path_clone)?;
            serde_json::from_str(&content)
                .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
        })
        .await
        .map_err(|e| ProviderError::Other(format!("read task: {}", e)))?
        .map_err(|e| ProviderError::Other(format!("read ai-config: {}", e)))?;

        // Resolve the api_key. Preference order:
        //   1. Decrypt api_key_encrypted with the just-derived key
        //   2. Migrate legacy plaintext api_key field (and write back encrypted)
        //   3. No api_key at all — fine, manager is unlocked but Anthropic
        //      provider construction will still fail until one is set.
        let mut migrated = false;
        let plain_key = if let Some(enc) = on_disk.api_key_encrypted.as_ref() {
            Some(
                crate::security::secret::decrypt_with_key(&key, enc)
                    .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
                    .map_err(|e| ProviderError::Other(format!("decrypt api_key: {}", e)))?,
            )
        } else if let Some(legacy) = on_disk.api_key.clone() {
            migrated = true;
            Some(legacy)
        } else {
            None
        };

        // Cache key + populate in-memory api_key BEFORE writing back so
        // the unlock is observable even if the migration write fails.
        *self.encryption_key.write().await = Some(key);
        {
            let mut cfg = self.config.write().await;
            cfg.api_key = plain_key.clone();
            // Pull any other fields the on-disk file has that aren't
            // already in memory; matters when `new` ran before unlock.
            cfg.provider = on_disk.provider.clone();
            cfg.endpoint = on_disk.endpoint.clone();
            cfg.model = on_disk.model.clone();
            cfg.options = on_disk.options.clone();
        }

        if migrated {
            // Atomic write the new encrypted form so the legacy plaintext
            // field disappears from disk. Failures here are non-fatal —
            // we still have the key in memory for this session.
            if let Err(e) = self.persist_locked(&plain_key, &key, &salt).await {
                tracing::warn!(error = %e, "AI key migration write failed; will retry on next save");
            } else {
                tracing::info!("Migrated AI api_key from plaintext to encrypted-at-rest");
            }
        }
        Ok(())
    }

    /// Re-encrypt the in-memory api_key under a new pincode. Called from
    /// the change_pincode flow after the new pin is verified. Returns Ok
    /// even when no api_key is set; the salt is rotated regardless so
    /// the next encryption uses the new pin's key.
    ///
    /// On failure the in-memory api_key is preserved — the caller can
    /// retry, or accept that the user will re-enter the key. The disk
    /// write isn't transactional with `auth::change_pincode`; document
    /// the (small) inconsistency window at the call site.
    pub async fn rotate(&self, _old_pin: &str, new_pin: &str) -> Result<(), ProviderError> {
        use ring::rand::{SecureRandom, SystemRandom};
        let mut salt = [0u8; 16];
        SystemRandom::new()
            .fill(&mut salt)
            .map_err(|_| ProviderError::Other("rng".to_string()))?;
        let pin = new_pin.to_string();
        let key = tokio::task::spawn_blocking(move || {
            crate::security::secret::derive_key(&pin, &salt)
                .map_err(|e| ProviderError::Other(format!("derive key: {}", e)))
        })
        .await
        .map_err(|e| ProviderError::Other(format!("derive task: {}", e)))??;

        let plain_key = self.config.read().await.api_key.clone();
        self.persist_locked(&plain_key, &key, &salt).await?;
        *self.encryption_key.write().await = Some(key);
        *self.encryption_salt.write().await = Some(salt);
        Ok(())
    }

    /// Helper: write the on-disk config with the given key + salt,
    /// encrypting `plain_key` if present. Owns the atomic-write logic
    /// so `update_config`, `unlock` (migration), and `rotate` share it.
    async fn persist_locked(
        &self,
        plain_key: &Option<String>,
        key: &[u8; 32],
        salt: &[u8; 16],
    ) -> Result<(), ProviderError> {
        let cfg = self.config.read().await.clone();
        let api_key_encrypted = if let Some(ref k) = plain_key {
            Some(
                crate::security::secret::encrypt_with_key(key, k.as_bytes(), salt)
                    .map_err(|e| ProviderError::Other(format!("encrypt api_key: {}", e)))?,
            )
        } else {
            None
        };
        let on_disk = OnDiskAiConfig {
            provider: cfg.provider,
            endpoint: cfg.endpoint,
            model: cfg.model,
            api_key: None, // never write plaintext
            api_key_encrypted,
            options: cfg.options,
        };
        let path = self.data_dir.join(AI_CONFIG_FILE);
        let dir = path
            .parent()
            .ok_or_else(|| ProviderError::Other("ai-config has no parent dir".to_string()))?;
        let dir = dir.to_path_buf();
        tokio::task::spawn_blocking(move || -> Result<(), ProviderError> {
            if !dir.exists() {
                std::fs::create_dir_all(&dir)
                    .map_err(|e| ProviderError::Other(format!("mkdir: {}", e)))?;
            }
            atomic_write_json(&path, &on_disk)
                .map_err(|e| ProviderError::Other(format!("write ai-config: {}", e)))
        })
        .await
        .map_err(|e| ProviderError::Other(format!("write task: {}", e)))??;
        Ok(())
    }

    pub async fn update_config(&self, new_config: AiConfig) -> Result<AiConfig, ProviderError> {
        if let Some(ref provider) = new_config.provider {
            match provider.as_str() {
                "ollama" => {}
                "anthropic" => {
                    // Anthropic needs an API key. Endpoint is fixed and ignored.
                    match new_config.api_key.as_deref() {
                        Some(k) if !k.trim().is_empty() => {}
                        _ => {
                            return Err(ProviderError::Other(
                                "Anthropic provider requires an api_key".to_string(),
                            ));
                        }
                    }
                }
                _ => {
                    return Err(ProviderError::Other(format!(
                        "Unsupported provider: {}. Supported: ollama, anthropic.",
                        provider
                    )));
                }
            }
        }
        // Only validate endpoint URL when set and the provider expects it.
        // Anthropic uses a fixed endpoint and ignores this field.
        if new_config.provider.as_deref() != Some("anthropic") {
            if let Some(ref endpoint) = new_config.endpoint {
                if endpoint.is_empty() {
                    return Err(ProviderError::Other("Endpoint URL must not be empty".to_string()));
                }
                validate_endpoint_url(endpoint).await?;
            }
        }

        {
            let mut config = self.config.write().await;
            *config = new_config.clone();
        }

        // Persist. If the manager has been unlocked we can encrypt the
        // api_key; otherwise we only persist the non-secret metadata
        // and leave the in-memory api_key live for the current session.
        // The auth flow normally unlocks before any update_config call,
        // so the unlocked-with-key branch is the steady state.
        let key_guard = *self.encryption_key.read().await;
        let salt_guard = *self.encryption_salt.read().await;
        let plain_key = new_config.api_key.clone();
        match (key_guard, salt_guard) {
            (Some(key), Some(salt)) => {
                self.persist_locked(&plain_key, &key, &salt).await?;
            }
            _ => {
                // Locked: persist metadata only. The encrypted blob, if
                // any, is left untouched on disk; the in-memory api_key
                // (if the caller supplied one) lives only for the
                // current process lifetime.
                self.persist_metadata_only().await?;
                if plain_key.is_some() {
                    tracing::warn!(
                        "update_config called with api_key before manager was unlocked; \
                         storing in memory only. The key will be lost on restart."
                    );
                }
            }
        }
        Ok(new_config)
    }

    /// Persist provider/endpoint/model/options without touching the
    /// encrypted api_key on disk. Used when the manager isn't unlocked
    /// and we can't encrypt-and-write a new api_key.
    async fn persist_metadata_only(&self) -> Result<(), ProviderError> {
        let cfg = self.config.read().await.clone();
        // Read the existing on-disk blob to preserve the encrypted api_key
        // (we don't want metadata-only saves to wipe the encrypted key).
        let path = self.data_dir.join(AI_CONFIG_FILE);
        let path_for_read = path.clone();
        let existing: OnDiskAiConfig = tokio::task::spawn_blocking(move || {
            if !path_for_read.exists() {
                return OnDiskAiConfig::default();
            }
            std::fs::read_to_string(&path_for_read)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default()
        })
        .await
        .map_err(|e| ProviderError::Other(format!("read task: {}", e)))?;

        let on_disk = OnDiskAiConfig {
            provider: cfg.provider,
            endpoint: cfg.endpoint,
            model: cfg.model,
            api_key: None,
            api_key_encrypted: existing.api_key_encrypted,
            options: cfg.options,
        };

        let dir = path
            .parent()
            .ok_or_else(|| ProviderError::Other("ai-config has no parent dir".to_string()))?;
        let dir = dir.to_path_buf();
        tokio::task::spawn_blocking(move || -> Result<(), ProviderError> {
            if !dir.exists() {
                std::fs::create_dir_all(&dir)
                    .map_err(|e| ProviderError::Other(format!("mkdir: {}", e)))?;
            }
            atomic_write_json(&path, &on_disk)
                .map_err(|e| ProviderError::Other(format!("write ai-config: {}", e)))
        })
        .await
        .map_err(|e| ProviderError::Other(format!("write task: {}", e)))??;
        Ok(())
    }

    pub async fn provider(&self) -> Result<Box<dyn Provider>, ProviderError> {
        let config = self.config.read().await.clone();
        match config.provider.as_deref() {
            Some("ollama") => {
                let endpoint = config.endpoint.unwrap_or_else(|| "http://localhost:11434".to_string());
                Ok(Box::new(OllamaProvider::new_with_client(endpoint, self.client.clone())))
            }
            Some("anthropic") => {
                // A salt without a key: an encrypted key is on disk, unread.
                let locked = self.encryption_key.read().await.is_none()
                    && self.encryption_salt.read().await.is_some();
                let api_key = config.api_key.ok_or(if locked {
                    ProviderError::Locked
                } else {
                    ProviderError::ConfigMissing
                })?;
                Ok(Box::new(AnthropicProvider::new_with_client(api_key, self.client.clone())))
            }
            _ => Err(ProviderError::ConfigMissing),
        }
    }

    /// §51 — embed texts for semantic search using Ollama (the only embedding
    /// provider in v1). `endpoint` is the workspace's `embedding_endpoint`;
    /// falls back to the AI config's endpoint, then localhost. Reuses the
    /// manager's shared HTTP client rather than building a new one per call.
    pub async fn embed(
        &self,
        endpoint: Option<String>,
        model: &str,
        texts: &[String],
    ) -> Result<Vec<Vec<f32>>, ProviderError> {
        let endpoint = match endpoint {
            Some(e) if !e.trim().is_empty() => e,
            _ => {
                let config = self.config.read().await.clone();
                config
                    .endpoint
                    .unwrap_or_else(|| "http://localhost:11434".to_string())
            }
        };
        let provider = OllamaProvider::new_with_client(endpoint, self.client.clone());
        provider.embed(model, texts).await
    }

    fn conversations_dir(&self, workspace_id: &str) -> PathBuf {
        if workspace_id.contains('\0') {
            tracing::warn!("workspace_id contains null bytes, replacing with empty string");
        }
        let safe_id = workspace_id
            .replace(['/', '\\'], "_")
            .replace("..", "__")
            .replace('\0', "");
        self.data_dir.join(CONVERSATIONS_DIR).join(safe_id)
    }

    pub async fn list_conversations(&self, workspace_id: &str) -> Vec<ConversationSummary> {
        let dir = self.conversations_dir(workspace_id);
        if !dir.exists() {
            return Vec::new();
        }

        let dir_clone = dir.clone();
        tokio::task::spawn_blocking(move || {
            let mut summaries = Vec::new();
            if let Ok(entries) = std::fs::read_dir(&dir_clone) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if path.extension().is_some_and(|ext| ext == "json") {
                        if let Ok(content) = std::fs::read_to_string(&path) {
                            if let Ok(conv) = serde_json::from_str::<Conversation>(&content) {
                                summaries.push(ConversationSummary::from(&conv));
                            }
                        }
                    }
                }
            }
            summaries.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
            summaries
        })
        .await
        .unwrap_or_default()
    }

    pub async fn get_conversation(&self, workspace_id: &str, id: &str) -> Option<Conversation> {
        validate_conversation_id(id).ok()?;
        let path = self.conversations_dir(workspace_id).join(format!("{}.json", id));
        if !path.exists() {
            return None;
        }
        let path_clone = path;
        tokio::task::spawn_blocking(move || {
            let content = std::fs::read_to_string(&path_clone).ok()?;
            serde_json::from_str(&content).ok()
        })
        .await
        .ok()?
    }

    pub async fn create_conversation(&self, workspace_id: &str, model: &str) -> Result<Conversation, ProviderError> {
        let conversation = Conversation::new(workspace_id, model);
        let dir = self.conversations_dir(workspace_id);
        if !dir.exists() {
            std::fs::create_dir_all(&dir)
                .map_err(|e| ProviderError::Other(format!("Failed to create conversations directory: {}", e)))?;
        }
        self.save_conversation_internal(&conversation).await?;
        Ok(conversation)
    }

    pub async fn delete_conversation(&self, workspace_id: &str, id: &str) -> bool {
        if validate_conversation_id(id).is_err() {
            return false;
        }
        let path = self.conversations_dir(workspace_id).join(format!("{}.json", id));
        let path_clone = path.clone();
        tokio::task::spawn_blocking(move || path_clone.exists() && std::fs::remove_file(path_clone).is_ok())
            .await
            .unwrap_or(false)
    }

    pub async fn save_conversation(&self, conversation: &Conversation) -> Result<(), ProviderError> {
        self.save_conversation_internal(conversation).await
    }

    async fn save_conversation_internal(&self, conversation: &Conversation) -> Result<(), ProviderError> {
        validate_conversation_id(&conversation.id)?;
        let dir = self.conversations_dir(&conversation.workspace_id);
        if !dir.exists() {
            std::fs::create_dir_all(&dir)
                .map_err(|e| ProviderError::Other(format!("Failed to create conversations directory: {}", e)))?;
        }
        let path = dir.join(format!("{}.json", conversation.id));
        let conv_clone = conversation.clone();
        tokio::task::spawn_blocking(move || {
            atomic_write_json(&path, &conv_clone)
                .map_err(|e| ProviderError::Other(format!("Failed to save conversation: {}", e)))
        })
        .await
        .map_err(|e| ProviderError::Other(format!("Task error: {}", e)))??;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::conversation::Message;

    fn temp_dir() -> (tempfile::TempDir, std::path::PathBuf) {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().to_path_buf();
        (tmp, path)
    }

    #[tokio::test]
    async fn test_config_default() {
        let (_tmp, path) = temp_dir();
        let mgr = AiManager::from_config(path, AiConfig::default());
        let config = mgr.config().await;
        assert!(config.provider.is_none());
        assert!(config.endpoint.is_none());
        assert!(config.model.is_none());
    }

    #[tokio::test]
    async fn test_unlock_then_persist_encrypts_api_key() {
        // After unlock, update_config writes the api_key as an encrypted
        // blob — the plaintext never lands on disk.
        let (_tmp, path) = temp_dir();
        let mgr = AiManager::new(path.clone()).await;
        mgr.unlock("1234").await.unwrap();
        assert!(mgr.is_unlocked().await);

        let cfg = AiConfig {
            provider: Some("anthropic".to_string()),
            endpoint: None,
            model: Some("claude-3-5-sonnet".to_string()),
            api_key: Some("sk-ant-test".to_string()),
            options: None,
        };
        mgr.update_config(cfg).await.unwrap();

        let on_disk = std::fs::read_to_string(path.join(AI_CONFIG_FILE)).unwrap();
        assert!(
            !on_disk.contains("sk-ant-test"),
            "plaintext api_key must not appear on disk: {}",
            on_disk
        );
        assert!(
            on_disk.contains("api_key_encrypted"),
            "encrypted form should be present: {}",
            on_disk
        );
    }

    #[tokio::test]
    async fn test_unlock_decrypts_existing_api_key() {
        // Persist with pin "1234", then construct a fresh manager and
        // unlock with the same pin — the api_key comes back plaintext.
        let (_tmp, path) = temp_dir();
        {
            let mgr = AiManager::new(path.clone()).await;
            mgr.unlock("1234").await.unwrap();
            let cfg = AiConfig {
                provider: Some("anthropic".to_string()),
                endpoint: None,
                model: Some("claude-3-5-sonnet".to_string()),
                api_key: Some("sk-ant-roundtrip".to_string()),
                options: None,
            };
            mgr.update_config(cfg).await.unwrap();
        }

        let mgr2 = AiManager::new(path).await;
        // Before unlock, api_key in memory is None (we can't decrypt yet).
        assert!(mgr2.config().await.api_key.is_none());
        mgr2.unlock("1234").await.unwrap();
        assert_eq!(
            mgr2.config().await.api_key.as_deref(),
            Some("sk-ant-roundtrip")
        );
    }

    #[tokio::test]
    async fn test_unlock_with_wrong_pin_fails() {
        let (_tmp, path) = temp_dir();
        {
            let mgr = AiManager::new(path.clone()).await;
            mgr.unlock("1234").await.unwrap();
            mgr.update_config(AiConfig {
                provider: Some("anthropic".to_string()),
                endpoint: None,
                model: Some("c".to_string()),
                api_key: Some("sk-secret".to_string()),
                options: None,
            })
            .await
            .unwrap();
        }
        let mgr2 = AiManager::new(path).await;
        let result = mgr2.unlock("9999").await;
        assert!(result.is_err(), "wrong pin must fail to decrypt");
    }

    #[tokio::test]
    async fn test_unlock_migrates_legacy_plaintext_api_key() {
        // Simulate an old install: ai-config.json with a plaintext
        // api_key field, no api_key_encrypted. On unlock, the manager
        // should accept it AND rewrite the file with the encrypted form.
        let (_tmp, path) = temp_dir();
        let legacy = serde_json::json!({
            "provider": "anthropic",
            "endpoint": null,
            "model": "claude-3-5-sonnet",
            "api_key": "sk-ant-legacy",
            "options": null
        });
        std::fs::write(
            path.join(AI_CONFIG_FILE),
            serde_json::to_string_pretty(&legacy).unwrap(),
        )
        .unwrap();

        let mgr = AiManager::new(path.clone()).await;
        mgr.unlock("1234").await.unwrap();

        // In-memory api_key is the migrated value.
        assert_eq!(
            mgr.config().await.api_key.as_deref(),
            Some("sk-ant-legacy")
        );

        // On disk the plaintext field is gone and the encrypted form
        // is present.
        let on_disk = std::fs::read_to_string(path.join(AI_CONFIG_FILE)).unwrap();
        assert!(
            !on_disk.contains("sk-ant-legacy"),
            "plaintext api_key must be removed after migration: {}",
            on_disk
        );
        assert!(on_disk.contains("api_key_encrypted"));
    }

    #[tokio::test]
    async fn test_rotate_re_encrypts_under_new_pin() {
        let (_tmp, path) = temp_dir();
        let mgr = AiManager::new(path.clone()).await;
        mgr.unlock("1234").await.unwrap();
        mgr.update_config(AiConfig {
            provider: Some("anthropic".to_string()),
            endpoint: None,
            model: Some("c".to_string()),
            api_key: Some("sk-rotation".to_string()),
            options: None,
        })
        .await
        .unwrap();

        // Rotate to new pin.
        mgr.rotate("1234", "5678").await.unwrap();

        // Fresh manager: old pin no longer decrypts.
        let mgr2 = AiManager::new(path.clone()).await;
        assert!(mgr2.unlock("1234").await.is_err());

        // New pin does.
        let mgr3 = AiManager::new(path).await;
        mgr3.unlock("5678").await.unwrap();
        assert_eq!(
            mgr3.config().await.api_key.as_deref(),
            Some("sk-rotation")
        );
    }

    #[tokio::test]
    async fn test_locked_update_config_does_not_write_plaintext_to_disk() {
        // If someone calls update_config without first unlocking, the
        // metadata should persist but the api_key must NOT land on disk
        // in plaintext — that would defeat the whole point.
        let (_tmp, path) = temp_dir();
        let mgr = AiManager::new(path.clone()).await;
        assert!(!mgr.is_unlocked().await);

        mgr.update_config(AiConfig {
            provider: Some("anthropic".to_string()),
            endpoint: None,
            model: Some("c".to_string()),
            api_key: Some("sk-should-not-land".to_string()),
            options: None,
        })
        .await
        .unwrap();

        let on_disk = std::fs::read_to_string(path.join(AI_CONFIG_FILE)).unwrap();
        assert!(
            !on_disk.contains("sk-should-not-land"),
            "plaintext api_key leaked to disk when manager was locked: {}",
            on_disk
        );
    }

    #[tokio::test]
    async fn test_config_update_and_persist() {
        let (_tmp, path) = temp_dir();
        let mgr = AiManager::from_config(path.clone(), AiConfig::default());
        
        let new_config = AiConfig {
            provider: Some("ollama".to_string()),
            endpoint: Some("http://localhost:11434".to_string()),
            model: Some("llama3.2".to_string()),
            api_key: None,
            options: None,
        };
        
        let result = mgr.update_config(new_config.clone()).await;
        assert!(result.is_ok(), "Config update should succeed");
        
        let config = mgr.config().await;
        assert_eq!(config.provider.as_deref(), Some("ollama"));
        assert_eq!(config.endpoint.as_deref(), Some("http://localhost:11434"));
        assert_eq!(config.model.as_deref(), Some("llama3.2"));
        
        let config_path = path.join(".ai-config.json");
        assert!(config_path.exists(), "Config file should be persisted");
    }

    #[tokio::test]
    async fn test_config_validation_rejects_invalid_provider() {
        let (_tmp, path) = temp_dir();
        let mgr = AiManager::from_config(path, AiConfig::default());
        
        let bad_config = AiConfig {
            provider: Some("openai".to_string()),
            endpoint: Some("http://localhost:11434".to_string()),
            model: None,
            api_key: None,
            options: None,
        };
        
        let result = mgr.update_config(bad_config).await;
        assert!(result.is_err());
        let err = result.unwrap_err();
        assert!(err.to_string().contains("Unsupported provider"));
    }

    #[tokio::test]
    async fn test_config_validation_rejects_empty_endpoint() {
        let (_tmp, path) = temp_dir();
        let mgr = AiManager::from_config(path, AiConfig::default());
        
        let bad_config = AiConfig {
            provider: Some("ollama".to_string()),
            endpoint: Some("".to_string()),
            model: None,
            api_key: None,
            options: None,
        };
        
        let result = mgr.update_config(bad_config).await;
        assert!(result.is_err());
    }

    #[tokio::test]
    async fn test_config_validation_rejects_non_http_endpoint() {
        let (_tmp, path) = temp_dir();
        let mgr = AiManager::from_config(path, AiConfig::default());
        
        let bad_config = AiConfig {
            provider: Some("ollama".to_string()),
            endpoint: Some("ftp://localhost:11434".to_string()),
            model: None,
            api_key: None,
            options: None,
        };
        
        let result = mgr.update_config(bad_config).await;
        assert!(result.is_err());
        let err = result.unwrap_err();
        assert!(err.to_string().contains("http or https"));
    }

    #[tokio::test]
    async fn test_validate_endpoint_url_allows_localhost() {
        assert!(validate_endpoint_url("http://localhost:11434").await.is_ok());
        assert!(validate_endpoint_url("http://127.0.0.1:11434").await.is_ok());
        assert!(validate_endpoint_url("http://[::1]:11434").await.is_ok());
    }

    #[tokio::test]
    async fn test_validate_endpoint_url_rejects_private_ips() {
        assert!(validate_endpoint_url("http://10.0.0.1:11434").await.is_err());
        assert!(validate_endpoint_url("http://172.16.0.1:11434").await.is_err());
        assert!(validate_endpoint_url("http://192.168.1.1:11434").await.is_err());
        assert!(validate_endpoint_url("http://169.254.1.1:11434").await.is_err());
    }

    #[tokio::test]
    async fn test_validate_endpoint_url_rejects_internal_domains() {
        assert!(validate_endpoint_url("http://host.local:11434").await.is_err());
        assert!(validate_endpoint_url("http://host.internal:11434").await.is_err());
        assert!(validate_endpoint_url("http://host.localhost:11434").await.is_err());
    }

    #[tokio::test]
    async fn test_validate_endpoint_url_allows_container_runtime_host_names() {
        assert!(validate_endpoint_url("http://host.containers.internal:11434").await.is_ok());
        assert!(validate_endpoint_url("http://host.docker.internal:11434").await.is_ok());
        assert!(validate_endpoint_url("http://HOST.CONTAINERS.INTERNAL:11434").await.is_ok());
    }

    #[tokio::test]
    async fn test_validate_endpoint_url_rejects_invalid_urls() {
        assert!(validate_endpoint_url("not-a-url").await.is_err());
        assert!(validate_endpoint_url("://missing-scheme").await.is_err());
    }

    // Per-IP / per-policy classification tests live in
    // `security::url::tests` now; this module only keeps the wiring
    // tests above (does `validate_endpoint_url` route through the AI
    // policy correctly?) plus the unresolvable-host integration check
    // below.

    #[tokio::test]
    async fn test_validate_endpoint_url_rejects_unresolvable_host() {
        // A hostname that can't resolve fails closed. `.invalid` is
        // reserved by RFC 6761 as non-resolvable so this test is
        // network-independent.
        let result = validate_endpoint_url("http://nonexistent.invalid:11434").await;
        assert!(result.is_err());
    }

    #[tokio::test]
    async fn test_provider_factory_returns_ollama() {
        let (_tmp, path) = temp_dir();
        let config = AiConfig {
            provider: Some("ollama".to_string()),
            endpoint: Some("http://localhost:11434".to_string()),
            model: Some("llama3.2".to_string()),
            api_key: None,
            options: None,
        };
        let mgr = AiManager::from_config(path, config);
        let provider = mgr.provider().await;
        assert!(provider.is_ok(), "Should return OllamaProvider when configured");
    }

    #[tokio::test]
    async fn test_provider_factory_returns_error_when_unconfigured() {
        let (_tmp, path) = temp_dir();
        let mgr = AiManager::from_config(path, AiConfig::default());
        let result = mgr.provider().await;
        assert!(result.is_err());
        let err = result.err().unwrap();
        assert!(matches!(err, ProviderError::ConfigMissing), "Expected ConfigMissing");
    }

    #[tokio::test]
    async fn test_conversation_crud() {
        let (_tmp, path) = temp_dir();
        let mgr = AiManager::from_config(path, AiConfig::default());
        let workspace_id = "test-workspace";
        
        let conversations = mgr.list_conversations(workspace_id).await;
        assert!(conversations.is_empty());
        
        let conv = mgr.create_conversation(workspace_id, "llama3.2").await.unwrap();
        assert_eq!(conv.workspace_id, workspace_id);
        assert_eq!(conv.model, "llama3.2");
        assert!(conv.messages.is_empty());
        assert!(conv.title.is_none());
        
        let listed = mgr.list_conversations(workspace_id).await;
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, conv.id);
        assert_eq!(listed[0].model, "llama3.2");
        
        let fetched = mgr.get_conversation(workspace_id, &conv.id).await;
        assert!(fetched.is_some());
        assert_eq!(fetched.unwrap().id, conv.id);
        
        let deleted = mgr.delete_conversation(workspace_id, &conv.id).await;
        assert!(deleted);
        
        let fetched = mgr.get_conversation(workspace_id, &conv.id).await;
        assert!(fetched.is_none());
        
        let listed = mgr.list_conversations(workspace_id).await;
        assert!(listed.is_empty());
    }

    #[tokio::test]
    async fn test_save_conversation_with_messages() {
        let (_tmp, path) = temp_dir();
        let mgr = AiManager::from_config(path, AiConfig::default());
        let workspace_id = "test-workspace";
        
        let mut conv = mgr.create_conversation(workspace_id, "llama3.2").await.unwrap();
        
        conv.messages.push(Message {
            role: "user".to_string(),
            content: "Hello".to_string(),
            token_count: None,
            context_notes: None,
            tool_calls: None,
            tool_call_id: None,
            tool_results: None,
        });
        conv.messages.push(Message {
            role: "assistant".to_string(),
            content: "Hi there!".to_string(),
            token_count: Some(crate::ai::conversation::TokenCount {
                prompt: 5,
                completion: 3,
            }),
            context_notes: None,
            tool_calls: None,
            tool_call_id: None,
            tool_results: None,
        });
        conv.title = Some("Test conversation".to_string());
        
        mgr.save_conversation(&conv).await.unwrap();
        
        let fetched = mgr.get_conversation(workspace_id, &conv.id).await.unwrap();
        assert_eq!(fetched.messages.len(), 2);
        assert_eq!(fetched.messages[0].role, "user");
        assert_eq!(fetched.messages[0].content, "Hello");
        assert_eq!(fetched.messages[1].role, "assistant");
        assert_eq!(fetched.messages[1].content, "Hi there!");
        assert_eq!(fetched.title.as_deref(), Some("Test conversation"));
    }

    #[tokio::test]
    async fn test_delete_nonexistent_conversation() {
        let (_tmp, path) = temp_dir();
        let mgr = AiManager::from_config(path, AiConfig::default());
        let deleted = mgr.delete_conversation("ws", "nonexistent-id").await;
        assert!(!deleted);
    }

    #[tokio::test]
    async fn test_conversations_are_workspace_scoped() {
        let (_tmp, path) = temp_dir();
        let mgr = AiManager::from_config(path, AiConfig::default());
        
        let conv_ws1 = mgr.create_conversation("ws-1", "llama3.2").await.unwrap();
        let conv_ws2 = mgr.create_conversation("ws-2", "mistral").await.unwrap();
        
        let ws1_list = mgr.list_conversations("ws-1").await;
        assert_eq!(ws1_list.len(), 1);
        assert_eq!(ws1_list[0].id, conv_ws1.id);
        
        let ws2_list = mgr.list_conversations("ws-2").await;
        assert_eq!(ws2_list.len(), 1);
        assert_eq!(ws2_list[0].id, conv_ws2.id);
        
        let empty_ws = mgr.list_conversations("ws-3").await;
        assert!(empty_ws.is_empty());
    }

    #[test]
    fn test_validate_conversation_id_rejects_traversal() {
        assert!(validate_conversation_id("../etc/passwd").is_err());
        assert!(validate_conversation_id("foo/bar").is_err());
        assert!(validate_conversation_id("foo\\bar").is_err());
        assert!(validate_conversation_id("id\0injection").is_err());
        assert!(validate_conversation_id("").is_err());
        assert!(validate_conversation_id("valid-uuid-here").is_ok());
    }

    #[tokio::test]
    async fn test_get_conversation_rejects_traversal_id() {
        let (_tmp, path) = temp_dir();
        let mgr = AiManager::from_config(path, AiConfig::default());
        
        assert!(mgr.get_conversation("ws", "../etc/passwd").await.is_none());
        assert!(mgr.get_conversation("ws", "foo/bar").await.is_none());
    }

    #[tokio::test]
    async fn a_stored_key_is_locked_after_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let manager = AiManager::new(dir.path().to_path_buf()).await;
        manager.unlock("123456").await.unwrap();
        let config = AiConfig {
            provider: Some("anthropic".into()),
            api_key: Some("sk-test".into()),
            ..Default::default()
        };
        manager.update_config(config).await.unwrap();

        let restarted = AiManager::new(dir.path().to_path_buf()).await;
        assert!(matches!(restarted.provider().await.err(), Some(ProviderError::Locked)));
        restarted.unlock("123456").await.unwrap();
        assert!(restarted.provider().await.is_ok());
    }

    #[tokio::test]
    async fn test_delete_conversation_rejects_traversal_id() {
        let (_tmp, path) = temp_dir();
        let mgr = AiManager::from_config(path, AiConfig::default());
        
        assert!(!mgr.delete_conversation("ws", "../etc/passwd").await);
        assert!(!mgr.delete_conversation("ws", "foo/bar").await);
    }

    #[test]
    fn test_conversations_dir_strips_null_bytes() {
        let (_tmp, path) = temp_dir();
        let mgr = AiManager::from_config(path, AiConfig::default());
        // Null bytes should be stripped from the workspace ID
        let dir = mgr.conversations_dir("ws\0id");
        let dir_str = dir.to_string_lossy();
        assert!(!dir_str.contains('\0'), "conversations_dir should not contain null bytes: {}", dir_str);
    }
}
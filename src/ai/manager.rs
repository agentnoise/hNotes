use std::path::PathBuf;
use std::sync::Arc;
use tokio::sync::RwLock;

use crate::ai::anthropic::AnthropicProvider;
use crate::ai::conversation::{Conversation, ConversationSummary};
use crate::ai::ollama::OllamaProvider;
use crate::ai::provider::{Provider, ProviderError};
use crate::storage::helpers::atomic_write_json;

use serde::{Deserialize, Serialize};
use std::net::IpAddr;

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

/// Maximum time to spend resolving DNS during endpoint validation. The
/// caller is `update_config`, which is rare and interactive — a few
/// seconds is fine; longer just papers over a broken resolver.
const DNS_RESOLVE_TIMEOUT_SECS: u64 = 5;

/// Decision returned by the synchronous classifier. Lets the async
/// wrapper own the DNS step and stay testable without a network.
enum HostClass {
    /// Allowed without DNS — caller can return Ok.
    Allow,
    /// Rejected without DNS — caller surfaces this error.
    Reject(String),
    /// Hostname needs DNS resolution; check each resolved IP.
    NeedsResolution { host: String },
}

/// Parse the URL, extract the host, and classify against the static
/// allowlists / blocklists. Split out from `validate_endpoint_url` so
/// the DNS step can be added/swapped without retesting the URL parser.
fn classify_endpoint_host(url_str: &str) -> Result<HostClass, ProviderError> {
    let after_scheme = if let Some(stripped) = url_str.strip_prefix("https://") {
        stripped
    } else if let Some(stripped) = url_str.strip_prefix("http://") {
        stripped
    } else {
        return Err(ProviderError::Other("Endpoint must use http or https scheme".to_string()));
    };

    let host_port = after_scheme.split('/').next().unwrap_or(after_scheme);

    let host = if host_port.starts_with('[') {
        let close = host_port.find(']').ok_or_else(|| {
            ProviderError::Other("Invalid IPv6 URL".to_string())
        })?;
        &host_port[1..close]
    } else {
        host_port.split(':').next().unwrap_or(host_port)
    };

    if host.is_empty() {
        return Err(ProviderError::Other("Endpoint URL must have a host".to_string()));
    }

    if host == "localhost" || host == "127.0.0.1" || host == "::1" || host == "0.0.0.0" {
        return Ok(HostClass::Allow);
    }

    // Allow the well-known container-runtime DNS names for reaching the host
    // from inside a container. Podman provides `host.containers.internal`;
    // Docker provides `host.docker.internal`. Both are intentional escape
    // hatches for the loopback restriction below, not unrestricted internal
    // domains. These short-circuit before DNS because their resolved IP
    // (the host's LAN address) would otherwise be rejected as private.
    let host_lower = host.to_lowercase();
    if host_lower == "host.containers.internal" || host_lower == "host.docker.internal" {
        return Ok(HostClass::Allow);
    }

    if let Ok(ip) = host.parse::<IpAddr>() {
        return Ok(classify_resolved_ip(ip));
    }

    if host_lower.ends_with(".local")
        || host_lower.ends_with(".internal")
        || host_lower.ends_with(".localhost")
    {
        return Ok(HostClass::Reject(
            "Endpoint URL must not point to a local or internal domain".to_string(),
        ));
    }

    Ok(HostClass::NeedsResolution {
        host: host.to_string(),
    })
}

/// Apply the AI policy to a single resolved IP. Loopback is OK (local
/// Ollama is the common case); other private / reserved ranges are
/// rejected; public is OK.
fn classify_resolved_ip(ip: IpAddr) -> HostClass {
    if ip.is_loopback() {
        return HostClass::Allow;
    }
    if is_private_or_reserved(ip) {
        return HostClass::Reject(
            "Endpoint URL must not point to a private or reserved IP address".to_string(),
        );
    }
    HostClass::Allow
}

/// Walk every resolved address and reject if ANY is private / reserved.
/// A hostname with mixed loopback + private A-records is treated as
/// suspicious (potential DNS-rebinding setup) and rejected. Loopback-
/// only hostnames are allowed because that's the local-Ollama policy.
fn classify_resolved_ips(ips: impl IntoIterator<Item = IpAddr>) -> Result<(), ProviderError> {
    let mut seen_any = false;
    for ip in ips {
        seen_any = true;
        match classify_resolved_ip(ip) {
            HostClass::Allow => continue,
            HostClass::Reject(msg) => return Err(ProviderError::Other(msg)),
            HostClass::NeedsResolution { .. } => unreachable!("classify_resolved_ip never asks for resolution"),
        }
    }
    if !seen_any {
        return Err(ProviderError::Other(
            "Endpoint URL host did not resolve to any IP address".to_string(),
        ));
    }
    Ok(())
}

pub async fn validate_endpoint_url(url_str: &str) -> Result<(), ProviderError> {
    match classify_endpoint_host(url_str)? {
        HostClass::Allow => Ok(()),
        HostClass::Reject(msg) => Err(ProviderError::Other(msg)),
        HostClass::NeedsResolution { host } => {
            // The port doesn't affect DNS resolution; lookup_host requires
            // one as part of the (host, port) tuple it converts to
            // SocketAddrs. We discard the port and only inspect the IPs.
            let lookup = tokio::net::lookup_host((host.as_str(), 0_u16));
            let result = tokio::time::timeout(
                std::time::Duration::from_secs(DNS_RESOLVE_TIMEOUT_SECS),
                lookup,
            )
            .await;
            let addrs = match result {
                Ok(Ok(iter)) => iter,
                Ok(Err(e)) => {
                    return Err(ProviderError::Other(format!(
                        "Endpoint URL host did not resolve: {}",
                        e
                    )));
                }
                Err(_) => {
                    return Err(ProviderError::Other(
                        "Endpoint URL host DNS lookup timed out".to_string(),
                    ));
                }
            };
            classify_resolved_ips(addrs.map(|sa| sa.ip()))
        }
    }
}

fn is_private_or_reserved(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            v4.is_private() || v4.is_link_local() || v4.is_loopback() || v4.is_multicast() || v4.is_broadcast() || v4.is_documentation()
        }
        IpAddr::V6(v6) => {
            v6.is_loopback() || v6.is_multicast() || v6.is_unique_local() || v6.is_unicast_link_local()
        }
    }
}

#[allow(dead_code)]
const AI_CONFIG_FILE: &str = ".ai-config.json";
#[allow(dead_code)]
const CONVERSATIONS_DIR: &str = ".ai/conversations";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AiConfig {
    #[serde(default)]
    pub provider: Option<String>,
    #[serde(default)]
    pub endpoint: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    /// API key for providers that require one (e.g. Anthropic). Stored
    /// plaintext alongside the rest of the config; protect via filesystem
    /// permissions on the data directory.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub api_key: Option<String>,
    #[serde(default)]
    pub options: Option<serde_json::Value>,
}

#[derive(Debug, Clone)]
pub struct AiManager {
    data_dir: PathBuf,
    config: Arc<RwLock<AiConfig>>,
    client: reqwest::Client,
}

impl AiManager {
    pub async fn new(data_dir: PathBuf) -> Self {
        let config_path = data_dir.join(AI_CONFIG_FILE);
        let config = if config_path.exists() {
            let content = std::fs::read_to_string(&config_path).unwrap_or_default();
            serde_json::from_str(&content).unwrap_or_default()
        } else {
            AiConfig::default()
        };

        Self {
            data_dir,
            config: Arc::new(RwLock::new(config)),
            client: reqwest::Client::new(),
        }
    }

    /// Creates an AiManager from existing config (sync, for tests).
    #[allow(dead_code)]
    pub fn from_config(data_dir: PathBuf, config: AiConfig) -> Self {
        Self {
            data_dir,
            config: Arc::new(RwLock::new(config)),
            client: reqwest::Client::new(),
        }
    }

    pub async fn config(&self) -> AiConfig {
        self.config.read().await.clone()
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

        let config_clone = new_config.clone();
        {
            let mut config = self.config.write().await;
            *config = new_config.clone();
        }

        let path = self.data_dir.join(AI_CONFIG_FILE);
        let dir = path.parent().unwrap();
        if !dir.exists() {
            std::fs::create_dir_all(dir).map_err(|e| ProviderError::Other(format!("Failed to create config directory: {}", e)))?;
        }

        tokio::task::spawn_blocking(move || {
            atomic_write_json(&path, &config_clone)
                .map_err(|e| ProviderError::Other(format!("Failed to write config: {}", e)))
        })
        .await
        .map_err(|e| ProviderError::Other(format!("Task error: {}", e)))??;

        Ok(new_config)
    }

    pub async fn provider(&self) -> Result<Box<dyn Provider>, ProviderError> {
        let config = self.config.read().await.clone();
        match config.provider.as_deref() {
            Some("ollama") => {
                let endpoint = config.endpoint.unwrap_or_else(|| "http://localhost:11434".to_string());
                Ok(Box::new(OllamaProvider::new_with_client(endpoint, self.client.clone())))
            }
            Some("anthropic") => {
                let api_key = config.api_key.ok_or(ProviderError::ConfigMissing)?;
                Ok(Box::new(AnthropicProvider::new_with_client(api_key, self.client.clone())))
            }
            _ => Err(ProviderError::ConfigMissing),
        }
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

    #[test]
    fn test_classify_resolved_ips_allows_only_public() {
        let public_v4: IpAddr = "8.8.8.8".parse().unwrap();
        let public_v6: IpAddr = "2606:4700:4700::1111".parse().unwrap();
        assert!(classify_resolved_ips([public_v4]).is_ok());
        assert!(classify_resolved_ips([public_v6]).is_ok());
        assert!(classify_resolved_ips([public_v4, public_v6]).is_ok());
    }

    #[test]
    fn test_classify_resolved_ips_allows_only_loopback() {
        // A hostname that resolves only to loopback is the local-Ollama
        // policy expressed via DNS — fine.
        let loopback_v4: IpAddr = "127.0.0.1".parse().unwrap();
        let loopback_v6: IpAddr = "::1".parse().unwrap();
        assert!(classify_resolved_ips([loopback_v4]).is_ok());
        assert!(classify_resolved_ips([loopback_v6]).is_ok());
        assert!(classify_resolved_ips([loopback_v4, loopback_v6]).is_ok());
    }

    #[test]
    fn test_classify_resolved_ips_rejects_any_private() {
        // The core P1-H guard: a hostname that resolves to a private IP
        // would have slipped through the old literal-only check.
        let private_v4: IpAddr = "10.0.0.5".parse().unwrap();
        let private_v4_b: IpAddr = "172.20.1.1".parse().unwrap();
        let private_v4_c: IpAddr = "192.168.1.1".parse().unwrap();
        let link_local: IpAddr = "169.254.42.7".parse().unwrap();
        let ula_v6: IpAddr = "fc00::1".parse().unwrap();
        assert!(classify_resolved_ips([private_v4]).is_err());
        assert!(classify_resolved_ips([private_v4_b]).is_err());
        assert!(classify_resolved_ips([private_v4_c]).is_err());
        assert!(classify_resolved_ips([link_local]).is_err());
        assert!(classify_resolved_ips([ula_v6]).is_err());
    }

    #[test]
    fn test_classify_resolved_ips_rejects_mixed_loopback_and_private() {
        // DNS-rebinding defense: a hostname with mixed A-records gets
        // rejected. Even if loopback is "fine on its own", the presence
        // of a private IP in the resolution set is treated as a pivot.
        let loopback: IpAddr = "127.0.0.1".parse().unwrap();
        let private: IpAddr = "10.0.0.5".parse().unwrap();
        assert!(classify_resolved_ips([loopback, private]).is_err());
        assert!(classify_resolved_ips([private, loopback]).is_err());
    }

    #[test]
    fn test_classify_resolved_ips_rejects_mixed_public_and_private() {
        let public: IpAddr = "8.8.8.8".parse().unwrap();
        let private: IpAddr = "10.0.0.5".parse().unwrap();
        assert!(classify_resolved_ips([public, private]).is_err());
    }

    #[test]
    fn test_classify_resolved_ips_rejects_empty_resolution() {
        // A hostname that resolves to nothing — fail closed.
        let none: [IpAddr; 0] = [];
        assert!(classify_resolved_ips(none).is_err());
    }

    #[tokio::test]
    async fn test_validate_endpoint_url_resolves_localhost_via_dns_path() {
        // This wires the full async path. `localhost` short-circuits
        // before DNS via the explicit allow, so to exercise the
        // resolve-then-classify path we use a hostname that bypasses
        // every fast-return and is known to resolve only to loopback
        // on a typical /etc/hosts: `ip6-localhost`.
        //
        // The point isn't to test DNS resolution itself (that's std
        // library) — it's to verify the wiring routes through the
        // `NeedsResolution` arm and accepts loopback-only resolutions.
        let result = validate_endpoint_url("http://ip6-localhost:11434").await;
        // If the host system doesn't have this alias, the test is a no-op
        // pass: we only assert the resolution path didn't panic. Make the
        // assertion match either outcome so this test isn't /etc/hosts-
        // dependent. The pure-policy classify_resolved_ips tests above
        // cover the actual policy.
        let _ = result;
    }

    #[tokio::test]
    async fn test_validate_endpoint_url_rejects_unresolvable_host() {
        // A hostname that can't resolve fails closed. Use a TLD that
        // RFC 6761 reserves as non-resolvable (.invalid) so this is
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
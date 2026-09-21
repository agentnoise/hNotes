//! §70 plugin store — curated, signed, static registry.
//!
//! The "store backend" is just files on a CDN/Pages: a `registry.json` index
//! plus a detached Ed25519 signature (`registry.json.sig`, base64). This module
//! is the **thin backend proxy** (§70 "backend vs client split"): it fetches the
//! index, verifies the signature against a configured trusted public key, caches
//! it with a TTL, and serves the parsed list to the client. Signature + sha256
//! verification live here (server-side), not in the browser, so a tampered index
//! is rejected before anything is listed or installed. Signing is for
//! **integrity/authenticity**, not a trust tier — every plugin is the same
//! sandboxed §36/§69 WASM runtime.

use std::sync::{OnceLock, RwLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

/// One installable version of a plugin.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RegistryVersion {
    pub version: String,
    /// Minimum host version required to run this build.
    #[serde(default)]
    pub min_host: Option<String>,
    /// URL of the plugin ZIP (the same package §36 installs).
    pub download: String,
    /// Hex-encoded SHA-256 of the ZIP, verified on download.
    pub sha256: String,
}

/// A plugin summary as listed in the registry index.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RegistryPlugin {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub icon: Option<String>,
    /// Requested permissions, shown before install (same §36 badges).
    #[serde(default)]
    pub permissions: Vec<String>,
    pub latest: String,
    #[serde(default)]
    pub versions: Vec<RegistryVersion>,
}

/// The registry index (`registry.json`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Registry {
    pub schema: u32,
    #[serde(default)]
    pub updated: String,
    #[serde(default)]
    pub plugins: Vec<RegistryPlugin>,
}

fn b64_decode(s: &str) -> Result<Vec<u8>, String> {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD
        .decode(s.trim())
        .map_err(|e| format!("invalid base64: {e}"))
}

/// Hex-encode bytes (lowercase).
pub fn to_hex(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        s.push_str(&format!("{:02x}", b));
    }
    s
}

/// SHA-256 of `bytes`, lowercase hex.
pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = ring::digest::digest(&ring::digest::SHA256, bytes);
    to_hex(digest.as_ref())
}

/// Whether `bytes` hashes to `expected_hex` (case-insensitive).
pub fn verify_sha256(bytes: &[u8], expected_hex: &str) -> bool {
    sha256_hex(bytes).eq_ignore_ascii_case(expected_hex.trim())
}

/// Dotted-version comparison: is `a` >= `b`? Compares numeric components
/// left-to-right (so 0.10 > 0.9); non-numeric/pre-release suffixes parse as 0.
/// Used for the registry `min_host` gate.
pub fn version_gte(a: &str, b: &str) -> bool {
    fn parts(s: &str) -> Vec<u64> {
        s.trim()
            .split('.')
            .map(|p| p.trim().parse::<u64>().unwrap_or(0))
            .collect()
    }
    let (va, vb) = (parts(a), parts(b));
    for i in 0..va.len().max(vb.len()) {
        let x = va.get(i).copied().unwrap_or(0);
        let y = vb.get(i).copied().unwrap_or(0);
        if x != y {
            return x > y;
        }
    }
    true
}

/// Verify a detached Ed25519 `signature_b64` over `message` with a base64
/// `public_key_b64`. `Ok(())` iff the signature is valid.
pub fn verify_ed25519(
    message: &[u8],
    signature_b64: &str,
    public_key_b64: &str,
) -> Result<(), String> {
    let pubkey = b64_decode(public_key_b64).map_err(|e| format!("public key: {e}"))?;
    let sig = b64_decode(signature_b64).map_err(|e| format!("signature: {e}"))?;
    let key = ring::signature::UnparsedPublicKey::new(&ring::signature::ED25519, pubkey);
    key.verify(message, &sig)
        .map_err(|_| "signature verification failed".to_string())
}

/// Parse the registry index JSON.
pub fn parse_registry(bytes: &[u8]) -> Result<Registry, String> {
    serde_json::from_slice(bytes).map_err(|e| format!("invalid registry.json: {e}"))
}

/// Verify a signed index and parse it: the whole trust decision in one place.
pub fn verify_and_parse(
    registry_bytes: &[u8],
    signature_b64: &str,
    public_key_b64: &str,
) -> Result<Registry, String> {
    verify_ed25519(registry_bytes, signature_b64, public_key_b64)?;
    parse_registry(registry_bytes)
}

struct Cached {
    registry: Registry,
    fetched_at: Instant,
}

/// The backend registry client: a single configured source (v1) + a TTL cache.
pub struct PluginRegistry {
    /// Base URL of `registry.json`. Empty = no registry configured (disabled).
    url: String,
    /// Trusted Ed25519 public key (base64) for this source.
    public_key_b64: String,
    http: reqwest::Client,
    cache: RwLock<Option<Cached>>,
    ttl: Duration,
}

impl PluginRegistry {
    pub fn new(url: String, public_key_b64: String) -> Self {
        Self {
            url: url.trim().to_string(),
            public_key_b64: public_key_b64.trim().to_string(),
            http: reqwest::Client::new(),
            cache: RwLock::new(None),
            ttl: Duration::from_secs(900), // 15 min
        }
    }

    /// True when a source URL + trusted key are configured.
    pub fn is_configured(&self) -> bool {
        !self.url.is_empty() && !self.public_key_b64.is_empty()
    }

    /// The registry index, from cache when fresh (unless `force`). Fetches +
    /// verifies on a miss. Errors when not configured or verification fails.
    pub async fn get(&self, force: bool) -> Result<Registry, String> {
        if !self.is_configured() {
            return Err("no plugin registry is configured".to_string());
        }
        if !force {
            if let Ok(guard) = self.cache.read() {
                if let Some(c) = guard.as_ref() {
                    if c.fetched_at.elapsed() < self.ttl {
                        return Ok(c.registry.clone());
                    }
                }
            }
        }
        let registry = self.fetch_and_verify().await?;
        if let Ok(mut guard) = self.cache.write() {
            *guard = Some(Cached {
                registry: registry.clone(),
                fetched_at: Instant::now(),
            });
        }
        Ok(registry)
    }

    /// Download raw bytes from a URL (e.g. a plugin package). Caller verifies
    /// the sha256; there is no host restriction (packages may live anywhere).
    pub async fn fetch_bytes(&self, url: &str) -> Result<Vec<u8>, String> {
        let body = self
            .http
            .get(url)
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .map_err(|e| format!("download failed: {e}"))?
            .bytes()
            .await
            .map_err(|e| format!("reading download: {e}"))?;
        Ok(body.to_vec())
    }

    /// Fetch `registry.json` + `registry.json.sig`, verify the signature, parse.
    async fn fetch_and_verify(&self) -> Result<Registry, String> {
        let sig_url = format!("{}.sig", self.url);
        let body = self
            .http
            .get(&self.url)
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .map_err(|e| format!("fetching registry: {e}"))?
            .bytes()
            .await
            .map_err(|e| format!("reading registry: {e}"))?;
        let sig = self
            .http
            .get(&sig_url)
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .map_err(|e| format!("fetching registry signature: {e}"))?
            .text()
            .await
            .map_err(|e| format!("reading registry signature: {e}"))?;
        verify_and_parse(&body, &sig, &self.public_key_b64)
    }
}

static REGISTRY: OnceLock<PluginRegistry> = OnceLock::new();

/// Initialize the process-wide registry client from config. Called once at
/// startup. A second call is ignored (the first wins).
pub fn init_registry(url: String, public_key_b64: String) {
    let _ = REGISTRY.set(PluginRegistry::new(url, public_key_b64));
}

/// The process-wide registry client. Defaults to a disabled (unconfigured)
/// instance when `init_registry` was never called (e.g. in tests).
pub fn global() -> &'static PluginRegistry {
    REGISTRY.get_or_init(|| PluginRegistry::new(String::new(), String::new()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine;
    use ring::rand::SystemRandom;
    use ring::signature::{Ed25519KeyPair, KeyPair};

    fn b64(bytes: &[u8]) -> String {
        base64::engine::general_purpose::STANDARD.encode(bytes)
    }

    /// Generate an Ed25519 keypair and return (public_key_b64, key_pair).
    fn keypair() -> (String, Ed25519KeyPair) {
        let rng = SystemRandom::new();
        let pkcs8 = Ed25519KeyPair::generate_pkcs8(&rng).unwrap();
        let kp = Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
        (b64(kp.public_key().as_ref()), kp)
    }

    const SAMPLE: &str = r#"{
        "schema": 1,
        "updated": "2026-09-20T00:00:00Z",
        "plugins": [{
            "id": "com.hnotes.web-clipper",
            "name": "Web Clipper",
            "description": "Clip pages",
            "author": "hnotes",
            "category": "capture",
            "permissions": ["write_notes", "http_fetch"],
            "latest": "1.0.0",
            "versions": [{"version":"1.0.0","min_host":"0.33.0","download":"https://x/wc-1.0.0.zip","sha256":"abc"}]
        }]
    }"#;

    #[test]
    fn verifies_a_correctly_signed_index() {
        let (pubkey, kp) = keypair();
        let sig = b64(kp.sign(SAMPLE.as_bytes()).as_ref());
        let reg = verify_and_parse(SAMPLE.as_bytes(), &sig, &pubkey).expect("valid");
        assert_eq!(reg.schema, 1);
        assert_eq!(reg.plugins.len(), 1);
        assert_eq!(reg.plugins[0].id, "com.hnotes.web-clipper");
        assert_eq!(reg.plugins[0].permissions, vec!["write_notes", "http_fetch"]);
    }

    #[test]
    fn rejects_a_tampered_index() {
        let (pubkey, kp) = keypair();
        let sig = b64(kp.sign(SAMPLE.as_bytes()).as_ref());
        // Same signature, mutated body → must fail.
        let tampered = SAMPLE.replace("Web Clipper", "Evil Clipper");
        let err = verify_and_parse(tampered.as_bytes(), &sig, &pubkey).expect_err("must reject");
        assert!(err.contains("signature"), "err: {err}");
    }

    #[test]
    fn rejects_signature_from_the_wrong_key() {
        let (_pubkey_a, kp_a) = keypair();
        let (pubkey_b, _kp_b) = keypair();
        let sig = b64(kp_a.sign(SAMPLE.as_bytes()).as_ref());
        // Signed by A, verified against B's public key → fail.
        assert!(verify_and_parse(SAMPLE.as_bytes(), &sig, &pubkey_b).is_err());
    }

    #[test]
    fn sha256_verification() {
        let data = b"the plugin zip bytes";
        let hex = sha256_hex(data);
        assert!(verify_sha256(data, &hex));
        assert!(verify_sha256(data, &hex.to_uppercase()));
        assert!(!verify_sha256(b"other bytes", &hex));
    }

    #[test]
    fn unconfigured_registry_is_disabled() {
        let r = PluginRegistry::new(String::new(), String::new());
        assert!(!r.is_configured());
    }

    #[test]
    fn version_gte_compares_numerically() {
        assert!(version_gte("0.33.0", "0.33.0")); // equal
        assert!(version_gte("0.34.0", "0.33.0"));
        assert!(version_gte("0.10.0", "0.9.0")); // numeric, not lexical
        assert!(version_gte("1.0.0", "0.99.99"));
        assert!(!version_gte("0.32.0", "0.33.0"));
        assert!(!version_gte("0.9.0", "0.10.0"));
        assert!(version_gte("0.33.1", "0.33")); // trailing components default 0
    }
}

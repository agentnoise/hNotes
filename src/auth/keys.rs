use crate::storage::helpers::atomic_write_json;
use chrono::{DateTime, Utc};
use ring::digest;
use ring::rand::{SecureRandom, SystemRandom};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io;
use std::path::Path;
use uuid::Uuid;

pub const API_KEYS_FILE: &str = ".api_keys.json";

const KEY_BYTES: usize = 32;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApiKey {
    pub id: String,
    pub label: String,
    pub key_hash: String,
    pub key_prefix: String,
    pub permissions: Vec<Permission>,
    pub created_at: DateTime<Utc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Permission {
    Read,
    Write,
    Admin,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ApiKeysConfig {
    #[serde(default)]
    pub keys: Vec<ApiKey>,
}

fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}

pub fn generate_api_key() -> (String, String, String) {
    let rng = SystemRandom::new();
    let mut key_bytes = [0u8; KEY_BYTES];
    rng.fill(&mut key_bytes)
        .expect("secure random generation failed");
    let raw_key = to_hex(&key_bytes);
    let key_hash = hash_key(&raw_key);
    let key_prefix = format!("{}••••", &raw_key[..8]);
    (raw_key, key_hash, key_prefix)
}

pub fn hash_key(raw_key: &str) -> String {
    let hash = digest::digest(&digest::SHA256, raw_key.as_bytes());
    to_hex(hash.as_ref())
}

#[allow(dead_code)]
pub fn verify_key(raw_key: &str, stored_hash: &str) -> bool {
    let computed = hash_key(raw_key);
    #[allow(deprecated)]
    ring::constant_time::verify_slices_are_equal(computed.as_bytes(), stored_hash.as_bytes())
        .is_ok()
}

pub fn is_key_expired(key: &ApiKey) -> bool {
    match key.expires_at {
        Some(exp) => Utc::now() > exp,
        None => false,
    }
}

pub fn load_api_keys(root: &Path) -> io::Result<ApiKeysConfig> {
    let path = root.join(API_KEYS_FILE);
    if !path.exists() {
        return Ok(ApiKeysConfig::default());
    }
    let data = fs::read_to_string(&path)?;
    let config: ApiKeysConfig =
        serde_json::from_str(&data).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
    Ok(config)
}

pub fn save_api_keys(root: &Path, config: &ApiKeysConfig) -> io::Result<()> {
    let path = root.join(API_KEYS_FILE);
    atomic_write_json(&path, config)
}

pub fn find_key_by_hash<'a>(keys: &'a [ApiKey], key_hash: &str) -> Option<&'a ApiKey> {
    keys.iter().find(|k| k.key_hash == key_hash)
}

#[allow(dead_code)]
pub fn find_key_by_id<'a>(keys: &'a [ApiKey], id: &str) -> Option<&'a ApiKey> {
    keys.iter().find(|k| k.id == id)
}

pub fn validate_key_id(id: &str) -> io::Result<()> {
    Uuid::parse_str(id)
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "Invalid API key ID"))?;
    Ok(())
}

pub fn validate_label(label: &str) -> io::Result<()> {
    if label.trim().is_empty() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Label cannot be empty",
        ));
    }
    if label.len() > 100 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Label cannot exceed 100 characters",
        ));
    }
    Ok(())
}

pub fn validate_permissions(permissions: &[Permission]) -> io::Result<()> {
    if permissions.is_empty() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "At least one permission is required",
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Duration;

    #[test]
    fn test_generate_api_key() {
        let (raw, hash, prefix) = generate_api_key();
        assert_eq!(raw.len(), 64, "Raw key should be 64 hex chars (32 bytes)");
        assert_eq!(hash.len(), 64, "SHA-256 hash should be 64 hex chars");
        assert!(prefix.ends_with("••••"));
        assert_eq!(&prefix[..8], &raw[..8]);
    }

    #[test]
    fn test_hash_key_deterministic() {
        let h1 = hash_key("test-key");
        let h2 = hash_key("test-key");
        assert_eq!(h1, h2);
    }

    #[test]
    fn test_hash_key_different_inputs() {
        let h1 = hash_key("key-a");
        let h2 = hash_key("key-b");
        assert_ne!(h1, h2);
    }

    #[test]
    fn test_verify_key_correct() {
        let (raw, hash, _) = generate_api_key();
        assert!(verify_key(&raw, &hash));
    }

    #[test]
    fn test_verify_key_incorrect() {
        let (_, hash, _) = generate_api_key();
        assert!(!verify_key("wrong-key-value", &hash));
    }

    #[test]
    fn test_is_key_expired_not_expired() {
        let key = ApiKey {
            id: "test".to_string(),
            label: "test".to_string(),
            key_hash: "hash".to_string(),
            key_prefix: "prefix".to_string(),
            permissions: vec![Permission::Read],
            created_at: Utc::now(),
            expires_at: None,
        };
        assert!(!is_key_expired(&key));
    }

    #[test]
    fn test_is_key_expired_future() {
        let key = ApiKey {
            id: "test".to_string(),
            label: "test".to_string(),
            key_hash: "hash".to_string(),
            key_prefix: "prefix".to_string(),
            permissions: vec![Permission::Read],
            created_at: Utc::now(),
            expires_at: Some(Utc::now() + Duration::hours(1)),
        };
        assert!(!is_key_expired(&key));
    }

    #[test]
    fn test_is_key_expired_past() {
        let key = ApiKey {
            id: "test".to_string(),
            label: "test".to_string(),
            key_hash: "hash".to_string(),
            key_prefix: "prefix".to_string(),
            permissions: vec![Permission::Read],
            created_at: Utc::now(),
            expires_at: Some(Utc::now() - Duration::hours(1)),
        };
        assert!(is_key_expired(&key));
    }

    #[test]
    fn test_load_save_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let config = ApiKeysConfig {
            keys: vec![ApiKey {
                id: "test-id".to_string(),
                label: "test".to_string(),
                key_hash: "hash".to_string(),
                key_prefix: "prefix".to_string(),
                permissions: vec![Permission::Read, Permission::Write],
                created_at: Utc::now(),
                expires_at: None,
            }],
        };
        save_api_keys(dir.path(), &config).unwrap();
        let loaded = load_api_keys(dir.path()).unwrap();
        assert_eq!(loaded.keys.len(), 1);
        assert_eq!(loaded.keys[0].id, "test-id");
        assert_eq!(
            loaded.keys[0].permissions,
            vec![Permission::Read, Permission::Write]
        );
    }

    #[test]
    fn test_load_nonexistent() {
        let dir = tempfile::tempdir().unwrap();
        let loaded = load_api_keys(dir.path()).unwrap();
        assert!(loaded.keys.is_empty());
    }

    #[test]
    fn test_validate_label() {
        assert!(validate_label("My Key").is_ok());
        assert!(validate_label("").is_err());
        assert!(validate_label("  ").is_err());
        let long = "x".repeat(101);
        assert!(validate_label(&long).is_err());
    }

    #[test]
    fn test_validate_permissions() {
        assert!(validate_permissions(&[Permission::Read]).is_ok());
        assert!(validate_permissions(&[]).is_err());
    }

    #[test]
    fn test_validate_key_id() {
        assert!(validate_key_id("550e8400-e29b-41d4-a716-446655440000").is_ok());
        assert!(validate_key_id("not-a-uuid").is_err());
    }

    #[test]
    fn test_find_key_by_hash() {
        let keys = vec![ApiKey {
            id: "1".to_string(),
            label: "a".to_string(),
            key_hash: "hash-a".to_string(),
            key_prefix: "p".to_string(),
            permissions: vec![Permission::Read],
            created_at: Utc::now(),
            expires_at: None,
        }];
        assert!(find_key_by_hash(&keys, "hash-a").is_some());
        assert!(find_key_by_hash(&keys, "hash-b").is_none());
    }

    #[test]
    fn test_find_key_by_id() {
        let keys = vec![ApiKey {
            id: "id-1".to_string(),
            label: "a".to_string(),
            key_hash: "h".to_string(),
            key_prefix: "p".to_string(),
            permissions: vec![Permission::Read],
            created_at: Utc::now(),
            expires_at: None,
        }];
        assert!(find_key_by_id(&keys, "id-1").is_some());
        assert!(find_key_by_id(&keys, "id-2").is_none());
    }
}

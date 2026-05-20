use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::{Algorithm, Argon2, Params, Version};
use chrono::{DateTime, Utc};
use ring::rand::SystemRandom;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io;
use std::path::Path;

use crate::storage::helpers::atomic_write_json;

pub const PINCODE_FILE: &str = ".pincode.json";

const SALT_BYTES: usize = 16;
const PHC_HASH_LENGTH: usize = 32;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PincodeConfig {
    pub pin_hash: String,
    pub created_at: DateTime<Utc>,
}

pub fn set_pincode(raw_pin: &str, root: &Path) -> io::Result<()> {
    validate_pincode(raw_pin)?;

    let rng = SystemRandom::new();
    let mut salt_bytes = [0u8; SALT_BYTES];
    rng.fill(&mut salt_bytes)
        .map_err(|_| std::io::Error::other("random generation failed"))?;

    let salt = SaltString::encode_b64(&salt_bytes)
        .map_err(|_| std::io::Error::other("salt encoding failed"))?;

    let params = Params::new(65536, 3, 4, Some(PHC_HASH_LENGTH))
        .map_err(|_| std::io::Error::other("argon2 params failed"))?;
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);

    let hash = argon2
        .hash_password(raw_pin.as_bytes(), &salt)
        .map_err(|e| std::io::Error::other(format!("hashing failed: {}", e)))?;

    let config = PincodeConfig {
        pin_hash: hash.to_string(),
        created_at: Utc::now(),
    };

    let path = root.join(PINCODE_FILE);
    atomic_write_json(&path, &config)
}

pub fn verify_pincode(raw_pin: &str, root: &Path) -> io::Result<bool> {
    let config = load_pincode(root)?;
    let parsed_hash = PasswordHash::new(&config.pin_hash)
        .map_err(|e| std::io::Error::other(format!("invalid hash: {}", e)))?;

    let params = Params::new(65536, 3, 4, Some(PHC_HASH_LENGTH))
        .map_err(|_| std::io::Error::other("argon2 params failed"))?;
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);

    Ok(argon2
        .verify_password(raw_pin.as_bytes(), &parsed_hash)
        .is_ok())
}

pub fn has_pincode_set(root: &Path) -> bool {
    root.join(PINCODE_FILE).exists()
}

pub fn change_pincode(current_pin: &str, new_pin: &str, root: &Path) -> io::Result<()> {
    if !verify_pincode(current_pin, root)? {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "Incorrect pincode",
        ));
    }
    set_pincode(new_pin, root)
}

pub fn load_pincode(root: &Path) -> io::Result<PincodeConfig> {
    let path = root.join(PINCODE_FILE);
    if !path.exists() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::NotFound,
            "pincode not set",
        ));
    }
    let data = fs::read_to_string(&path)?;
    let config: PincodeConfig =
        serde_json::from_str(&data).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
    Ok(config)
}

fn validate_pincode(pin: &str) -> io::Result<()> {
    if pin.len() < 4 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Pincode must be at least 4 digits",
        ));
    }
    if pin.len() > 32 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Pincode must be at most 32 characters",
        ));
    }
    if !pin.chars().all(|c| c.is_ascii_digit()) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Pincode must contain only digits",
        ));
    }
    Ok(())
}

use ring::rand::SecureRandom;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_set_and_verify_pincode() {
        let dir = tempfile::tempdir().unwrap();
        set_pincode("1234", dir.path()).unwrap();
        assert!(verify_pincode("1234", dir.path()).unwrap());
    }

    #[test]
    fn test_verify_wrong_pincode() {
        let dir = tempfile::tempdir().unwrap();
        set_pincode("1234", dir.path()).unwrap();
        assert!(!verify_pincode("5678", dir.path()).unwrap());
    }

    #[test]
    fn test_has_pincode_not_set() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!has_pincode_set(dir.path()));
    }

    #[test]
    fn test_has_pincode_set() {
        let dir = tempfile::tempdir().unwrap();
        set_pincode("1234", dir.path()).unwrap();
        assert!(has_pincode_set(dir.path()));
    }

    #[test]
    fn test_change_pincode() {
        let dir = tempfile::tempdir().unwrap();
        set_pincode("1234", dir.path()).unwrap();
        change_pincode("1234", "5678", dir.path()).unwrap();
        assert!(!verify_pincode("1234", dir.path()).unwrap());
        assert!(verify_pincode("5678", dir.path()).unwrap());
    }

    #[test]
    fn test_change_pincode_wrong_current() {
        let dir = tempfile::tempdir().unwrap();
        set_pincode("1234", dir.path()).unwrap();
        let result = change_pincode("9999", "5678", dir.path());
        assert!(result.is_err());
        assert_eq!(result.unwrap_err().kind(), io::ErrorKind::PermissionDenied);
    }

    #[test]
    fn test_validate_pincode_too_short() {
        assert!(validate_pincode("123").is_err());
    }

    #[test]
    fn test_validate_pincode_non_digits() {
        assert!(validate_pincode("abcd").is_err());
    }

    #[test]
    fn test_validate_pincode_valid() {
        assert!(validate_pincode("1234").is_ok());
        assert!(validate_pincode("123456").is_ok());
    }

    #[test]
    fn test_load_pincode_not_set() {
        let dir = tempfile::tempdir().unwrap();
        let result = load_pincode(dir.path());
        assert!(result.is_err());
        assert_eq!(result.unwrap_err().kind(), io::ErrorKind::NotFound);
    }

    #[test]
    fn test_persistence_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        set_pincode("4321", dir.path()).unwrap();
        drop(dir);

        let dir2 = tempfile::tempdir().unwrap();
        set_pincode("4321", dir2.path()).unwrap();
        let config = load_pincode(dir2.path()).unwrap();
        assert!(!config.pin_hash.is_empty());
        assert!(config.pin_hash.starts_with("$argon2id$"));
    }
}

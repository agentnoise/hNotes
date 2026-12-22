use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::{Algorithm, Argon2, Params, Version};
use chrono::{DateTime, Utc};
use ring::rand::SystemRandom;
use serde::{Deserialize, Serialize};
use std::io;
use std::path::Path;

use crate::storage::helpers::{atomic_write_json, load_required};

pub const PINCODE_FILE: &str = ".pincode.json";

/// Length limits for a new PIN or password, in characters. PINs set before
/// 0.63 can be shorter (4 digits) and keep working until they're changed.
pub const MIN_PIN_CHARS: usize = 6;
pub const MAX_PIN_CHARS: usize = 128;

const SALT_BYTES: usize = 16;
const PHC_HASH_LENGTH: usize = 32;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PincodeConfig {
    pub pin_hash: String,
    pub created_at: DateTime<Utc>,
    /// The minimum length in force when this was set. Missing before 0.63,
    /// when 4 digits were enough: the app then suggests a longer one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min_length: Option<usize>,
}

pub fn set_pincode(raw_pin: &str, root: &Path) -> io::Result<()> {
    validate_pincode(raw_pin)?;
    let config = PincodeConfig {
        pin_hash: hash_pincode(raw_pin)?,
        created_at: Utc::now(),
        min_length: Some(MIN_PIN_CHARS),
    };
    atomic_write_json(&root.join(PINCODE_FILE), &config)
}

fn hash_pincode(raw_pin: &str) -> io::Result<String> {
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

    Ok(hash.to_string())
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

/// True when the PIN was set under the old 4-digit minimum, so it may be short.
pub fn may_be_short(root: &Path) -> bool {
    load_pincode(root).is_ok_and(|c| c.min_length.is_none())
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
    load_required(&root.join(PINCODE_FILE))
}

/// Any characters are fine, so both a longer PIN and a password work.
fn validate_pincode(pin: &str) -> io::Result<()> {
    let chars = pin.chars().count();
    let problem = if chars < MIN_PIN_CHARS {
        format!("Use at least {MIN_PIN_CHARS} characters")
    } else if chars > MAX_PIN_CHARS {
        format!("Use at most {MAX_PIN_CHARS} characters")
    } else if pin.chars().any(char::is_control) {
        "Line breaks and control characters aren't allowed".to_string()
    } else {
        return Ok(());
    };
    Err(io::Error::new(io::ErrorKind::InvalidInput, problem))
}

use ring::rand::SecureRandom;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_set_and_verify_pincode() {
        let dir = tempfile::tempdir().unwrap();
        set_pincode("123456", dir.path()).unwrap();
        assert!(verify_pincode("123456", dir.path()).unwrap());
    }

    #[test]
    fn test_verify_wrong_pincode() {
        let dir = tempfile::tempdir().unwrap();
        set_pincode("123456", dir.path()).unwrap();
        assert!(!verify_pincode("567890", dir.path()).unwrap());
    }

    #[test]
    fn test_has_pincode_not_set() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!has_pincode_set(dir.path()));
    }

    #[test]
    fn test_has_pincode_set() {
        let dir = tempfile::tempdir().unwrap();
        set_pincode("123456", dir.path()).unwrap();
        assert!(has_pincode_set(dir.path()));
    }

    #[test]
    fn test_change_pincode() {
        let dir = tempfile::tempdir().unwrap();
        set_pincode("123456", dir.path()).unwrap();
        change_pincode("123456", "567890", dir.path()).unwrap();
        assert!(!verify_pincode("123456", dir.path()).unwrap());
        assert!(verify_pincode("567890", dir.path()).unwrap());
    }

    #[test]
    fn test_change_pincode_wrong_current() {
        let dir = tempfile::tempdir().unwrap();
        set_pincode("123456", dir.path()).unwrap();
        let result = change_pincode("999999", "567890", dir.path());
        assert!(result.is_err());
        assert_eq!(result.unwrap_err().kind(), io::ErrorKind::PermissionDenied);
    }

    #[test]
    fn test_validate_pincode_rules() {
        for ok in ["482915", "correct horse battery", "pässwörd", &"x".repeat(MAX_PIN_CHARS)] {
            assert!(validate_pincode(ok).is_ok(), "{ok}");
        }
        for bad in ["", "1234", "12345", "ééééé", "abc
def", &"x".repeat(MAX_PIN_CHARS + 1)] {
            assert!(validate_pincode(bad).is_err(), "{bad:?}");
        }
    }

    /// A 4-digit PIN from before 0.63 still signs in, and is flagged until changed.
    #[test]
    fn test_old_short_pin_keeps_working() {
        let dir = tempfile::tempdir().unwrap();
        let old = serde_json::json!({ "pin_hash": hash_pincode("1234").unwrap(), "created_at": Utc::now() });
        std::fs::write(dir.path().join(PINCODE_FILE), old.to_string()).unwrap();
        assert!(verify_pincode("1234", dir.path()).unwrap());
        assert!(may_be_short(dir.path()));
        assert!(change_pincode("1234", "5678", dir.path()).is_err());
        change_pincode("1234", "a longer one", dir.path()).unwrap();
        assert!(verify_pincode("a longer one", dir.path()).unwrap());
        assert!(!may_be_short(dir.path()));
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
        set_pincode("654321", dir.path()).unwrap();
        drop(dir);

        let dir2 = tempfile::tempdir().unwrap();
        set_pincode("654321", dir2.path()).unwrap();
        let config = load_pincode(dir2.path()).unwrap();
        assert!(!config.pin_hash.is_empty());
        assert!(config.pin_hash.starts_with("$argon2id$"));
    }
}

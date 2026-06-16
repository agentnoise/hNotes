//! Encrypted-at-rest secrets, keyed by the user's pincode.
//!
//! Callers derive a 256-bit key from the pincode + a random salt via
//! [`derive_key`] (Argon2id), then encrypt with [`encrypt_with_key`]
//! using ChaCha20-Poly1305 (via `ring::aead`). The on-disk
//! [`EncryptedSecret`] carries the salt + nonce + ciphertext as
//! base64-encoded blobs; that is all [`decrypt_with_key`] needs to
//! reverse the process when the same pincode is re-supplied later.
//!
//! Production callers (e.g. `ai::manager`) split derive + encrypt into
//! separate steps so they can amortise the Argon2id cost across
//! multiple writes during a single unlock session.
//!
//! Threat model: this protects against an attacker with read access to
//! the data directory (e.g. cloud-storage backup leak, decommissioned
//! disk, casual ssh poke). It does NOT protect against an attacker who
//! has the pincode or can capture it during an active session — at that
//! point the encryption key is recoverable. The pincode IS the security
//! boundary.
//!
//! KDF parameters match `auth/pincode.rs` so we can amortise the choice
//! across the codebase: Argon2id, m=65536 KiB, t=3 passes, p=4 lanes.

use argon2::{Algorithm, Argon2, Params, Version};
use ring::aead::{
    Aad, BoundKey, Nonce, NonceSequence, OpeningKey, SealingKey, UnboundKey, AES_256_GCM,
    CHACHA20_POLY1305, NONCE_LEN,
};
use ring::error::Unspecified;
use ring::rand::{SecureRandom, SystemRandom};
use serde::{Deserialize, Serialize};
use std::io;

const KDF_KEY_LEN: usize = 32;
const SALT_LEN: usize = 16;
const KDF_MEM_KIB: u32 = 65_536;
const KDF_TIME_COST: u32 = 3;
const KDF_PARALLELISM: u32 = 4;

/// A pincode-encrypted secret. All three fields are base64 (standard,
/// no-padding). The salt + nonce are public — only the ciphertext +
/// the pincode are sensitive.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct EncryptedSecret {
    pub salt_b64: String,
    pub nonce_b64: String,
    pub ciphertext_b64: String,
}

/// Derive a 32-byte ChaCha20-Poly1305 key from a pincode + salt via
/// Argon2id with the project's standard parameters. Exposed so other
/// modules (e.g. AI manager during pincode rotation) can pre-derive
/// keys when they already hold the pincode in memory.
pub fn derive_key(pincode: &str, salt: &[u8]) -> io::Result<[u8; KDF_KEY_LEN]> {
    let params = Params::new(KDF_MEM_KIB, KDF_TIME_COST, KDF_PARALLELISM, Some(KDF_KEY_LEN))
        .map_err(|_| io::Error::other("argon2 params"))?;
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut key = [0u8; KDF_KEY_LEN];
    argon2
        .hash_password_into(pincode.as_bytes(), salt, &mut key)
        .map_err(|e| io::Error::other(format!("argon2 derive: {}", e)))?;
    Ok(key)
}

/// Encrypt with a pre-derived key. Used by rotation flows that already
/// hold the key and don't want to re-pay the Argon2id cost.
pub fn encrypt_with_key(
    key: &[u8; KDF_KEY_LEN],
    plaintext: &[u8],
    salt: &[u8; SALT_LEN],
) -> io::Result<EncryptedSecret> {
    let rng = SystemRandom::new();
    let mut nonce_bytes = [0u8; NONCE_LEN];
    rng.fill(&mut nonce_bytes).map_err(|_| io::Error::other("rng"))?;

    let unbound = UnboundKey::new(&CHACHA20_POLY1305, key)
        .map_err(|_| io::Error::other("aead key"))?;
    let mut sealing = SealingKey::new(unbound, SingleNonce(Some(nonce_bytes)));
    let mut buf = plaintext.to_vec();
    sealing
        .seal_in_place_append_tag(Aad::empty(), &mut buf)
        .map_err(|_| io::Error::other("aead seal"))?;

    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD_NO_PAD;
    Ok(EncryptedSecret {
        salt_b64: b64.encode(salt),
        nonce_b64: b64.encode(nonce_bytes),
        ciphertext_b64: b64.encode(&buf),
    })
}

/// Decrypt with a pre-derived key.
pub fn decrypt_with_key(
    key: &[u8; KDF_KEY_LEN],
    enc: &EncryptedSecret,
) -> io::Result<Vec<u8>> {
    let nonce_bytes = decode_b64(&enc.nonce_b64, "nonce")?;
    let nonce_array: [u8; NONCE_LEN] = nonce_bytes
        .as_slice()
        .try_into()
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "bad nonce length"))?;
    let ciphertext = decode_b64(&enc.ciphertext_b64, "ciphertext")?;

    let unbound = UnboundKey::new(&CHACHA20_POLY1305, key)
        .map_err(|_| io::Error::other("aead key"))?;
    let mut opening = OpeningKey::new(unbound, SingleNonce(Some(nonce_array)));
    let mut buf = ciphertext;
    let plaintext = opening
        .open_in_place(Aad::empty(), &mut buf)
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "decrypt failed"))?;
    Ok(plaintext.to_vec())
}

fn decode_b64(input: &str, field: &str) -> io::Result<Vec<u8>> {
    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD_NO_PAD;
    b64.decode(input).map_err(|e| {
        io::Error::new(io::ErrorKind::InvalidData, format!("bad {} b64: {}", field, e))
    })
}

/// Ring's NonceSequence is invoked once per seal/open call. We supply
/// the nonce ourselves (stored alongside the ciphertext) and want
/// `advance` to surface it exactly once; subsequent calls would
/// indicate a mis-use bug.
struct SingleNonce(Option<[u8; NONCE_LEN]>);

impl NonceSequence for SingleNonce {
    fn advance(&mut self) -> Result<Nonce, Unspecified> {
        self.0
            .take()
            .map(Nonce::assume_unique_for_key)
            .ok_or(Unspecified)
    }
}

// Suppress the AES_256_GCM import warning — keep it available for
// callers that want it explicitly, but ChaCha20-Poly1305 is our default.
#[allow(dead_code)]
fn _aes_kept_for_callers() {
    let _ = &AES_256_GCM;
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::rand::{SecureRandom, SystemRandom};

    /// Helper that mirrors the convenience-wrapper flow the production
    /// callers (`ai::manager`) take: derive a fresh per-secret key,
    /// then encrypt. Returns the salt alongside the blob so the
    /// decrypt side can re-derive.
    fn encrypt_round(pin: &str, plain: &[u8]) -> ([u8; SALT_LEN], EncryptedSecret) {
        let rng = SystemRandom::new();
        let mut salt = [0u8; SALT_LEN];
        rng.fill(&mut salt).unwrap();
        let key = derive_key(pin, &salt).unwrap();
        let enc = encrypt_with_key(&key, plain, &salt).unwrap();
        (salt, enc)
    }

    fn decrypt_round(pin: &str, enc: &EncryptedSecret) -> io::Result<Vec<u8>> {
        use base64::Engine;
        let b64 = base64::engine::general_purpose::STANDARD_NO_PAD;
        let salt_vec = b64
            .decode(&enc.salt_b64)
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "salt b64"))?;
        let salt: [u8; SALT_LEN] = salt_vec
            .as_slice()
            .try_into()
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "salt len"))?;
        let key = derive_key(pin, &salt)?;
        decrypt_with_key(&key, enc)
    }

    #[test]
    fn roundtrip_simple() {
        let (_, enc) = encrypt_round("1234", b"sk-ant-secretkey");
        let plain = decrypt_round("1234", &enc).unwrap();
        assert_eq!(plain, b"sk-ant-secretkey");
    }

    #[test]
    fn roundtrip_empty_plaintext() {
        let (_, enc) = encrypt_round("0000", b"");
        let plain = decrypt_round("0000", &enc).unwrap();
        assert!(plain.is_empty());
    }

    #[test]
    fn roundtrip_long_plaintext() {
        let big: Vec<u8> = (0u8..255).cycle().take(64_000).collect();
        let (_, enc) = encrypt_round("987654", &big);
        let plain = decrypt_round("987654", &enc).unwrap();
        assert_eq!(plain, big);
    }

    #[test]
    fn wrong_pin_decrypt_fails() {
        let (_, enc) = encrypt_round("1234", b"secret");
        let err = decrypt_round("4321", &enc).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::InvalidData);
    }

    #[test]
    fn tampered_ciphertext_rejected() {
        let (_, mut enc) = encrypt_round("1234", b"secret");
        // Flip the first ciphertext byte. AEAD tag check should reject.
        use base64::Engine;
        let b64 = base64::engine::general_purpose::STANDARD_NO_PAD;
        let mut bytes = b64.decode(&enc.ciphertext_b64).unwrap();
        bytes[0] ^= 0x01;
        enc.ciphertext_b64 = b64.encode(&bytes);
        let err = decrypt_round("1234", &enc).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::InvalidData);
    }

    #[test]
    fn distinct_encryptions_yield_different_blobs() {
        // Fresh salt + nonce each call → ciphertexts diverge even for
        // identical plaintext + pincode.
        let (_, a) = encrypt_round("1234", b"same");
        let (_, b) = encrypt_round("1234", b"same");
        assert_ne!(a.salt_b64, b.salt_b64);
        assert_ne!(a.nonce_b64, b.nonce_b64);
        assert_ne!(a.ciphertext_b64, b.ciphertext_b64);
        // Both still decrypt correctly.
        assert_eq!(decrypt_round("1234", &a).unwrap(), b"same");
        assert_eq!(decrypt_round("1234", &b).unwrap(), b"same");
    }

    #[test]
    fn derive_key_is_deterministic_for_same_salt() {
        let salt = [7u8; 16];
        let k1 = derive_key("1234", &salt).unwrap();
        let k2 = derive_key("1234", &salt).unwrap();
        assert_eq!(k1, k2);
    }

    #[test]
    fn derive_key_diverges_for_different_pins() {
        let salt = [7u8; 16];
        let k1 = derive_key("1234", &salt).unwrap();
        let k2 = derive_key("5678", &salt).unwrap();
        assert_ne!(k1, k2);
    }
}

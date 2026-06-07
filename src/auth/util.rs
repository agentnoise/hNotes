// Small helpers shared across the auth submodules.

use chrono::{DateTime, Utc};

/// Format a byte slice as lowercase hex. Used for session tokens and API
/// keys / their SHA-256 hashes — anywhere we need a deterministic,
/// URL-safe stringification of random bytes.
pub(super) fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}

/// True iff `expires_at` is in the past. `None` is treated as "never
/// expires" — for both API keys (no expiry = permanent admin key) and
/// session cookies (no expiry = non-remembered, browser-session lifetime).
pub(super) fn is_expired(expires_at: Option<DateTime<Utc>>) -> bool {
    match expires_at {
        Some(exp) => Utc::now() > exp,
        None => false,
    }
}

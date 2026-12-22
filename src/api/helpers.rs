//! Shared security helpers for API endpoints.
//!
//! Provides consistent input validation for `?root=` and path parameters
//! across all API handlers. These functions implement defense-in-depth
//! checks at the API layer before reaching the storage engine.

use super::error::AppError;
use axum::http::{header::HeaderName, HeaderMap};
use serde::Deserialize;
use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;
use std::str::FromStr;

/// Shared query-string struct for endpoints scoped to a single workspace.
///
/// Wire shape: `?root=<absolute-workspace-path>`. The `root` field is
/// `Option<String>` so missing or empty values fall back to the default
/// storage root via [`resolve_effective_root`].
///
/// Use this directly with `Query<WorkspaceQuery>` for endpoints whose
/// only query parameter is `root`. Endpoints with additional query
/// parameters can either define their own struct or `#[serde(flatten)]`
/// this one.
#[derive(Debug, Deserialize, Default, Clone)]
pub struct WorkspaceQuery {
    /// Optional workspace root path for scoping.
    pub root: Option<String>,
}

/// Validates a `?root=` query parameter for `..` segments and empty segments.
///
/// This is a quick, purely syntactic check that rejects obviously malicious
/// or malformed root paths without touching the filesystem. It should be
/// called before any filesystem operations on the root parameter.
///
/// Returns `Ok(())` if the root string passes validation, or an `AppError`
/// with `InvalidInput` if it contains `..` segments or empty segments
/// (from double slashes).
pub fn validate_root_path(root: &str) -> Result<(), AppError> {
    crate::storage::path_util::validate_root_path(root).map_err(|e| {
        let msg = e.to_string();
        AppError::user(e, msg)
    })
}

/// Validates a note/asset path string for basic sanity.
///
/// Wraps `path_util::validate_user_path(path, false)` to convert
/// `io::Result` into an `AppError` so handlers can use `?` directly.
/// Rejects empty paths, whitespace-only paths, `..` traversal segments,
/// absolute paths, Windows drive prefixes, and null bytes.
///
/// This is the canonical user-path validator at the API layer — used
/// by notes, batch, icons, import, export, and AI handlers.
pub fn validate_path(path: &str) -> Result<(), AppError> {
    crate::storage::path_util::validate_user_path(path, false).map_err(|e| {
        let msg = e.to_string();
        AppError::user(e, msg)
    })
}

/// Resolve the effective root directory for workspace-scoped operations.
///
/// All workspace root paths must be **absolute** (starting with `/`).
/// Relative roots are no longer supported — workspaces are always scoped
/// to an arbitrary absolute filesystem directory selected by the user via
/// the OS native folder picker.
///
/// If the optional `root` is `None` or empty, returns `storage_root` unchanged.
/// This handles the case where no workspace is active (e.g., first launch
/// before any workspace is created, or operations outside workspace scope).
pub fn resolve_effective_root(
    storage_root: &std::path::Path,
    root: &Option<String>,
) -> Result<PathBuf, AppError> {
    match root {
        Some(r) if !r.trim().is_empty() => {
            validate_root_path(r)?;

            let root_str = r.trim();
            if !crate::storage::path_util::is_absolute_root(root_str) {
                return Err(AppError::user(
                    std::io::Error::new(
                        std::io::ErrorKind::InvalidInput,
                        "Workspace root path must be an absolute path",
                    ),
                    "Workspace root path must be an absolute path (e.g. /home/user/Notes or C:\\Users\\You\\Notes)".to_string(),
                ));
            }

            let resolved = PathBuf::from(root_str);
            if resolved.exists() {
                let canonical = crate::storage::path_util::canonicalize(&resolved).map_err(|e| {
                    AppError::new(std::io::Error::other(format!(
                        "Failed to canonicalize workspace root: {}",
                        e
                    )))
                })?;
                if !canonical.is_dir() {
                    return Err(AppError::user(
                        std::io::Error::new(
                            std::io::ErrorKind::InvalidInput,
                            "Workspace root is not a directory",
                        ),
                        "The workspace root is not a directory".to_string(),
                    ));
                }
                return Ok(canonical);
            }
            // Absolute path that doesn't exist anymore — return as-is
            // (the operation will fail with NotFound if needed)
            Ok(resolved)
        }
        _ => Ok(storage_root.to_path_buf()),
    }
}

/// Join a root path and a relative path with a `/` separator.
///
/// If `root` already ends with `/`, concatenates directly; otherwise,
/// inserts a `/` between them. Replaces raw `format!("{}/{}", root, path)`
/// concatenation with a consistent helper.
pub fn join_root(root: &str, path: &str) -> String {
    if root.ends_with('/') {
        format!("{}{}", root, path)
    } else {
        format!("{}/{}", root, path)
    }
}

/// Compute the tag index path for a note, based on whether the workspace
/// root is absolute. For absolute roots, the full path is stored (so tag
/// API prefix filtering works across independent workspace roots).
/// For no root (unscoped), the relative path is used as-is.
pub fn tag_index_path(query_root: &Option<String>, relative_path: &str) -> String {
    match query_root {
        Some(r) if !r.trim().is_empty() && crate::storage::path_util::is_absolute_root(r.trim()) => {
            join_root(r.trim(), relative_path)
        }
        _ => relative_path.to_string(),
    }
}

// ── IP / CIDR helpers (rate limiter client extraction) ──

/// IPv4 or IPv6 CIDR network. Lightweight hand-rolled parser — avoids pulling
/// in `ipnet` / `cidr` crates (and `std::net::Ipv4Net` is still nightly-only
/// as of 1.85). Supports prefix lengths of 0..=32 (v4) and 0..=128 (v6);
/// host bits are stored alongside the network so equality and containment
/// checks work correctly.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IpNet {
    network: std::net::IpAddr,
    prefix: u8,
}

impl IpNet {
    /// Parse a CIDR string like `10.0.0.0/8` or `::1/128`. Returns `None` on
    /// any parse error (invalid IP, invalid prefix, missing slash).
    pub fn from_cidr(s: &str) -> Option<Self> {
        let s = s.trim();
        let (addr, prefix) = s.split_once('/')?;
        let prefix: u8 = prefix.parse().ok()?;
        let ip = std::net::IpAddr::from_str(addr).ok()?;
        let network = match ip {
            std::net::IpAddr::V4(v4) => {
                if prefix > 32 {
                    return None;
                }
                let mask = u32::MAX.checked_shl((32 - prefix) as u32).unwrap_or(0);
                let bits = u32::from(v4) & mask;
                std::net::IpAddr::V4(std::net::Ipv4Addr::from(bits))
            }
            std::net::IpAddr::V6(v6) => {
                if prefix > 128 {
                    return None;
                }
                let mask = u128::MAX.checked_shl((128 - prefix) as u32).unwrap_or(0);
                let bits = u128::from(v6) & mask;
                std::net::IpAddr::V6(std::net::Ipv6Addr::from(bits))
            }
        };
        Some(Self { network, prefix })
    }

    /// True if `ip` falls within this network. Host bits are not consulted —
    /// `10.1.2.3/8` contains `10.99.99.99`.
    pub fn contains(&self, ip: IpAddr) -> bool {
        match (self.network, ip) {
            (std::net::IpAddr::V4(net), IpAddr::V4(v4)) => {
                let mask = u32::MAX.checked_shl((32 - self.prefix) as u32).unwrap_or(0);
                (u32::from(net) & mask) == (u32::from(v4) & mask)
            }
            (std::net::IpAddr::V6(net), IpAddr::V6(v6)) => {
                let mask = u128::MAX
                    .checked_shl((128 - self.prefix) as u32)
                    .unwrap_or(0);
                (u128::from(net) & mask) == (u128::from(v6) & mask)
            }
            // Mismatched families never contain each other.
            _ => false,
        }
    }
}

/// True if `peer` is in any of the given trusted-proxy CIDRs. Empty list
/// means "no proxies trusted" — callers should fall back to peer-only IP.
pub fn peer_is_trusted(peer: IpAddr, trusted: &[IpNet]) -> bool {
    trusted.iter().any(|net| net.contains(peer))
}

/// The client's address from `X-Forwarded-For`. Every proxy adds the address it
/// was called from at the end, so only the end can be believed: read from the
/// right, skip our own proxies, and take the first address that isn't one.
/// Anything further left is whatever the visitor chose to send. When every
/// address is a trusted proxy, the leftmost readable one is the client. `None`
/// when the header is missing or its last address isn't readable.
fn parse_x_forwarded_for(headers: &HeaderMap, trusted: &[IpNet]) -> Option<IpAddr> {
    let hops: Vec<&str> = headers
        .get_all(HeaderName::from_static("x-forwarded-for"))
        .iter()
        .flat_map(|v| v.to_str().unwrap_or("").split(','))
        .collect();
    let mut client = None;
    for hop in hops.iter().rev() {
        let Ok(ip) = IpAddr::from_str(hop.trim()) else { break };
        client = Some(ip);
        if !peer_is_trusted(ip, trusted) {
            break;
        }
    }
    client
}

/// Parse the `X-Real-IP` header value as an IP. Returns `None` on missing
/// or malformed.
fn parse_x_real_ip(headers: &HeaderMap) -> Option<IpAddr> {
    let val = headers
        .get(HeaderName::from_static("x-real-ip"))?
        .to_str()
        .ok()?;
    IpAddr::from_str(val.trim()).ok()
}

/// Extract the client IP for rate limiting / audit logging.
///
/// Precedence:
/// 1. If the immediate peer is in `trusted_proxies`, prefer the last IP in
///    `X-Forwarded-For` that isn't itself a trusted proxy.
/// 2. Otherwise, or if `X-Forwarded-For` is missing/malformed, try
///    `X-Real-IP`.
/// 3. Otherwise, fall back to the peer IP.
///
/// **Security note**: This function MUST NOT trust forwarded headers when
/// the peer is not in the trusted list — an attacker could otherwise set
/// any `X-Forwarded-For` value to spoof their IP and bypass per-IP rate
/// limits. The peer-trust check is the load-bearing invariant.
pub fn extract_client_ip(headers: &HeaderMap, peer: SocketAddr, trusted: &[IpNet]) -> IpAddr {
    let peer_ip = peer.ip();
    if peer_is_trusted(peer_ip, trusted) {
        if let Some(ip) = parse_x_forwarded_for(headers, trusted) {
            return ip;
        }
        if let Some(ip) = parse_x_real_ip(headers) {
            return ip;
        }
    }
    peer_ip
}

/// The workspace root for a call that names it by `?root=<absolute path>`
/// (headless callers) or `?workspace=<uuid>` (the browser extension; looked
/// up in the workspace list). `root` wins when both are given; neither means
/// the default data root. An unknown workspace id is a 404.
pub async fn resolve_root_or_workspace(
    state: &super::state::AppState,
    root: Option<&str>,
    workspace: Option<&str>,
) -> Result<PathBuf, AppError> {
    if let Some(root) = root.map(str::trim).filter(|s| !s.is_empty()) {
        return resolve_effective_root(&state.storage.root_dir, &Some(root.to_string()));
    }
    if let Some(id) = workspace.map(str::trim).filter(|s| !s.is_empty()) {
        let config = state.workspace_manager.config().await;
        return match config.workspaces.iter().find(|w| w.id == id) {
            Some(w) => resolve_effective_root(&state.storage.root_dir, &Some(w.root_path.clone())),
            None => {
                let msg = format!("Workspace '{}' not found", id);
                Err(AppError::user(std::io::Error::new(std::io::ErrorKind::NotFound, msg.clone()), msg))
            }
        };
    }
    Ok(state.storage.root_dir.clone())
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_validate_root_path_valid() {
        assert!(validate_root_path("/home/user").is_ok());
        assert!(validate_root_path("/home/user/Notes").is_ok());
        assert!(validate_root_path("").is_ok());
        assert!(validate_root_path("  ").is_ok());
    }

    #[test]
    fn test_validate_root_path_traversal() {
        assert!(validate_root_path("..").is_err());
        assert!(validate_root_path("../etc").is_err());
        assert!(validate_root_path("/foo/../bar").is_err());
        assert!(validate_root_path("foo\\..\\bar").is_err());
    }

    #[test]
    fn test_validate_root_path_empty_segments() {
        assert!(validate_root_path("/foo//bar").is_err());
        assert!(validate_root_path("foo\\\\bar").is_err());
    }

    #[test]
    fn test_validate_path_accepts_relative_paths() {
        assert!(validate_path("foo.md").is_ok());
        assert!(validate_path("folder/note.md").is_ok());
        assert!(validate_path("a/b/c.md").is_ok());
    }

    #[test]
    fn test_validate_path_rejects_traversal() {
        assert!(validate_path("../etc").is_err());
        assert!(validate_path("foo/../bar").is_err());
        assert!(validate_path("..\\etc").is_err());
    }

    #[test]
    fn test_validate_path_rejects_absolute() {
        assert!(validate_path("/etc/passwd").is_err());
    }

    #[test]
    fn test_validate_path_rejects_empty_and_null() {
        assert!(validate_path("").is_err());
        assert!(validate_path("   ").is_err());
        assert!(validate_path("foo\0bar").is_err());
    }

    #[test]
    fn test_join_root() {
        assert_eq!(join_root("/Documents", "notes"), "/Documents/notes");
        assert_eq!(join_root("/Documents/", "notes"), "/Documents/notes");
        assert_eq!(join_root("", "notes"), "/notes");
        assert_eq!(join_root("/a/b", "c/d"), "/a/b/c/d");
        assert_eq!(join_root("/a/b/", "c/d"), "/a/b/c/d");
    }

    #[test]
    fn test_resolve_effective_root_none() {
        let storage_root = std::path::Path::new("/data");
        let result = resolve_effective_root(storage_root, &None).unwrap();
        assert_eq!(result, std::path::PathBuf::from("/data"));
    }

    #[test]
    fn test_resolve_effective_root_empty() {
        let storage_root = std::path::Path::new("/data");
        let result = resolve_effective_root(storage_root, &Some(String::new())).unwrap();
        assert_eq!(result, std::path::PathBuf::from("/data"));
    }

    #[test]
    fn test_resolve_effective_root_whitespace() {
        let storage_root = std::path::Path::new("/data");
        let result = resolve_effective_root(storage_root, &Some("   ".to_string())).unwrap();
        assert_eq!(result, std::path::PathBuf::from("/data"));
    }

    #[test]
    fn test_resolve_effective_root_traversal() {
        let storage_root = std::path::Path::new("/data");
        let result = resolve_effective_root(storage_root, &Some("..".to_string()));
        assert!(result.is_err());
    }

    #[test]
    fn test_resolve_effective_root_relative_rejected() {
        let storage_root = std::path::Path::new("/data");
        let result = resolve_effective_root(storage_root, &Some("Documents".to_string()));
        assert!(result.is_err());
    }

    #[test]
    fn test_resolve_effective_root_valid_absolute() {
        let tmp = tempfile::tempdir().unwrap();
        let storage_root = tmp.path();
        let ws_root = tmp.path().join("Documents");
        std::fs::create_dir_all(&ws_root).unwrap();
        let abs_path = ws_root.to_string_lossy().to_string();
        let result = resolve_effective_root(storage_root, &Some(abs_path)).unwrap();
        assert!(result.starts_with(storage_root));
    }

    // ── IpNet / CIDR parser ──────────────────────────────────────────

    fn parse(s: &str) -> IpNet {
        IpNet::from_cidr(s).expect("should parse")
    }

    #[test]
    fn test_ipnet_parses_ipv4() {
        let n = parse("10.0.0.0/8");
        assert!(matches!(n.network, std::net::IpAddr::V4(_)));
        assert_eq!(n.prefix, 8);
    }

    #[test]
    fn test_ipnet_parses_ipv6() {
        let n = parse("2001:db8::/32");
        assert!(matches!(n.network, std::net::IpAddr::V6(_)));
        assert_eq!(n.prefix, 32);
    }

    #[test]
    fn test_ipnet_rejects_missing_slash() {
        assert!(IpNet::from_cidr("10.0.0.0").is_none());
    }

    #[test]
    fn test_ipnet_rejects_bad_prefix() {
        assert!(IpNet::from_cidr("10.0.0.0/33").is_none()); // > 32 for v4
        assert!(IpNet::from_cidr("::1/129").is_none()); // > 128 for v6
    }

    #[test]
    fn test_ipnet_rejects_bad_ip() {
        assert!(IpNet::from_cidr("not-an-ip/24").is_none());
    }

    #[test]
    fn test_ipnet_v4_contains() {
        let n = parse("10.0.0.0/8");
        assert!(n.contains("10.1.2.3".parse().unwrap()));
        assert!(n.contains("10.255.255.255".parse().unwrap()));
        assert!(!n.contains("11.0.0.1".parse().unwrap()));
        assert!(!n.contains("192.168.1.1".parse().unwrap()));
    }

    #[test]
    fn test_ipnet_v6_contains() {
        let n = parse("2001:db8::/32");
        assert!(n.contains("2001:db8::1".parse().unwrap()));
        assert!(!n.contains("2001:db9::1".parse().unwrap()));
    }

    #[test]
    fn test_ipnet_cross_family_does_not_contain() {
        let v4 = parse("10.0.0.0/8");
        let v6 = "::ffff:10.1.2.3".parse().unwrap();
        // v4 net does not contain an IPv6 address (no v4-in-v6 mapping here).
        assert!(!v4.contains(v6));
    }

    #[test]
    fn test_ipnet_host_bits_zeroed() {
        // 10.5.5.5/24 should canonicalize to 10.5.5.0/24
        let n = parse("10.5.5.5/24");
        assert!(n.contains("10.5.5.99".parse().unwrap()));
        assert!(!n.contains("10.5.6.1".parse().unwrap()));
    }

    #[test]
    fn test_peer_is_trusted() {
        let trusted = vec![parse("127.0.0.1/32"), parse("::1/128")];
        assert!(peer_is_trusted("127.0.0.1".parse().unwrap(), &trusted));
        assert!(peer_is_trusted(
            "::1".parse::<std::net::Ipv6Addr>().unwrap().into(),
            &trusted
        ));
        assert!(!peer_is_trusted("10.0.0.1".parse().unwrap(), &trusted));
    }

    #[test]
    fn test_peer_is_trusted_empty() {
        // No proxies trusted → no peer is trusted.
        let trusted: Vec<IpNet> = vec![];
        assert!(!peer_is_trusted("127.0.0.1".parse().unwrap(), &trusted));
    }

    // ── extract_client_ip ────────────────────────────────────────────

    fn make_headers(pairs: &[(&str, &str)]) -> HeaderMap {
        let mut h = HeaderMap::new();
        for (k, v) in pairs {
            h.insert(
                HeaderName::from_str(k).expect("valid header name"),
                v.parse().expect("valid header value"),
            );
        }
        h
    }

    #[test]
    fn test_extract_client_ip_peer_only() {
        // No proxy headers — must return peer IP.
        let peer: SocketAddr = "192.168.1.50:12345".parse().unwrap();
        let headers = HeaderMap::new();
        let ip = extract_client_ip(&headers, peer, &[]);
        assert_eq!(ip.to_string(), "192.168.1.50");
    }

    #[test]
    fn test_extract_client_ip_untrusted_proxy_ignores_xff() {
        // Peer is NOT in trusted list — X-Forwarded-For must be ignored.
        let peer: SocketAddr = "192.168.1.50:12345".parse().unwrap();
        let headers = make_headers(&[("x-forwarded-for", "1.2.3.4")]);
        let trusted = vec![parse("10.0.0.0/8")];
        let ip = extract_client_ip(&headers, peer, &trusted);
        assert_eq!(ip.to_string(), "192.168.1.50");
    }

    #[test]
    fn test_extract_client_ip_trusted_proxy_uses_xff() {
        // Peer is loopback (trusted) — X-Forwarded-For is the real client.
        let peer: SocketAddr = "127.0.0.1:9080".parse().unwrap();
        let headers = make_headers(&[("x-forwarded-for", "203.0.113.42")]);
        let trusted = vec![parse("127.0.0.1/32"), parse("::1/128")];
        let ip = extract_client_ip(&headers, peer, &trusted);
        assert_eq!(ip.to_string(), "203.0.113.42");
    }

    #[test]
    fn test_extract_client_ip_xff_chain_believes_the_right_end() {
        let peer: SocketAddr = "127.0.0.1:9080".parse().unwrap();
        let trusted = vec![parse("127.0.0.1/32"), parse("10.0.0.0/8")];
        for (chain, want) in [
            // Our proxies are skipped, whatever the visitor sent is ignored.
            ("203.0.113.42, 10.0.0.1, 127.0.0.1", "203.0.113.42"),
            ("1.2.3.4, 203.0.113.42, 10.0.0.1", "203.0.113.42"),
            ("127.0.0.1, 203.0.113.42", "203.0.113.42"),
            ("junk, 203.0.113.42", "203.0.113.42"),
            // A client on a trusted network.
            ("10.0.0.7, 10.0.0.1", "10.0.0.7"),
            ("junk, 10.0.0.7", "10.0.0.7"),
        ] {
            let headers = make_headers(&[("x-forwarded-for", chain)]);
            assert_eq!(extract_client_ip(&headers, peer, &trusted).to_string(), want, "{chain}");
        }
    }

    #[test]
    fn test_extract_client_ip_malformed_xff_falls_back_to_x_real_ip() {
        let peer: SocketAddr = "127.0.0.1:9080".parse().unwrap();
        let headers = make_headers(&[
            ("x-forwarded-for", "not-an-ip"),
            ("x-real-ip", "203.0.113.99"),
        ]);
        let trusted = vec![parse("127.0.0.1/32")];
        let ip = extract_client_ip(&headers, peer, &trusted);
        assert_eq!(ip.to_string(), "203.0.113.99");
    }

    #[test]
    fn test_extract_client_ip_malformed_all_falls_back_to_peer() {
        let peer: SocketAddr = "127.0.0.1:9080".parse().unwrap();
        let headers = make_headers(&[
            ("x-forwarded-for", "not-an-ip"),
            ("x-real-ip", "also-not-an-ip"),
        ]);
        let trusted = vec![parse("127.0.0.1/32")];
        let ip = extract_client_ip(&headers, peer, &trusted);
        assert_eq!(ip.to_string(), "127.0.0.1");
    }

    #[test]
    fn test_extract_client_ip_trusted_proxy_no_xff() {
        // Trusted proxy but no X-Forwarded-For header — use peer (the proxy).
        let peer: SocketAddr = "127.0.0.1:9080".parse().unwrap();
        let headers = HeaderMap::new();
        let trusted = vec![parse("127.0.0.1/32")];
        let ip = extract_client_ip(&headers, peer, &trusted);
        assert_eq!(ip.to_string(), "127.0.0.1");
    }
}

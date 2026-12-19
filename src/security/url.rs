//! Shared outbound-URL safety guard.
//!
//! Both the AI endpoint validator and the plugin HTTP host function need
//! to decide whether an outbound URL is safe to call. Pre-extraction
//! each had its own bespoke classifier with subtly different rules — see
//! Pattern 4 in `critique/cr_summary.md`. This module is the single
//! source of truth for "what counts as a safe URL", parameterised by
//! [`OutboundPolicy`] so each caller can encode its own posture.
//!
//! ## Policies
//!
//! - **AI endpoint** (`OutboundPolicy::ai_endpoint`): allow loopback +
//!   container-runtime hostnames (host.docker.internal,
//!   host.containers.internal) because local Ollama is a common
//!   configuration; block private/link-local IPs and `.local` /
//!   `.localhost` / `.internal` suffixes; resolve DNS and re-apply the
//!   IP-class checks to every resolved address.
//! - **Plugin default** (`OutboundPolicy::plugin_default`): block
//!   loopback, private, link-local, and the same domain suffixes. No
//!   DNS resolution (acknowledged TOCTOU gap, tracked separately).
//! - **Plugin with `LocalHttpFetch`** (`OutboundPolicy::plugin_local_http_fetch`):
//!   scheme + host-presence checks only; LAN/loopback bypass is the
//!   whole point of granting this permission.
//!
//! ## Behaviour notes
//!
//! - URL parsing uses `url::Url::parse` for all callers, replacing the
//!   AI's bespoke string-slicing parser. Net result: subtly more strict
//!   parsing for AI but identical end behaviour on the tested inputs.
//! - Scheme is always restricted to `http` / `https` — no policy knob.
//! - DNS resolution uses `tokio::net::lookup_host` with a configurable
//!   timeout. Hostnames whose ANY resolved address is blocked are
//!   themselves blocked (DNS-rebinding defense). Unresolvable hostnames
//!   fail closed.

use std::net::IpAddr;
use std::time::Duration;

/// Encodes the caller's posture for outbound URL safety. See module
/// docs for the standard policies.
#[derive(Debug, Clone)]
pub struct OutboundPolicy {
    /// Loopback addresses (127.0.0.0/8, ::1).
    pub allow_loopback: bool,
    /// IPv4 0.0.0.0 / IPv6 unspecified `::`.
    pub allow_unspecified: bool,
    /// RFC 1918 private + IPv6 unique-local (fc00::/7).
    pub allow_private: bool,
    /// 169.254.0.0/16 + IPv6 unicast link-local.
    pub allow_link_local: bool,
    /// IPv4 + IPv6 multicast.
    pub allow_multicast: bool,
    /// IPv4 limited broadcast (255.255.255.255).
    pub allow_broadcast: bool,
    /// IPv4 documentation ranges (192.0.2.0/24 etc).
    pub allow_documentation: bool,
    /// Domain names whose entire family (the literal name AND any
    /// subdomain ending in `.name`) is rejected. Stored without the
    /// leading dot — the matcher tries both `host == name` and
    /// `host.ends_with(".name")`. So `"localhost"` blocks `localhost`
    /// AND `foo.localhost`, but NOT `notlocalhost`.
    pub blocked_domain_names: &'static [&'static str],
    /// Hostnames (lowercased) that bypass every IP-class and DNS check.
    /// Used for `host.containers.internal` / `host.docker.internal`,
    /// which intentionally resolve to LAN addresses but are documented
    /// escape hatches from inside containers.
    pub allowed_host_exceptions: &'static [&'static str],
    /// Resolve hostnames to IPs and re-apply the IP-class policy to
    /// every resolved address. Ignored by `check_url_static`.
    pub resolve_dns: bool,
    /// Total time budget for the DNS lookup. Ignored when
    /// `resolve_dns` is false or when `check_url_static` is called.
    pub dns_timeout: Duration,
}

impl OutboundPolicy {
    /// Policy used by the AI endpoint validator: allow local Ollama,
    /// block LAN, resolve DNS so a hostname pointing at `10.0.0.1`
    /// doesn't slip through.
    pub const fn ai_endpoint() -> Self {
        Self {
            allow_loopback: true,
            allow_unspecified: true,
            allow_private: false,
            allow_link_local: false,
            allow_multicast: false,
            allow_broadcast: false,
            allow_documentation: false,
            blocked_domain_names: &["local", "localhost", "internal"],
            // `localhost` short-circuits the blocklist because local
            // Ollama is the AI policy's whole reason for existing.
            // The container-runtime hostnames are documented escape
            // hatches whose resolved IPs would otherwise be rejected
            // as LAN.
            allowed_host_exceptions: &[
                "localhost",
                "host.containers.internal",
                "host.docker.internal",
            ],
            resolve_dns: true,
            dns_timeout: Duration::from_secs(5),
        }
    }

    /// Default policy for plugin HTTP fetches: deny anything that could
    /// be the local API or LAN infrastructure. No DNS resolution today —
    /// the plugin host function is sync and DNS would require an async
    /// boundary; the TOCTOU gap is documented at the call site.
    pub const fn plugin_default() -> Self {
        Self {
            allow_loopback: false,
            allow_unspecified: false,
            allow_private: false,
            allow_link_local: false,
            allow_multicast: false,
            allow_broadcast: false,
            allow_documentation: false,
            blocked_domain_names: &["local", "localhost", "internal"],
            allowed_host_exceptions: &[],
            resolve_dns: false,
            dns_timeout: Duration::from_secs(5),
        }
    }

    /// Plugin policy when `LocalHttpFetch` permission is granted: skip
    /// every host-class check. Scheme + host-presence are still
    /// enforced (handled by `check_url_*` regardless of policy).
    pub const fn plugin_local_http_fetch() -> Self {
        Self {
            allow_loopback: true,
            allow_unspecified: true,
            allow_private: true,
            allow_link_local: true,
            allow_multicast: true,
            allow_broadcast: true,
            allow_documentation: true,
            blocked_domain_names: &[],
            allowed_host_exceptions: &[],
            resolve_dns: false,
            dns_timeout: Duration::from_secs(5),
        }
    }
}

/// Synchronous URL check: parse, scheme/host presence, host-class checks
/// for IP literals and domain-suffix blocks. Does NOT perform DNS
/// resolution even when the policy requests it — callers that can't
/// `.await` use this entry point.
pub fn check_url_static(url: &str, policy: &OutboundPolicy) -> Result<(), String> {
    let parsed = parse_outbound_url(url)?;
    let host = parsed.host().ok_or_else(|| "URL has no host".to_string())?;
    classify_host_static(&host, policy)
}

/// Asynchronous URL check: same as `check_url_static`, plus DNS
/// resolution when `policy.resolve_dns` is true. A hostname whose
/// resolved IPs include ANY blocked address is itself blocked, so DNS
/// rebinding (host points at a public IP at validation time, private at
/// request time) doesn't get a free pass on at least the validation
/// pass. Unresolvable hostnames fail closed.
pub async fn check_url(url: &str, policy: &OutboundPolicy) -> Result<(), String> {
    let parsed = parse_outbound_url(url)?;
    let host = parsed.host().ok_or_else(|| "URL has no host".to_string())?;

    classify_host_static(&host, policy)?;

    // Static check passed. If the policy doesn't ask for DNS, or the
    // host is already an IP literal (no DNS to do), we're done.
    if !policy.resolve_dns {
        return Ok(());
    }
    let domain = match &host {
        ::url::Host::Domain(d) => d.to_ascii_lowercase(),
        ::url::Host::Ipv4(_) | ::url::Host::Ipv6(_) => return Ok(()),
    };
    // Host exceptions also short-circuit the DNS pass — that's the
    // whole point of host.docker.internal etc.
    if policy
        .allowed_host_exceptions
        .iter()
        .any(|h| h.eq_ignore_ascii_case(&domain))
    {
        return Ok(());
    }

    // Port doesn't affect resolution; lookup_host just yields SocketAddrs
    // with that port and we throw it away.
    let lookup = tokio::net::lookup_host((domain.as_str(), 0_u16));
    let result = tokio::time::timeout(policy.dns_timeout, lookup).await;
    let addrs = match result {
        Ok(Ok(iter)) => iter,
        Ok(Err(e)) => return Err(format!("Host did not resolve: {}", e)),
        Err(_) => return Err("DNS lookup timed out".to_string()),
    };

    let mut seen_any = false;
    for addr in addrs {
        seen_any = true;
        if let Some(reason) = ip_violation(addr.ip(), policy) {
            return Err(format!("Resolved IP rejected: {}", reason));
        }
    }
    if !seen_any {
        return Err("Host did not resolve to any IP address".to_string());
    }
    Ok(())
}

fn parse_outbound_url(input: &str) -> Result<::url::Url, String> {
    let parsed = ::url::Url::parse(input).map_err(|_| "Invalid URL".to_string())?;
    let scheme = parsed.scheme();
    if scheme != "http" && scheme != "https" {
        return Err(format!(
            "Scheme '{}' is not allowed (only http or https)",
            scheme
        ));
    }
    Ok(parsed)
}

/// Synchronous classification of a parsed host against the policy.
/// Used by both entry points; the async one additionally does DNS.
fn classify_host_static(host: &::url::Host<&str>, policy: &OutboundPolicy) -> Result<(), String> {
    match host {
        ::url::Host::Ipv4(ip) => {
            if let Some(reason) = ip_violation(IpAddr::V4(*ip), policy) {
                return Err(format!("IP address rejected: {}", reason));
            }
        }
        ::url::Host::Ipv6(ip) => {
            if let Some(reason) = ip_violation(IpAddr::V6(*ip), policy) {
                return Err(format!("IP address rejected: {}", reason));
            }
        }
        ::url::Host::Domain(d) => {
            let lower = d.to_ascii_lowercase();
            if policy
                .allowed_host_exceptions
                .iter()
                .any(|h| h.eq_ignore_ascii_case(&lower))
            {
                return Ok(());
            }
            for name in policy.blocked_domain_names {
                if lower == *name || lower.ends_with(&format!(".{}", name)) {
                    return Err(format!("Host name '{}' is blocked", name));
                }
            }
        }
    }
    Ok(())
}

/// Whether `ip` passes the policy's IP-class checks. Used by the plugin
/// HTTP client's DNS resolver to drop blocked addresses before connecting.
pub fn ip_allowed(ip: IpAddr, policy: &OutboundPolicy) -> bool {
    ip_violation(ip, policy).is_none()
}

/// Return a short reason string when the IP violates the policy, or
/// None when it passes. The reason is safe for API consumption (no
/// addresses or stack traces).
fn ip_violation(ip: IpAddr, policy: &OutboundPolicy) -> Option<&'static str> {
    // `::ffff:127.0.0.1` is 127.0.0.1: judge IPv4-mapped addresses as IPv4.
    if let IpAddr::V6(v6) = ip {
        if let Some(v4) = v6.to_ipv4_mapped() {
            return ip_violation(IpAddr::V4(v4), policy);
        }
    }
    match ip {
        IpAddr::V4(v4) => {
            if v4.is_loopback() && !policy.allow_loopback {
                return Some("loopback");
            }
            if v4.is_unspecified() && !policy.allow_unspecified {
                return Some("unspecified");
            }
            if v4.is_private() && !policy.allow_private {
                return Some("private");
            }
            if v4.is_link_local() && !policy.allow_link_local {
                return Some("link-local");
            }
            if v4.is_multicast() && !policy.allow_multicast {
                return Some("multicast");
            }
            if v4.is_broadcast() && !policy.allow_broadcast {
                return Some("broadcast");
            }
            if v4.is_documentation() && !policy.allow_documentation {
                return Some("documentation");
            }
        }
        IpAddr::V6(v6) => {
            if v6.is_loopback() && !policy.allow_loopback {
                return Some("loopback");
            }
            if v6.is_unspecified() && !policy.allow_unspecified {
                return Some("unspecified");
            }
            if v6.is_unique_local() && !policy.allow_private {
                return Some("private (unique-local)");
            }
            if v6.is_unicast_link_local() && !policy.allow_link_local {
                return Some("link-local");
            }
            if v6.is_multicast() && !policy.allow_multicast {
                return Some("multicast");
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ipv4_mapped_ipv6_is_judged_as_ipv4() {
        let p = OutboundPolicy::plugin_default();
        assert!(check_url_static("http://[::ffff:127.0.0.1]/", &p).is_err());
        assert!(check_url_static("http://[::ffff:192.168.1.10]/", &p).is_err());
        assert!(check_url_static("http://[::ffff:8.8.8.8]/", &p).is_ok());
        assert!(!ip_allowed("::ffff:10.0.0.1".parse().unwrap(), &p));
        assert!(ip_allowed("::ffff:127.0.0.1".parse().unwrap(), &OutboundPolicy::ai_endpoint()));
    }

    #[test]
    fn ai_policy_allows_loopback_literals() {
        let p = OutboundPolicy::ai_endpoint();
        assert!(check_url_static("http://127.0.0.1:11434", &p).is_ok());
        assert!(check_url_static("http://[::1]:11434", &p).is_ok());
    }

    #[test]
    fn ai_policy_rejects_private_literals() {
        let p = OutboundPolicy::ai_endpoint();
        assert!(check_url_static("http://10.0.0.1", &p).is_err());
        assert!(check_url_static("http://172.16.0.1", &p).is_err());
        assert!(check_url_static("http://192.168.1.1", &p).is_err());
        assert!(check_url_static("http://169.254.42.1", &p).is_err());
    }

    #[test]
    fn ai_policy_allows_public_literals() {
        let p = OutboundPolicy::ai_endpoint();
        assert!(check_url_static("https://8.8.8.8", &p).is_ok());
        assert!(check_url_static("https://[2606:4700:4700::1111]", &p).is_ok());
    }

    #[test]
    fn ai_policy_blocks_internal_suffixes() {
        let p = OutboundPolicy::ai_endpoint();
        assert!(check_url_static("http://api.local", &p).is_err());
        assert!(check_url_static("http://api.internal", &p).is_err());
        assert!(check_url_static("http://api.localhost", &p).is_err());
    }

    #[test]
    fn ai_policy_allows_container_runtime_hosts() {
        let p = OutboundPolicy::ai_endpoint();
        assert!(check_url_static("http://host.containers.internal:11434", &p).is_ok());
        assert!(check_url_static("http://host.docker.internal:11434", &p).is_ok());
        assert!(check_url_static("http://HOST.CONTAINERS.INTERNAL:11434", &p).is_ok());
    }

    #[test]
    fn plugin_default_blocks_loopback_and_private() {
        let p = OutboundPolicy::plugin_default();
        assert!(check_url_static("http://127.0.0.1", &p).is_err());
        assert!(check_url_static("http://localhost", &p).is_err());
        assert!(check_url_static("http://192.168.1.5", &p).is_err());
        assert!(check_url_static("http://10.0.0.1", &p).is_err());
        assert!(check_url_static("http://[::1]", &p).is_err());
    }

    #[test]
    fn plugin_default_allows_public_hosts() {
        let p = OutboundPolicy::plugin_default();
        assert!(check_url_static("https://example.com", &p).is_ok());
        assert!(check_url_static("https://api.example.com:8080/foo?x=1", &p).is_ok());
        assert!(check_url_static("https://8.8.8.8", &p).is_ok());
    }

    #[test]
    fn plugin_local_http_fetch_allows_everything() {
        let p = OutboundPolicy::plugin_local_http_fetch();
        assert!(check_url_static("http://127.0.0.1", &p).is_ok());
        assert!(check_url_static("http://10.0.0.1", &p).is_ok());
        assert!(check_url_static("http://localhost", &p).is_ok());
        assert!(check_url_static("http://192.168.1.5", &p).is_ok());
        assert!(check_url_static("http://[::1]", &p).is_ok());
        assert!(check_url_static("https://example.com", &p).is_ok());
    }

    #[test]
    fn rejects_non_http_schemes_regardless_of_policy() {
        let pol_strict = OutboundPolicy::plugin_default();
        let pol_open = OutboundPolicy::plugin_local_http_fetch();
        for p in [&pol_strict, &pol_open] {
            assert!(check_url_static("file:///etc/passwd", p).is_err());
            assert!(check_url_static("ftp://example.com/", p).is_err());
            assert!(check_url_static("gopher://example.com/", p).is_err());
        }
    }

    #[test]
    fn rejects_malformed_urls() {
        let p = OutboundPolicy::plugin_default();
        assert!(check_url_static("not a url", &p).is_err());
        assert!(check_url_static("://no-scheme", &p).is_err());
        assert!(check_url_static("", &p).is_err());
    }

    #[test]
    fn ai_unique_local_v6_blocked() {
        let p = OutboundPolicy::ai_endpoint();
        // fc00::/7 — unique-local IPv6 is the v6 equivalent of RFC 1918.
        assert!(check_url_static("http://[fc00::1]", &p).is_err());
        assert!(check_url_static("http://[fdab::5]", &p).is_err());
    }

    #[test]
    fn ai_link_local_v6_blocked() {
        let p = OutboundPolicy::ai_endpoint();
        assert!(check_url_static("http://[fe80::1]", &p).is_err());
    }

    #[test]
    fn check_url_async_passes_static_path_first() {
        // resolve_dns=false → check_url is exactly check_url_static.
        let p = OutboundPolicy::plugin_default();
        let result =
            tokio::runtime::Runtime::new()
                .unwrap()
                .block_on(check_url("http://10.0.0.1", &p));
        assert!(result.is_err());
    }

    #[tokio::test]
    async fn check_url_resolves_when_policy_asks() {
        // Use a deliberately-unresolvable .invalid TLD (RFC 6761) so the
        // DNS branch runs but doesn't depend on real internet.
        let p = OutboundPolicy::ai_endpoint();
        let result = check_url("http://nonexistent.invalid", &p).await;
        assert!(result.is_err());
    }

    #[tokio::test]
    async fn check_url_short_circuits_for_ip_literals() {
        // Even with resolve_dns=true the function returns immediately
        // for IP literals — no DNS lookup, instant decision.
        let p = OutboundPolicy::ai_endpoint();
        assert!(check_url("http://127.0.0.1", &p).await.is_ok());
        assert!(check_url("http://10.0.0.1", &p).await.is_err());
    }

    #[tokio::test]
    async fn check_url_short_circuits_for_host_exceptions() {
        // host.docker.internal would normally resolve to a LAN IP and
        // get rejected; the exception list lets it through.
        let p = OutboundPolicy::ai_endpoint();
        assert!(
            check_url("http://host.docker.internal:11434", &p)
                .await
                .is_ok()
        );
    }
}

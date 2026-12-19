//! Plugin outbound HTTP (§80 hardening).
//!
//! One pair of blocking clients shared by every plugin call (dispatch, events,
//! scheduler): `strict` for plugins with only `http_fetch`, `local` for plugins
//! that also hold `local_http_fetch`. The URL a plugin names is checked by
//! `security::url` before the request; these clients make sure the request
//! can't get around that check:
//!
//! - **Redirects** are re-checked hop by hop with the same policy (and capped
//!   at [`MAX_REDIRECTS`]), so a public URL can't bounce the request to
//!   `127.0.0.1` or the LAN.
//! - **DNS**: the strict client resolves names itself and drops loopback,
//!   private, link-local… addresses before connecting, so a public-looking
//!   hostname that points at the LAN fails (and a rebinding answer can't slip
//!   in between a check and the connect — the check *is* the connect).
//! - **Response size** is capped by the caller (see `read_capped`).

use std::io::Read;
use std::net::SocketAddr;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use reqwest::redirect;

use super::manifest::PluginPermission;
use crate::security::url::{check_url_static, ip_allowed, OutboundPolicy};

/// Most redirects one fetch may follow.
pub const MAX_REDIRECTS: usize = 5;
/// Per-request timeout (connect + transfer).
pub const TIMEOUT: Duration = Duration::from_secs(15);

/// The two shared clients. Cheap to clone (`Arc` inside reqwest).
pub struct PluginHttp {
    strict: reqwest::blocking::Client,
    local: reqwest::blocking::Client,
}

impl PluginHttp {
    /// The client for a plugin's permissions.
    pub fn for_permissions(&self, permissions: &[PluginPermission]) -> &reqwest::blocking::Client {
        if permissions.contains(&PluginPermission::LocalHttpFetch) {
            &self.local
        } else {
            &self.strict
        }
    }
}

/// The process-wide clients, built on first use.
///
/// Built on a fresh OS thread: `reqwest::blocking::Client` owns a Tokio
/// runtime, and creating or dropping one from inside an async context panics.
pub fn clients() -> Arc<PluginHttp> {
    static CLIENTS: OnceLock<Arc<PluginHttp>> = OnceLock::new();
    CLIENTS
        .get_or_init(|| {
            std::thread::spawn(|| {
                Arc::new(PluginHttp {
                    strict: build(OutboundPolicy::plugin_default(), true),
                    local: build(OutboundPolicy::plugin_local_http_fetch(), false),
                })
            })
            .join()
            .expect("plugin HTTP client builder thread should not panic")
        })
        .clone()
}

fn build(policy: OutboundPolicy, guard_dns: bool) -> reqwest::blocking::Client {
    let redirect_policy = policy.clone();
    let mut builder = reqwest::blocking::Client::builder()
        .timeout(TIMEOUT)
        .user_agent(concat!("hnotes-plugin/", env!("CARGO_PKG_VERSION")))
        .redirect(redirect::Policy::custom(move |attempt| {
            if attempt.previous().len() >= MAX_REDIRECTS {
                attempt.error("too many redirects")
            } else if check_url_static(attempt.url().as_str(), &redirect_policy).is_ok() {
                attempt.follow()
            } else {
                attempt.error("redirect to a blocked address")
            }
        }));
    if guard_dns {
        builder = builder.dns_resolver(Arc::new(GuardedResolver { policy }));
    }
    builder
        .build()
        .expect("reqwest blocking client should build")
}

/// Resolves with the system resolver, then keeps only addresses the policy
/// allows. No allowed address → the lookup fails and so does the request.
struct GuardedResolver {
    policy: OutboundPolicy,
}

impl Resolve for GuardedResolver {
    fn resolve(&self, name: Name) -> Resolving {
        let policy = self.policy.clone();
        Box::pin(async move {
            let host = name.as_str().to_string();
            let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host.as_str(), 0))
                .await?
                .filter(|a| ip_allowed(a.ip(), &policy))
                .collect();
            if addrs.is_empty() {
                return Err(format!("{host} resolves only to blocked addresses").into());
            }
            Ok(Box::new(addrs.into_iter()) as Addrs)
        })
    }
}

/// Read at most `cap` bytes of a response body. `Ok(None)` means the body is
/// larger than `cap` (the caller reports "buffer too small" without having
/// buffered an unbounded body).
pub fn read_capped(resp: reqwest::blocking::Response, cap: usize) -> std::io::Result<Option<Vec<u8>>> {
    let mut out = Vec::new();
    resp.take(cap as u64 + 1).read_to_end(&mut out)?;
    Ok((out.len() <= cap).then_some(out))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::net::TcpListener;

    /// A one-shot HTTP server on 127.0.0.1 answering every request with
    /// `response`. Returns its base URL.
    fn serve(response: &'static str, hits: Arc<std::sync::atomic::AtomicUsize>) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                hits.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                let mut stream = stream;
                let mut buf = [0u8; 2048];
                let _ = stream.read(&mut buf);
                let _ = stream.write_all(response.as_bytes());
            }
        });
        format!("http://{addr}")
    }

    fn fetch(client: &reqwest::blocking::Client, url: String) -> Result<String, String> {
        let client = client.clone();
        std::thread::spawn(move || {
            client
                .get(url)
                .send()
                .and_then(|r| r.text())
                .map_err(|e| {
                    // The reason is in the source chain, not the top error.
                    let mut msg = e.to_string();
                    let mut src = std::error::Error::source(&e);
                    while let Some(s) = src {
                        msg.push_str(": ");
                        msg.push_str(&s.to_string());
                        src = s.source();
                    }
                    msg
                })
        })
        .join()
        .unwrap()
    }

    #[test]
    fn local_client_follows_allowed_redirects_but_not_forever() {
        let hits = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let target = serve("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok", hits.clone());
        let leak: &'static str = Box::leak(
            format!("HTTP/1.1 302 Found\r\nLocation: {target}/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                .into_boxed_str(),
        );
        let bouncer = serve(leak, Arc::new(Default::default()));
        let c = clients();
        let local = c.for_permissions(&[PluginPermission::HttpFetch, PluginPermission::LocalHttpFetch]);
        assert_eq!(fetch(local, format!("{bouncer}/")).unwrap(), "ok");

        // A redirect loop stops after MAX_REDIRECTS.
        let looping: &'static str =
            "HTTP/1.1 302 Found\r\nLocation: /again\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        let loop_url = serve(looping, Arc::new(Default::default()));
        let err = fetch(local, format!("{loop_url}/")).unwrap_err();
        assert!(err.contains("too many redirects"), "{err}");
    }

    #[test]
    fn strict_client_refuses_redirects_and_names_that_reach_the_lan() {
        let hits = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let target = serve("HTTP/1.1 200 OK\r\nContent-Length: 6\r\nConnection: close\r\n\r\nsecret", hits.clone());
        let c = clients();
        let strict = c.for_permissions(&[PluginPermission::HttpFetch]);

        // `localhost` resolves to 127.0.0.1: the resolver drops it, so the
        // request never connects. (This is the path a redirect from a public
        // host to `http://localhost:…` takes too.)
        let port = target.rsplit(':').next().unwrap();
        let err = fetch(strict, format!("http://localhost:{port}/")).unwrap_err();
        assert!(err.contains("blocked"), "{err}");

        assert!(check_url_static("http://[::ffff:127.0.0.1]/", &OutboundPolicy::plugin_default()).is_err());
        assert_eq!(hits.load(std::sync::atomic::Ordering::SeqCst), 0, "nothing reached the LAN server");
    }

    #[test]
    fn redirects_are_rechecked_with_the_policy() {
        // A policy like the strict one but allowing loopback, so the first
        // hop (a local test server) is allowed and the redirect is what's
        // judged: it points at a private address and must be refused.
        let policy = OutboundPolicy { allow_loopback: true, ..OutboundPolicy::plugin_default() };
        let client = std::thread::spawn(move || build(policy, false)).join().unwrap();
        let bouncer = serve(
            "HTTP/1.1 302 Found\r\nLocation: http://10.255.255.1/x\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
            Arc::new(Default::default()),
        );
        let err = fetch(&client, format!("{bouncer}/")).unwrap_err();
        assert!(err.contains("redirect to a blocked address"), "{err}");
    }

    #[test]
    fn read_capped_stops_at_the_cap() {
        let hits = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let url = serve("HTTP/1.1 200 OK\r\nContent-Length: 10\r\nConnection: close\r\n\r\n0123456789", hits);
        let c = clients();
        let local = c.for_permissions(&[PluginPermission::HttpFetch, PluginPermission::LocalHttpFetch]).clone();
        let (small, exact) = std::thread::spawn(move || {
            let small = read_capped(local.get(&url).send().unwrap(), 4).unwrap();
            let exact = read_capped(local.get(&url).send().unwrap(), 10).unwrap();
            (small, exact)
        })
        .join()
        .unwrap();
        assert_eq!(small, None);
        assert_eq!(exact.as_deref(), Some(&b"0123456789"[..]));
    }
}

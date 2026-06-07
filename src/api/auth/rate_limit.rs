// Per-IP rate limiter for setup_pincode / login / change_pincode.
//
// Limits per IP are configured at construction time (see Settings in
// src/config.rs: rate_limit_max_attempts, rate_limit_lockout_seconds).

use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::{Arc, Mutex};
use std::time::Instant;

struct RateLimitEntry {
    attempts: u32,
    locked_until: Option<Instant>,
}

#[derive(Clone)]
pub struct RateLimiter {
    entries: Arc<Mutex<HashMap<IpAddr, RateLimitEntry>>>,
    max_attempts: u32,
    lockout_secs: u64,
}

impl RateLimiter {
    pub fn with_config(max_attempts: u32, lockout_secs: u64) -> Self {
        Self {
            entries: Arc::new(Mutex::new(HashMap::new())),
            max_attempts,
            lockout_secs,
        }
    }

    /// Increment the attempt counter for `ip` and report whether the caller
    /// is locked out.
    ///
    /// - `Ok(())` — under the threshold, the attempt is recorded.
    /// - `Err((attempts, retry_after_secs))` — `attempts` is the count that
    ///   tripped the lockout, `retry_after_secs` is how long until the
    ///   lockout window expires (caller should set `Retry-After` to this).
    ///
    /// Lockout triggers when the counter *exceeds* `max_attempts`. So with
    /// `max_attempts = 5`, the first 5 failed attempts return `Ok` and the
    /// 6th returns `Err`.
    pub fn check_and_incr(&self, ip: IpAddr) -> Result<(), (u32, u64)> {
        let mut entries = self.entries.lock().unwrap();
        let now = Instant::now();
        let entry = entries.entry(ip).or_insert(RateLimitEntry {
            attempts: 0,
            locked_until: None,
        });

        if let Some(locked_until) = entry.locked_until {
            if now < locked_until {
                let remaining = (locked_until - now).as_secs() + 1;
                return Err((entry.attempts, remaining));
            }
            entry.locked_until = None;
            entry.attempts = 0;
        }

        entry.attempts += 1;
        if entry.attempts > self.max_attempts {
            entry.locked_until = Some(now + std::time::Duration::from_secs(self.lockout_secs));
            let remaining = self.lockout_secs;
            Err((entry.attempts, remaining))
        } else {
            Ok(())
        }
    }

    /// Clear the rate-limit state for `ip`. Called after a successful auth
    /// so legitimate users aren't penalized by an early mistake.
    pub fn reset(&self, ip: &IpAddr) {
        let mut entries = self.entries.lock().unwrap();
        entries.remove(ip);
    }

    /// Test/diagnostic helper: number of distinct IPs currently tracked.
    /// Not used in production paths.
    #[allow(dead_code)]
    pub fn tracked_count(&self) -> usize {
        self.entries.lock().unwrap().len()
    }
}

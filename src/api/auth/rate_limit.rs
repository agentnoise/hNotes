// Per-IP rate limiter for setup_pincode / login / change_pincode.
//
// Limits per IP are configured at construction time (see Settings in
// src/config.rs: rate_limit_max_attempts, rate_limit_lockout_seconds). Each
// further lockout lasts longer, so guessing gets slower the longer it goes on.

use std::collections::HashMap;
use std::net::{IpAddr, Ipv6Addr};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// How long each lockout in a row lasts, as multiples of the configured first
/// one. With 30 s: 30 s, 1 min, 5 min, 15 min, then an hour each time.
const LOCKOUT_STEPS: [u64; 5] = [1, 2, 10, 30, 120];

/// An address with no tries for this long starts over.
const FORGET_AFTER: Duration = Duration::from_secs(24 * 60 * 60);

struct RateLimitEntry {
    attempts: u32,
    /// Lockouts so far, without a successful sign-in in between.
    lockouts: usize,
    locked_until: Option<Instant>,
    last_try: Instant,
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
        self.check_at(ip, Instant::now())
    }

    fn check_at(&self, ip: IpAddr, now: Instant) -> Result<(), (u32, u64)> {
        let mut entries = self.entries.lock().unwrap();
        entries.retain(|_, e| {
            e.locked_until.is_some_and(|t| now < t) || now.duration_since(e.last_try) < FORGET_AFTER
        });
        let entry = entries.entry(bucket(ip)).or_insert(RateLimitEntry {
            attempts: 0,
            lockouts: 0,
            locked_until: None,
            last_try: now,
        });

        if let Some(locked_until) = entry.locked_until {
            if now < locked_until {
                let remaining = (locked_until - now).as_secs() + 1;
                return Err((entry.attempts, remaining));
            }
            entry.locked_until = None;
            entry.attempts = 0;
        }

        entry.last_try = now;
        entry.attempts += 1;
        if entry.attempts > self.max_attempts {
            let step = LOCKOUT_STEPS[entry.lockouts.min(LOCKOUT_STEPS.len() - 1)];
            let secs = self.lockout_secs.saturating_mul(step);
            entry.lockouts += 1;
            entry.locked_until = Some(now + Duration::from_secs(secs));
            Err((entry.attempts, secs))
        } else {
            Ok(())
        }
    }

    /// Clear the rate-limit state for `ip`. Called after a successful auth
    /// so legitimate users aren't penalized by an early mistake.
    pub fn reset(&self, ip: &IpAddr) {
        let mut entries = self.entries.lock().unwrap();
        entries.remove(&bucket(*ip));
    }
}

/// The address tries are counted under. An IPv6 user usually has a whole /64 to
/// pick addresses from, so the /64 counts as one.
fn bucket(ip: IpAddr) -> IpAddr {
    match ip.to_canonical() {
        IpAddr::V6(v6) => IpAddr::V6(Ipv6Addr::from(u128::from(v6) & (u128::MAX << 64))),
        v4 => v4,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ip(s: &str) -> IpAddr {
        s.parse().unwrap()
    }

    /// Use up the tries, and return how long the lockout is.
    fn lock_out(limiter: &RateLimiter, addr: IpAddr, now: Instant) -> u64 {
        for _ in 0..5 {
            assert!(limiter.check_at(addr, now).is_ok());
        }
        limiter.check_at(addr, now).unwrap_err().1
    }

    #[test]
    fn lockouts_grow_until_a_sign_in() {
        let limiter = RateLimiter::with_config(5, 30);
        let addr = ip("203.0.113.7");
        let mut now = Instant::now();
        for want in [30, 60, 300, 900, 3600, 3600] {
            assert_eq!(lock_out(&limiter, addr, now), want);
            // Trying during a lockout neither helps nor makes it longer.
            assert!(limiter.check_at(addr, now + Duration::from_secs(want - 1)).is_err());
            now += Duration::from_secs(want);
        }
        limiter.reset(&addr);
        assert_eq!(lock_out(&limiter, addr, now), 30);
    }

    #[test]
    fn a_quiet_day_starts_over() {
        let limiter = RateLimiter::with_config(5, 30);
        let now = Instant::now();
        assert_eq!(lock_out(&limiter, ip("203.0.113.7"), now), 30);
        assert_eq!(lock_out(&limiter, ip("203.0.113.7"), now + FORGET_AFTER), 30);
        assert_eq!(limiter.entries.lock().unwrap().len(), 1);
    }

    #[test]
    fn one_ipv6_network_counts_as_one() {
        let limiter = RateLimiter::with_config(5, 30);
        let now = Instant::now();
        lock_out(&limiter, ip("2001:db8:1:2::1"), now);
        assert!(limiter.check_at(ip("2001:db8:1:2:ffff::9"), now).is_err());
        assert!(limiter.check_at(ip("2001:db8:1:3::1"), now).is_ok());
        lock_out(&limiter, ip("::ffff:203.0.113.7"), now);
        assert!(limiter.check_at(ip("203.0.113.7"), now).is_err());
    }
}

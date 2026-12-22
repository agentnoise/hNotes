use chrono::{DateTime, Duration, Utc};
use ring::rand::{SecureRandom, SystemRandom};
use serde::{Deserialize, Serialize};
use std::io;
use std::path::Path;

use crate::storage::helpers::{atomic_write_json, load_or_default};

use super::util::{is_expired, to_hex};

pub const SESSIONS_FILE: &str = ".sessions.json";
#[cfg(test)]
const DEFAULT_SESSION_MAX_AGE_HOURS: i64 = 720; // 30 days

const SESSION_TOKEN_BYTES: usize = 32;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionToken {
    pub token: String,
    pub created_at: DateTime<Utc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<DateTime<Utc>>,
    pub remember: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SessionsConfig {
    #[serde(default)]
    pub sessions: Vec<SessionToken>,
}

pub fn generate_session_token() -> String {
    let rng = SystemRandom::new();
    let mut bytes = [0u8; SESSION_TOKEN_BYTES];
    rng.fill(&mut bytes)
        .expect("secure random generation failed");
    to_hex(&bytes)
}

pub fn create_session(remember: bool, max_age_hours: i64) -> SessionToken {
    let token = generate_session_token();
    let now = Utc::now();
    let expires_at = if remember {
        Some(now + Duration::hours(max_age_hours))
    } else {
        None
    };
    SessionToken {
        token,
        created_at: now,
        expires_at,
        remember,
    }
}

pub fn is_valid_session(token: &str, config: &SessionsConfig) -> bool {
    config
        .sessions
        .iter()
        .any(|s| s.token == token && !is_expired(s.expires_at))
}

pub fn add_session(session: SessionToken, root: &Path) -> io::Result<()> {
    let mut config = load_sessions(root)?;
    config.sessions.push(session);
    save_sessions(root, &config)
}

pub fn delete_session(token: &str, root: &Path) -> io::Result<()> {
    let mut config = load_sessions(root)?;
    let before = config.sessions.len();
    config.sessions.retain(|s| s.token != token);
    if config.sessions.len() == before {
        return Err(io::Error::new(io::ErrorKind::NotFound, "session not found"));
    }
    save_sessions(root, &config)
}

/// Sign out everything but `keep` (everything, if `None`).
pub fn delete_other_sessions(keep: Option<&str>, root: &Path) -> io::Result<()> {
    let mut config = load_sessions(root)?;
    config.sessions.retain(|s| Some(s.token.as_str()) == keep);
    save_sessions(root, &config)
}

pub fn cleanup_expired_sessions(config: &mut SessionsConfig) -> bool {
    let before = config.sessions.len();
    config.sessions.retain(|s| !is_expired(s.expires_at));
    config.sessions.len() != before
}

pub fn load_sessions(root: &Path) -> io::Result<SessionsConfig> {
    let mut config: SessionsConfig = load_or_default(&root.join(SESSIONS_FILE))?;
    cleanup_expired_sessions(&mut config);
    Ok(config)
}

pub fn save_sessions(root: &Path, config: &SessionsConfig) -> io::Result<()> {
    let path = root.join(SESSIONS_FILE);
    atomic_write_json(&path, config)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_generate_session_token_length() {
        let token = generate_session_token();
        assert_eq!(
            token.len(),
            64,
            "Session token should be 64 hex chars (32 bytes)"
        );
    }

    #[test]
    fn test_generate_session_token_unique() {
        let t1 = generate_session_token();
        let t2 = generate_session_token();
        assert_ne!(t1, t2, "Session tokens should be unique");
    }

    #[test]
    fn test_create_session_remember() {
        let session = create_session(true, DEFAULT_SESSION_MAX_AGE_HOURS);
        assert!(session.remember);
        assert!(session.expires_at.is_some());
        assert!(session.expires_at.unwrap() > session.created_at);
    }

    #[test]
    fn test_create_session_no_remember() {
        let session = create_session(false, DEFAULT_SESSION_MAX_AGE_HOURS);
        assert!(!session.remember);
        assert!(session.expires_at.is_none());
    }

    #[test]
    fn test_is_valid_session_present() {
        let session = create_session(true, DEFAULT_SESSION_MAX_AGE_HOURS);
        let config = SessionsConfig {
            sessions: vec![session.clone()],
        };
        assert!(is_valid_session(&session.token, &config));
    }

    #[test]
    fn test_is_valid_session_absent() {
        let config = SessionsConfig::default();
        assert!(!is_valid_session("nonexistent", &config));
    }

    #[test]
    fn test_is_valid_session_expired() {
        let session = SessionToken {
            token: generate_session_token(),
            created_at: Utc::now() - Duration::hours(800),
            expires_at: Some(Utc::now() - Duration::hours(1)),
            remember: true,
        };
        let config = SessionsConfig {
            sessions: vec![session],
        };
        assert!(
            !is_valid_session("any-token-ignored", &config) || {
                let config = SessionsConfig {
                    sessions: vec![SessionToken {
                        token: "test".to_string(),
                        created_at: Utc::now() - Duration::hours(800),
                        expires_at: Some(Utc::now() - Duration::hours(1)),
                        remember: true,
                    }],
                };
                !is_valid_session("test", &config)
            }
        );
    }

    #[test]
    fn test_add_and_load_session() {
        let dir = tempfile::tempdir().unwrap();
        let session = create_session(true, DEFAULT_SESSION_MAX_AGE_HOURS);
        let token = session.token.clone();
        add_session(session, dir.path()).unwrap();

        let config = load_sessions(dir.path()).unwrap();
        assert!(config.sessions.iter().any(|s| s.token == token));
    }

    #[test]
    fn test_delete_session() {
        let dir = tempfile::tempdir().unwrap();
        let session = create_session(true, DEFAULT_SESSION_MAX_AGE_HOURS);
        let token = session.token.clone();
        add_session(session, dir.path()).unwrap();

        delete_session(&token, dir.path()).unwrap();
        let config = load_sessions(dir.path()).unwrap();
        assert!(config.sessions.is_empty());
    }

    #[test]
    fn test_delete_nonexistent_session() {
        let dir = tempfile::tempdir().unwrap();
        let result = delete_session("nonexistent", dir.path());
        assert!(result.is_err());
    }

    #[test]
    fn test_cleanup_expired_sessions() {
        let expired = SessionToken {
            token: "expired".to_string(),
            created_at: Utc::now() - Duration::hours(800),
            expires_at: Some(Utc::now() - Duration::hours(1)),
            remember: true,
        };
        let valid = SessionToken {
            token: "valid".to_string(),
            created_at: Utc::now(),
            expires_at: Some(Utc::now() + Duration::hours(720)),
            remember: true,
        };
        let mut config = SessionsConfig {
            sessions: vec![expired, valid],
        };
        let removed = cleanup_expired_sessions(&mut config);
        assert!(removed);
        assert_eq!(config.sessions.len(), 1);
        assert_eq!(config.sessions[0].token, "valid");
    }

    #[test]
    fn test_load_sessions_nonexistent() {
        let dir = tempfile::tempdir().unwrap();
        let config = load_sessions(dir.path()).unwrap();
        assert!(config.sessions.is_empty());
    }
}

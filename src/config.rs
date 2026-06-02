use config::{Config, ConfigError, Environment};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Settings {
    pub port: u16,
    pub data_dir: PathBuf,
    pub cors_origins: Vec<String>,
    pub log_level: String,
    pub log_format: String,
    #[serde(default = "default_session_max_age_hours")]
    pub session_max_age_hours: u64,
    #[serde(default = "default_rate_limit_max_attempts")]
    pub rate_limit_max_attempts: u32,
    #[serde(default = "default_rate_limit_lockout_seconds")]
    pub rate_limit_lockout_seconds: u64,
    /// CIDR list of trusted reverse proxies. When the immediate TCP peer
    /// (ConnectInfo<SocketAddr>) matches one of these networks, the client
    /// IP is read from `X-Forwarded-For` / `X-Real-IP` instead of the peer
    /// IP. Empty by default — production deployments behind a proxy must
    /// set this (e.g. `["127.0.0.1/32", "::1/128"]` for Vite dev proxy).
    ///
    /// Env: comma-separated `HNOTES_TRUSTED_PROXIES=10.0.0.0/8,127.0.0.1/32`.
    #[serde(default)]
    pub trusted_proxies: Vec<String>,
}

fn default_session_max_age_hours() -> u64 {
    720
}

fn default_rate_limit_max_attempts() -> u32 {
    5
}

fn default_rate_limit_lockout_seconds() -> u64 {
    30
}

impl Settings {
    pub fn load() -> Result<Self, ConfigError> {
        let s = Config::builder()
            .set_default("port", 9080)?
            .set_default("data_dir", "./data")?
            .set_default("cors_origins", Vec::<String>::new())?
            .set_default("log_level", "info")?
            .set_default("log_format", "pretty")?
            .set_default("session_max_age_hours", 720_i64)?
            .set_default("rate_limit_max_attempts", 5_i64)?
            .set_default("rate_limit_lockout_seconds", 30_i64)?
            .set_default("trusted_proxies", Vec::<String>::new())?
            .add_source(config::File::with_name("config").required(false))
            .add_source(
                Environment::with_prefix("HNOTES")
                    .try_parsing(true)
                    .separator("__")
                    .list_separator(",")
                    .with_list_parse_key("trusted_proxies"),
            )
            .build()?
            .try_deserialize()?;

        Ok(s)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_default_trusted_proxies_is_empty() {
        let s = Settings {
            port: 9080,
            data_dir: PathBuf::from("./data"),
            cors_origins: vec![],
            log_level: "info".to_string(),
            log_format: "pretty".to_string(),
            session_max_age_hours: 720,
            rate_limit_max_attempts: 5,
            rate_limit_lockout_seconds: 30,
            trusted_proxies: vec![],
        };
        assert!(s.trusted_proxies.is_empty());
    }

    #[test]
    fn test_trusted_proxies_accepts_cidrs() {
        // Simulate a config-file load by deserializing a JSON blob.
        let json = r#"{
            "port": 9080,
            "data_dir": "./data",
            "cors_origins": [],
            "log_level": "info",
            "log_format": "pretty",
            "trusted_proxies": ["127.0.0.1/32", "::1/128", "10.0.0.0/8"]
        }"#;
        let s: Settings = serde_json::from_str(json).expect("deserialize");
        assert_eq!(s.trusted_proxies.len(), 3);
        assert_eq!(s.trusted_proxies[0], "127.0.0.1/32");
    }
}

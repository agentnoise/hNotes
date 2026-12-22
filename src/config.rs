use config::{Config, ConfigError, Environment};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

/// §70 — hnotes' own plugin store, published by the `agentnoise/hnotes-plugins`
/// repository.
pub const DEFAULT_REGISTRY_URL: &str = "https://agentnoise.github.io/hnotes-plugins/registry.json";

/// The public half of that store's signing key (`registry-public-key.txt`
/// there). Servers trust only this key, so changing it cuts off every hnotes
/// built with the old one.
pub const DEFAULT_REGISTRY_PUBLIC_KEY: &str = "CNeT/pVLTou/YzlqUMYyrcYdK22qtzdPDLIy8ufu8Vc=";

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

    /// Browser-extension IDs allowed to call the hnotes API via CORS. The
    /// backend auto-builds `chrome-extension://<id>` and `moz-extension://<id>`
    /// origins from every entry and appends them to the CORS allow list.
    /// Sideloaded Chrome extensions have random per-install IDs; copy yours
    /// from `chrome://extensions`. Firefox extensions have random per-install
    /// UUIDs. Empty by default.
    ///
    /// Env: comma-separated `HNOTES_CORS_EXTENSION_IDS=abc,def`.
    #[serde(default)]
    pub cors_extension_ids: Vec<String>,

    /// §70 — base URL of the plugin-store index (`registry.json`; the detached
    /// signature is fetched from `<url>.sig`). Defaults to hnotes' own store;
    /// set it to an empty string to turn the store off.
    /// Env: `HNOTES_REGISTRY_URL`.
    #[serde(default)]
    pub registry_url: String,

    /// §70 — trusted Ed25519 public key (base64) for the registry source. The
    /// backend verifies `registry.json` against it. Defaults to hnotes' own
    /// store's key; another `registry_url` needs its own key here.
    /// Env: `HNOTES_REGISTRY_PUBLIC_KEY`.
    #[serde(default)]
    pub registry_public_key: String,
}

/// The default data directory when neither `config.yaml` nor `HNOTES_DATA_DIR`
/// sets one. The standalone desktop build (§68, `embed-ui`) defaults to the
/// OS-standard per-user data location (`~/.local/share/hnotes`,
/// `%APPDATA%\hnotes`, `~/Library/Application Support/hnotes`) so a
/// double-clicked app stores notes somewhere sane. Every other build keeps
/// `./data` (relative to CWD) — the container sets `HNOTES_DATA_DIR` explicitly
/// anyway, so this default never applies there.
#[cfg(feature = "embed-ui")]
fn default_data_dir() -> String {
    dirs::data_dir()
        .map(|d| d.join("hnotes").to_string_lossy().into_owned())
        .unwrap_or_else(|| "./data".to_string())
}

#[cfg(not(feature = "embed-ui"))]
fn default_data_dir() -> String {
    "./data".to_string()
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
        Self::load_with(environment())
    }

    fn load_with(env: Environment) -> Result<Self, ConfigError> {
        let s = Config::builder()
            .set_default("port", 9080)?
            .set_default("data_dir", default_data_dir())?
            .set_default("cors_origins", Vec::<String>::new())?
            .set_default("log_level", "info")?
            .set_default("log_format", "pretty")?
            .set_default("session_max_age_hours", 720_i64)?
            .set_default("rate_limit_max_attempts", 5_i64)?
            .set_default("rate_limit_lockout_seconds", 30_i64)?
            .set_default("trusted_proxies", Vec::<String>::new())?
            .set_default("cors_extension_ids", Vec::<String>::new())?
            .set_default("registry_url", DEFAULT_REGISTRY_URL)?
            .set_default("registry_public_key", DEFAULT_REGISTRY_PUBLIC_KEY)?
            .add_source(config::File::with_name("config").required(false))
            .add_source(env)
            .build()?
            .try_deserialize()?;

        Ok(s)
    }

    /// Build the CORS origin allow list from explicit origins and
    /// browser-extension IDs. Combines:
    ///  - entries from `cors_origins` (verbatim, parsed as-is)
    ///  - one `chrome-extension://<id>` and one `moz-extension://<id>` per
    ///    entry in `cors_extension_ids` (one config entry covers both
    ///    browsers).
    ///
    /// Returns parsed `HeaderValue`s ready for the CORS layer. Failed
    /// parses (from malformed explicit origins) are silently dropped.
    pub fn build_cors_origins(
        cors_origins: &[String],
        cors_extension_ids: &[String],
    ) -> Vec<axum::http::HeaderValue> {
        let mut out: Vec<axum::http::HeaderValue> = cors_origins
            .iter()
            .filter_map(|o| o.parse::<axum::http::HeaderValue>().ok())
            .collect();
        for id in cors_extension_ids {
            for scheme in &["chrome-extension", "moz-extension"] {
                if let Ok(v) = format!("{}://{}", scheme, id).parse::<axum::http::HeaderValue>() {
                    out.push(v);
                }
            }
        }
        out
    }
}

/// `HNOTES_<KEY>` environment variables (`HNOTES_DATA_DIR`, `HNOTES_PORT`,
/// …). The prefix separator must be set: with only `separator("__")`, the
/// config crate expects `HNOTES__DATA_DIR` and ignored every documented
/// variable.
fn environment() -> Environment {
    Environment::with_prefix("HNOTES")
        .prefix_separator("_")
        .try_parsing(true)
        .separator("__")
        .list_separator(",")
        .with_list_parse_key("cors_origins")
        .with_list_parse_key("trusted_proxies")
        .with_list_parse_key("cors_extension_ids")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn environment_variables_apply() {
        let vars: std::collections::HashMap<String, String> = [
            ("HNOTES_DATA_DIR", "/srv/notes"),
            ("HNOTES_PORT", "9123"),
            ("HNOTES_LOG_FORMAT", "json"),
            ("HNOTES_CORS_EXTENSION_IDS", "abc,def"),
            ("HNOTES_CORS_ORIGINS", "*"),
            ("HNOTES_TRUSTED_PROXIES", "10.0.0.0/8,127.0.0.1/32"),
            ("HNOTES_LISTENING_ON", "x"),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();
        let s = Settings::load_with(environment().source(Some(vars))).unwrap();
        assert_eq!(s.data_dir, PathBuf::from("/srv/notes"));
        assert_eq!(s.port, 9123);
        assert_eq!(s.log_format, "json");
        assert_eq!(s.cors_extension_ids, vec!["abc", "def"]);
        assert_eq!(s.cors_origins, vec!["*"]);
        assert_eq!(s.trusted_proxies, vec!["10.0.0.0/8", "127.0.0.1/32"]);
    }

    fn load_from(vars: &[(&str, &str)]) -> Settings {
        let vars: std::collections::HashMap<String, String> =
            vars.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
        Settings::load_with(environment().source(Some(vars))).unwrap()
    }

    #[test]
    fn plugin_store_defaults_to_hnotes_own() {
        use base64::Engine;
        let s = load_from(&[]);
        assert_eq!(s.registry_url, DEFAULT_REGISTRY_URL);
        assert_eq!(s.registry_public_key, DEFAULT_REGISTRY_PUBLIC_KEY);
        let key = base64::engine::general_purpose::STANDARD
            .decode(DEFAULT_REGISTRY_PUBLIC_KEY)
            .unwrap();
        assert_eq!(key.len(), 32, "an Ed25519 public key is 32 bytes");
    }

    #[test]
    fn plugin_store_can_be_replaced_or_turned_off() {
        let s = load_from(&[
            ("HNOTES_REGISTRY_URL", "https://example.com/registry.json"),
            ("HNOTES_REGISTRY_PUBLIC_KEY", "b3RoZXI="),
        ]);
        assert_eq!(s.registry_url, "https://example.com/registry.json");
        assert_eq!(s.registry_public_key, "b3RoZXI=");

        assert_eq!(load_from(&[("HNOTES_REGISTRY_URL", "")]).registry_url, "");
    }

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
            cors_extension_ids: vec![],
            registry_url: String::new(),
            registry_public_key: String::new(),
        };
        assert!(s.trusted_proxies.is_empty());
        assert!(s.cors_extension_ids.is_empty());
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

    #[test]
    fn test_cors_extension_ids_default_is_empty() {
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
            cors_extension_ids: vec![],
            registry_url: String::new(),
            registry_public_key: String::new(),
        };
        assert!(s.cors_extension_ids.is_empty());
    }

    #[test]
    fn test_cors_extension_ids_accepts_list() {
        let json = r#"{
            "port": 9080,
            "data_dir": "./data",
            "cors_origins": [],
            "log_level": "info",
            "log_format": "pretty",
            "cors_extension_ids": ["abcdefghijklmnop", "uuid-firefox-1234"]
        }"#;
        let s: Settings = serde_json::from_str(json).expect("deserialize");
        assert_eq!(s.cors_extension_ids.len(), 2);
        assert_eq!(s.cors_extension_ids[0], "abcdefghijklmnop");
        assert_eq!(s.cors_extension_ids[1], "uuid-firefox-1234");
    }

    #[test]
    fn test_build_cors_origins_empty() {
        let origins = Settings::build_cors_origins(&[], &[]);
        assert!(origins.is_empty());
    }

    #[test]
    fn test_build_cors_origins_preserves_explicit_origins() {
        let origins = Settings::build_cors_origins(&["https://app.example.com".to_string()], &[]);
        let as_strs: Vec<String> = origins
            .iter()
            .map(|o| o.to_str().unwrap().to_string())
            .collect();
        assert_eq!(as_strs, vec!["https://app.example.com".to_string()]);
    }

    #[test]
    fn test_build_cors_origins_synthesizes_both_browser_schemes() {
        let origins = Settings::build_cors_origins(&[], &["abcdefghijklmnop".to_string()]);
        let as_strs: Vec<String> = origins
            .iter()
            .map(|o| o.to_str().unwrap().to_string())
            .collect();
        assert_eq!(
            as_strs,
            vec![
                "chrome-extension://abcdefghijklmnop".to_string(),
                "moz-extension://abcdefghijklmnop".to_string(),
            ]
        );
    }

    #[test]
    fn test_build_cors_origins_combines_explicit_and_extension() {
        let origins = Settings::build_cors_origins(
            &["https://app.example.com".to_string()],
            &["ext-1".to_string(), "ext-2".to_string()],
        );
        let as_strs: Vec<String> = origins
            .iter()
            .map(|o| o.to_str().unwrap().to_string())
            .collect();
        assert_eq!(
            as_strs,
            vec![
                "https://app.example.com".to_string(),
                "chrome-extension://ext-1".to_string(),
                "moz-extension://ext-1".to_string(),
                "chrome-extension://ext-2".to_string(),
                "moz-extension://ext-2".to_string(),
            ]
        );
    }

    #[test]
    fn test_build_cors_origins_drops_unparseable_explicit_origins() {
        // The CORS layer rejects (drops) entries that won't parse as a
        // HeaderValue. HeaderValue rejects bytes outside the visible-ASCII
        // range, including embedded NULs. Extension IDs are always wrapped
        // in a known scheme so they always parse.
        let origins = Settings::build_cors_origins(
            &[
                "https://app.example.com".to_string(),
                "bad\0origin".to_string(),
            ],
            &["ext-1".to_string()],
        );
        let as_strs: Vec<String> = origins
            .iter()
            .map(|o| o.to_str().unwrap().to_string())
            .collect();
        assert_eq!(
            as_strs,
            vec![
                "https://app.example.com".to_string(),
                "chrome-extension://ext-1".to_string(),
                "moz-extension://ext-1".to_string(),
            ]
        );
    }
}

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
            .add_source(config::File::with_name("config").required(false))
            .add_source(Environment::with_prefix("HNOTES"))
            .build()?
            .try_deserialize()?;

        Ok(s)
    }
}

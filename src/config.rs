use config::{Config, ConfigError, Environment};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Settings {
    pub port: u16,
    pub data_dir: PathBuf,
    pub security_level: String,
    pub cors_origins: Vec<String>,
    pub log_level: String,
    pub log_format: String,
    #[serde(default = "default_true")]
    pub api_keys_enabled: bool,
}

fn default_true() -> bool {
    true
}

impl Settings {
    pub fn load() -> Result<Self, ConfigError> {
        let s = Config::builder()
            .set_default("port", 9080)?
            .set_default("data_dir", "./data")?
            .set_default("security_level", "standard")?
            .set_default("cors_origins", Vec::<String>::new())?
            .set_default("log_level", "info")?
            .set_default("log_format", "pretty")?
            .set_default("api_keys_enabled", true)?
            .add_source(config::File::with_name("config").required(false))
            .add_source(Environment::with_prefix("HNOTES"))
            .build()?
            .try_deserialize()?;

        Ok(s)
    }
}

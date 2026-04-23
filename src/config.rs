use serde::{Deserialize, Serialize};
use config::{Config, ConfigError, Environment};
use std::path::PathBuf;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Settings {
    pub port: u16,
    pub data_dir: PathBuf,
    pub security_level: String,
    pub log_level: String,
    pub log_format: String,
}

impl Settings {
    pub fn load() -> Result<Self, ConfigError> {
        let s = Config::builder()
            // Start with default values
            .set_default("port", 9080)?
            .set_default("data_dir", "./data")?
            .set_default("security_level", "standard")?
            .set_default("log_level", "info")?
            .set_default("log_format", "pretty")?
            // Load from config.yaml
            .add_source(config::File::with_name("config").required(false))
            // Load from environment variables (HNOTES_PORT, HNOTES_DATA_DIR, etc.)
            .add_source(Environment::with_prefix("HNOTES"))
            .build()
            ?
            .try_deserialize()?;

        Ok(s)
    }
}
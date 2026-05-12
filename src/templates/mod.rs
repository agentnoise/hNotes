pub mod storage;

use serde::{Deserialize, Serialize};

pub const TEMPLATES_DIR: &str = ".assets/templates";
pub const NOTE_TEMPLATES_SUBDIR: &str = "notes";
pub const DATABASE_TEMPLATES_SUBDIR: &str = "databases";
pub const FOLDER_TEMPLATES_SUBDIR: &str = "folders";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TemplateEntry {
    pub name: String,
    pub path: String,
    #[serde(rename = "type")]
    pub template_type: TemplateType,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum TemplateType {
    Note,
    Database,
    Folder,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ListTemplatesResponse {
    pub notes: Vec<TemplateEntry>,
    pub databases: Vec<TemplateEntry>,
    pub folders: Vec<TemplateEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateTemplateRequest {
    pub source_path: String,
    pub source_type: TemplateType,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateTemplateResponse {
    pub template: TemplateEntry,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstantiateTemplateRequest {
    pub template_path: String,
    pub name: String,
    #[serde(default)]
    pub parent_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstantiateTemplateResponse {
    pub path: String,
}

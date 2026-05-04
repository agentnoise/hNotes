use super::blocking;
use super::error::AppError;
use axum::Json;
use serde::{Deserialize, Serialize};

/// Response for the directory picker endpoint.
#[derive(Debug, Serialize, Deserialize)]
pub struct PickDirectoryResponse {
    /// The selected directory path, or null if the user cancelled.
    pub path: Option<String>,
}

/// Default title for the native folder selection dialog.
/// Can be parameterized in the future if reused for non-workspace purposes.
const DEFAULT_DIALOG_TITLE: &str = "Select Workspace Folder";

/// POST /api/v1/system/pick-directory
///
/// Opens the OS native folder selection dialog. Runs on a blocking thread
/// since the dialog is a synchronous OS-level call. Returns the selected
/// directory path as an absolute string, or `path: null` if the user
/// cancelled the dialog.
pub async fn pick_directory() -> Result<Json<PickDirectoryResponse>, AppError> {
    let selected = blocking(move || {
        rfd::FileDialog::new()
            .set_title(DEFAULT_DIALOG_TITLE)
            .pick_folder()
            .map(|path| path.to_string_lossy().into_owned())
    })
    .await?;

    Ok(Json(PickDirectoryResponse { path: selected }))
}

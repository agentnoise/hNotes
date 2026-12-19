//! Your plugin's own files: state, caches, cursors. Kept per workspace in
//! `.hnotes/plugins/<your id>/` (not in git, not shown to the person).
//! Needs the `plugin_storage` permission. Paths are relative to that folder.

use crate::{abi, Result};

/// The file's bytes.
pub fn read(path: &str) -> Result<Vec<u8>> {
    // SAFETY: pointers to live, correctly sized buffers.
    abi::call(|| unsafe { abi::file_read(abi::SPACE_DATA, path.as_ptr(), path.len() as i32) })
}

/// The file as text (invalid UTF-8 replaced).
pub fn read_string(path: &str) -> Result<String> {
    Ok(String::from_utf8_lossy(&read(path)?).into_owned())
}

/// The file parsed as JSON, or `None` when it doesn't exist yet.
pub fn read_json<T: serde::de::DeserializeOwned>(path: &str) -> Result<Option<T>> {
    match read(path) {
        Ok(bytes) => Ok(Some(serde_json::from_slice(&bytes)?)),
        Err(e) if e.is_not_found() => Ok(None),
        Err(e) => Err(e),
    }
}

/// Create or replace a file (folders are created).
pub fn write(path: &str, content: impl AsRef<[u8]>) -> Result<()> {
    let c = content.as_ref();
    // SAFETY: pointers to live, correctly sized buffers.
    abi::call(|| unsafe {
        abi::file_write(abi::SPACE_DATA, path.as_ptr(), path.len() as i32, c.as_ptr(), c.len() as i32)
    })
    .map(drop)
}

/// Write `value` as JSON.
pub fn write_json(path: &str, value: &impl serde::Serialize) -> Result<()> {
    write(path, serde_json::to_vec(value)?)
}

/// Files under `folder` (`""` = all), relative to your data folder.
pub fn list(folder: &str) -> Result<Vec<String>> {
    // SAFETY: pointers to live, correctly sized buffers.
    let out = abi::call(|| unsafe { abi::file_list(abi::SPACE_DATA, folder.as_ptr(), folder.len() as i32) })?;
    Ok(serde_json::from_slice(&out)?)
}

/// Delete a file (no error if it's already gone).
pub fn delete(path: &str) -> Result<()> {
    // SAFETY: pointers to live, correctly sized buffers.
    abi::call(|| unsafe { abi::file_delete(abi::SPACE_DATA, path.as_ptr(), path.len() as i32) }).map(drop)
}

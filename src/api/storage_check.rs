//! Whether notes in a folder outlast the container the server runs in.
//!
//! An update replaces the container, and with it every file that isn't on a
//! mapped volume or folder. Outside a container everything is kept.

use super::blocking;
use super::error::AppError;
use super::state::AppState;
use axum::extract::{Query, State};
use axum::Json;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Deserialize)]
pub struct StorageCheckQuery {
    /// Absolute path of a folder. It may not exist yet.
    pub path: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct StorageCheckResponse {
    /// False when files in the folder are lost with the container.
    pub kept: bool,
    /// The server's data folder, where a volume belongs.
    pub data_dir: String,
    /// Whether the data folder itself is kept.
    pub data_dir_kept: bool,
}

/// GET /api/v1/system/storage-check?path=/some/dir
pub async fn storage_check(
    State(state): State<AppState>,
    Query(q): Query<StorageCheckQuery>,
) -> Result<Json<StorageCheckResponse>, AppError> {
    let data_dir = state.storage.root_dir().to_path_buf();
    let resp = blocking(move || {
        // When it can't be told, don't alarm anyone.
        let mounts = if in_container() {
            std::fs::read_to_string("/proc/self/mountinfo").ok()
        } else {
            None
        };
        let kept = |p: &Path| mounts.as_deref().is_none_or(|m| is_kept(m, &real_path(p)));
        StorageCheckResponse {
            kept: kept(Path::new(q.path.trim())),
            data_dir_kept: kept(&data_dir),
            data_dir: data_dir.to_string_lossy().into_owned(),
        }
    })
    .await?;
    Ok(Json(resp))
}

/// Whether the server runs in a container and its data folder is on a mapped
/// volume, so new workspaces belong in there.
pub(super) fn is_only_kept_place(data_dir: &Path) -> bool {
    in_container()
        && std::fs::read_to_string("/proc/self/mountinfo")
            .is_ok_and(|m| is_kept(&m, &real_path(data_dir)))
}

/// Podman, Docker and Kubernetes. Not LXC: those containers are updated in
/// place, like a computer.
fn in_container() -> bool {
    cfg!(target_os = "linux")
        && (Path::new("/run/.containerenv").exists()
            || Path::new("/.dockerenv").exists()
            || std::env::var_os("KUBERNETES_SERVICE_HOST").is_some())
}

/// The path without symlinks, as far as it exists.
fn real_path(path: &Path) -> PathBuf {
    for part in path.ancestors() {
        if let Ok(real) = crate::storage::path_util::canonicalize(part) {
            return match path.strip_prefix(part) {
                Ok(rest) if !rest.as_os_str().is_empty() => real.join(rest),
                _ => real,
            };
        }
    }
    path.to_path_buf()
}

/// Whether `path` is on a mount that outlasts the container, given the text
/// of `/proc/self/mountinfo`.
fn is_kept(mountinfo: &str, path: &Path) -> bool {
    let mut best: Option<(usize, bool)> = None;
    for line in mountinfo.lines() {
        // id parent dev root mount-point options [fields…] - type source …
        let Some((left, right)) = line.split_once(" - ") else { continue };
        let mut fields = left.split(' ').skip(3);
        let (Some(root), Some(point)) = (fields.next(), fields.next()) else { continue };
        let point = PathBuf::from(unescape(point));
        if !path.starts_with(&point) {
            continue;
        }
        let depth = point.components().count();
        // Of two mounts on the same folder, the later one is on top.
        if best.is_none_or(|(d, _)| depth >= d) {
            let kind = right.split(' ').next().unwrap_or_default();
            let kept = depth > 1
                && !matches!(kind, "overlay" | "tmpfs" | "ramfs")
                && !is_nameless_volume(root);
            best = Some((depth, kept));
        }
    }
    best.is_none_or(|(_, kept)| kept)
}

/// Podman and Docker make a volume with a random name when none is given for
/// a `VOLUME` of the image. The next container gets another, empty one.
fn is_nameless_volume(root: &str) -> bool {
    let parts: Vec<&str> = root.split('/').collect();
    parts.windows(3).any(|w| {
        w[0] == "volumes"
            && w[1].len() == 64
            && w[1].bytes().all(|b| b.is_ascii_hexdigit())
            && w[2] == "_data"
    })
}

/// mountinfo writes a space, tab, newline and backslash as octal.
fn unescape(field: &str) -> String {
    field
        .replace("\\040", " ")
        .replace("\\011", "\t")
        .replace("\\012", "\n")
        .replace("\\134", "\\")
}

#[cfg(test)]
mod tests {
    use super::*;

    const ROOT: &str = "1751 1663 0:196 / / rw,nodev,relatime - overlay overlay rw,lowerdir=/x\n";

    fn kept(mounts: &str, path: &str) -> bool {
        is_kept(&format!("{ROOT}{mounts}"), Path::new(path))
    }

    #[test]
    fn only_folders_on_a_mapped_volume_or_folder_are_kept() {
        let volume = "1624 1751 0:37 /@home/me/volumes/hnotes_data/_data /home/hnotes/data rw,noatime shared:1 - btrfs /dev/nvme1n1p2 rw\n";
        assert!(kept(volume, "/home/hnotes/data"));
        assert!(kept(volume, "/home/hnotes/data/Notes/Deep"));
        assert!(!kept(volume, "/home/hnotes/Notes"));
        assert!(!kept(volume, "/home/hnotes/data2"));
        assert!(!kept("", "/home/hnotes/data"));
        let folder = "9 1 0:37 /home/me/My\\040notes /srv/My\\040notes rw - ext4 /dev/sda1 rw\n";
        assert!(kept(folder, "/srv/My notes/Work"));
        assert!(!kept(folder, "/srv/My"));
    }

    #[test]
    fn a_nameless_volume_and_memory_are_not_kept() {
        let nameless = format!(
            "9 1 0:37 /var/lib/docker/volumes/{}/_data /home/hnotes/data rw - ext4 /dev/sda1 rw\n",
            "28fef3555dcaa9a9".repeat(4)
        );
        assert!(!kept(&nameless, "/home/hnotes/data/Notes"));
        assert!(!kept("9 1 0:9 / /home/hnotes/data rw - tmpfs tmpfs rw\n", "/home/hnotes/data"));
        // A folder mapped inside it is.
        let inside = format!("{nameless}10 9 0:37 /srv/n /home/hnotes/data/Notes rw - ext4 /dev/sda1 rw\n");
        assert!(kept(&inside, "/home/hnotes/data/Notes/a"));
        assert!(!kept(&inside, "/home/hnotes/data/Other"));
    }

    #[test]
    fn a_folder_that_does_not_exist_yet_is_placed_by_its_parent() {
        let dir = tempfile::tempdir().unwrap();
        let real = std::fs::canonicalize(dir.path()).unwrap();
        assert_eq!(real_path(&dir.path().join("new/one")), real.join("new/one"));
        assert_eq!(real_path(dir.path()), real);
    }
}

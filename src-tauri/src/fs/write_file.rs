// Receives only an already-contained, realpath'd path; the caller owns containment checks (as `read_preview`).

use std::future::Future;
use std::path::{Path, PathBuf};

use super::read_preview::{content_hash, MAX_PREVIEW_BYTES};

#[derive(Debug, PartialEq, Eq)]
pub enum WriteOutcome {
    Written {
        hash: String,
        size: u64,
    },
    /// The bytes on disk no longer match what the editor loaded; nothing was written.
    /// `disk_hash` is `None` when the file is gone.
    Conflict {
        disk_hash: Option<String>,
    },
}

#[derive(Debug, PartialEq, Eq)]
pub enum WriteError {
    NotMarkdown,
    TooLarge,
    Io(String),
}

/// Only Markdown is writable until #470, the same gate as the editor.
pub fn is_markdown_path(path: &str) -> bool {
    Path::new(path)
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .is_some_and(|ext| ext == "md" || ext == "markdown")
}

fn io_error(err: std::io::Error) -> WriteError {
    WriteError::Io(err.to_string())
}

/// Hash of the file as it is now, or `None` if it does not exist.
async fn disk_hash(path: &Path) -> Result<Option<String>, WriteError> {
    match tokio::fs::metadata(path).await {
        Ok(meta) if meta.len() > MAX_PREVIEW_BYTES => Err(WriteError::TooLarge),
        Ok(_) => match tokio::fs::read(path).await {
            Ok(bytes) => Ok(Some(content_hash(&bytes))),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(err) => Err(io_error(err)),
        },
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(io_error(err)),
    }
}

/// Writes `content` verbatim (no newline conversion) via a temp file in the same folder, then renames it over the target.
/// `expected_hash` is the hash the editor loaded (`None` means the file was absent when it loaded).
pub async fn write_file(
    real_path: &Path,
    content: &str,
    expected_hash: Option<&str>,
) -> Result<WriteOutcome, WriteError> {
    if !is_markdown_path(&real_path.to_string_lossy()) {
        return Err(WriteError::NotMarkdown);
    }
    if content.len() as u64 > MAX_PREVIEW_BYTES {
        return Err(WriteError::TooLarge);
    }
    let current = disk_hash(real_path).await?;
    if current.as_deref() != expected_hash {
        return Ok(WriteOutcome::Conflict { disk_hash: current });
    }

    let dir = real_path
        .parent()
        .ok_or_else(|| WriteError::Io("the file has no parent folder".to_string()))?;
    let name = real_path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let temp = dir.join(format!(".{name}.refract-{}.tmp", uuid::Uuid::new_v4()));

    match replace_via_temp(real_path, &temp, content, expected_hash, |from, to| {
        tokio::fs::rename(from, to)
    })
    .await?
    {
        Some(conflict) => Ok(conflict),
        None => Ok(WriteOutcome::Written {
            hash: content_hash(content.as_bytes()),
            size: content.len() as u64,
        }),
    }
}

/// Writes `temp`, re-checks the disk hash, then renames it over `real_path`. Returns the conflict when the file
/// changed since the first check (that window is a few ms wide, not the whole write); `None` means renamed.
/// `temp` is removed on every path except a successful rename.
async fn replace_via_temp<R, Fut>(
    real_path: &Path,
    temp: &Path,
    content: &str,
    expected_hash: Option<&str>,
    rename: R,
) -> Result<Option<WriteOutcome>, WriteError>
where
    R: FnOnce(PathBuf, PathBuf) -> Fut,
    Fut: Future<Output = std::io::Result<()>>,
{
    let result = async {
        tokio::fs::write(temp, content.as_bytes())
            .await
            .map_err(io_error)?;
        // A fresh temp file gets default permissions; copy the original's so a save never changes them.
        if let Ok(meta) = tokio::fs::metadata(real_path).await {
            tokio::fs::set_permissions(temp, meta.permissions())
                .await
                .map_err(io_error)?;
        }
        let current = disk_hash(real_path).await?;
        if current.as_deref() != expected_hash {
            return Ok(Some(WriteOutcome::Conflict { disk_hash: current }));
        }
        rename(temp.to_path_buf(), real_path.to_path_buf())
            .await
            .map_err(io_error)?;
        Ok(None)
    }
    .await;
    if !matches!(result, Ok(None)) {
        let _ = tokio::fs::remove_file(temp).await;
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn scratch_dir() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("refract-write-test-{}", uuid::Uuid::new_v4()));
        tokio::fs::create_dir_all(&dir).await.unwrap();
        dir
    }

    #[tokio::test]
    async fn write_keeps_crlf_bytes_exactly() {
        let dir = scratch_dir().await;
        let path = dir.join("a.md");
        tokio::fs::write(&path, b"a\r\nb\r\n").await.unwrap();
        let hash = content_hash(b"a\r\nb\r\n");
        let out = write_file(&path, "a\r\nB\r\n", Some(&hash)).await.unwrap();
        assert_eq!(
            out,
            WriteOutcome::Written {
                hash: content_hash(b"a\r\nB\r\n"),
                size: 6
            }
        );
        assert_eq!(tokio::fs::read(&path).await.unwrap(), b"a\r\nB\r\n");
    }

    #[tokio::test]
    async fn stale_hash_is_a_conflict_and_writes_nothing() {
        let dir = scratch_dir().await;
        let path = dir.join("a.md");
        tokio::fs::write(&path, b"disk").await.unwrap();
        let out = write_file(&path, "mine", Some("stale")).await.unwrap();
        assert_eq!(
            out,
            WriteOutcome::Conflict {
                disk_hash: Some(content_hash(b"disk"))
            }
        );
        assert_eq!(tokio::fs::read(&path).await.unwrap(), b"disk");
    }

    #[tokio::test]
    async fn missing_file_with_a_hash_is_a_conflict_without_a_disk_hash() {
        let dir = scratch_dir().await;
        let path = dir.join("gone.md");
        let out = write_file(&path, "mine", Some("old")).await.unwrap();
        assert_eq!(out, WriteOutcome::Conflict { disk_hash: None });
        assert!(!path.exists());
    }

    #[tokio::test]
    async fn missing_file_without_a_hash_is_recreated() {
        let dir = scratch_dir().await;
        let path = dir.join("new.md");
        let out = write_file(&path, "fresh", None).await.unwrap();
        assert!(matches!(out, WriteOutcome::Written { .. }));
        assert_eq!(tokio::fs::read(&path).await.unwrap(), b"fresh");
    }

    #[tokio::test]
    async fn existing_file_without_a_hash_is_a_conflict() {
        let dir = scratch_dir().await;
        let path = dir.join("a.md");
        tokio::fs::write(&path, b"disk").await.unwrap();
        let out = write_file(&path, "mine", None).await.unwrap();
        assert!(matches!(out, WriteOutcome::Conflict { .. }));
    }

    #[tokio::test]
    async fn non_markdown_target_is_refused() {
        let dir = scratch_dir().await;
        let path = dir.join("a.txt");
        tokio::fs::write(&path, b"x").await.unwrap();
        let hash = content_hash(b"x");
        let out = write_file(&path, "y", Some(&hash)).await;
        assert_eq!(out, Err(WriteError::NotMarkdown));
        assert_eq!(tokio::fs::read(&path).await.unwrap(), b"x");
    }

    #[tokio::test]
    async fn over_cap_content_is_refused() {
        let dir = scratch_dir().await;
        let path = dir.join("a.md");
        tokio::fs::write(&path, b"x").await.unwrap();
        let big = "a".repeat(MAX_PREVIEW_BYTES as usize + 1);
        let out = write_file(&path, &big, Some(&content_hash(b"x"))).await;
        assert_eq!(out, Err(WriteError::TooLarge));
    }

    #[tokio::test]
    async fn no_temp_file_is_left_behind() {
        let dir = scratch_dir().await;
        let path = dir.join("a.md");
        tokio::fs::write(&path, b"x").await.unwrap();
        write_file(&path, "y", Some(&content_hash(b"x")))
            .await
            .unwrap();
        let mut names = Vec::new();
        let mut rd = tokio::fs::read_dir(&dir).await.unwrap();
        while let Some(entry) = rd.next_entry().await.unwrap() {
            names.push(entry.file_name().to_string_lossy().into_owned());
        }
        assert_eq!(names, vec!["a.md".to_string()]);
    }

    async fn dir_names(dir: &Path) -> Vec<String> {
        let mut names = Vec::new();
        let mut rd = tokio::fs::read_dir(dir).await.unwrap();
        while let Some(entry) = rd.next_entry().await.unwrap() {
            names.push(entry.file_name().to_string_lossy().into_owned());
        }
        names
    }

    #[tokio::test]
    async fn a_failed_rename_leaves_no_temp_file_and_the_target_untouched() {
        let dir = scratch_dir().await;
        let path = dir.join("a.md");
        let temp = dir.join(".a.md.refract-test.tmp");
        tokio::fs::write(&path, b"x").await.unwrap();
        let out = replace_via_temp(&path, &temp, "y", Some(&content_hash(b"x")), |_, _| async {
            Err(std::io::Error::other("rename refused"))
        })
        .await;
        assert_eq!(out, Err(WriteError::Io("rename refused".to_string())));
        assert_eq!(dir_names(&dir).await, vec!["a.md".to_string()]);
        assert_eq!(tokio::fs::read(&path).await.unwrap(), b"x");
    }

    #[tokio::test]
    async fn a_change_between_the_check_and_the_rename_is_a_conflict_not_a_write() {
        let dir = scratch_dir().await;
        let path = dir.join("a.md");
        let temp = dir.join(".a.md.refract-test.tmp");
        tokio::fs::write(&path, b"changed on disk").await.unwrap();
        let out = replace_via_temp(&path, &temp, "y", Some(&content_hash(b"x")), |_, _| async {
            panic!("the rename must not run after a mismatch")
        })
        .await;
        assert_eq!(
            out,
            Ok(Some(WriteOutcome::Conflict {
                disk_hash: Some(content_hash(b"changed on disk"))
            }))
        );
        assert_eq!(dir_names(&dir).await, vec!["a.md".to_string()]);
        assert_eq!(tokio::fs::read(&path).await.unwrap(), b"changed on disk");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn permissions_are_kept() {
        use std::os::unix::fs::PermissionsExt;
        let dir = scratch_dir().await;
        let path = dir.join("a.md");
        tokio::fs::write(&path, b"x").await.unwrap();
        tokio::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o640))
            .await
            .unwrap();
        write_file(&path, "y", Some(&content_hash(b"x")))
            .await
            .unwrap();
        let mode = tokio::fs::metadata(&path)
            .await
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o640);
    }
}

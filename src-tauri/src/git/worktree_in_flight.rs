// Names a Session create or delete is working on right now. The leftover scan reads them as
// owned: between a branch reservation and its Session row, or during a delete's last steps, a
// half-made or half-removed worktree looks abandoned.

use std::path::Path;
use std::sync::{LazyLock, Mutex, MutexGuard};

use super::worktree_validity::comparable_path;
use super::worktrees::worktrees_root;

/// `(comparable worktrees root, name)` per operation still running.
static HELD: LazyLock<Mutex<Vec<(String, String)>>> = LazyLock::new(|| Mutex::new(Vec::new()));

/// A poisoned lock only means another thread panicked mid-push; the list itself is still valid.
fn held() -> MutexGuard<'static, Vec<(String, String)>> {
    HELD.lock().unwrap_or_else(|err| err.into_inner())
}

fn root_key(repo: &Path) -> String {
    comparable_path(&worktrees_root(repo).to_string_lossy())
}

/// Holds a name as in-flight until dropped, so every early return of the operation releases it.
pub struct InFlightGuard {
    root: String,
    name: String,
}

impl Drop for InFlightGuard {
    fn drop(&mut self) {
        let mut names = held();
        if let Some(at) = names
            .iter()
            .position(|(root, name)| *root == self.root && *name == self.name)
        {
            names.remove(at);
        }
    }
}

/// Marks `name` (a folder name or a branch name) as being created or deleted under `repo`.
pub fn begin(repo: &Path, name: &str) -> InFlightGuard {
    let root = root_key(repo);
    held().push((root.clone(), name.to_string()));
    InFlightGuard {
        root,
        name: name.to_string(),
    }
}

/// Names being created or deleted under `repo` right now.
pub fn names_in(repo: &Path) -> Vec<String> {
    let root = root_key(repo);
    held()
        .iter()
        .filter(|(under, _)| *under == root)
        .map(|(_, name)| name.clone())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_is_listed_only_for_its_own_project_and_only_until_the_guard_drops() {
        let repo = Path::new("C:/work/in-flight-test/app-a");
        let other = Path::new("C:/work/in-flight-test/app-b");

        let guard = begin(repo, "amber-otter");

        assert_eq!(names_in(repo), vec!["amber-otter".to_string()]);
        assert!(names_in(other).is_empty());
        drop(guard);
        assert!(names_in(repo).is_empty());
    }

    #[test]
    fn dropping_one_guard_keeps_a_second_operation_of_the_same_project_listed() {
        let repo = Path::new("C:/work/in-flight-test/app-c");
        let first = begin(repo, "calm-lynx");
        let _second = begin(repo, "swift-heron");

        drop(first);

        assert_eq!(names_in(repo), vec!["swift-heron".to_string()]);
    }
}

// `worktrees.leftoverList` and `worktrees.leftoverRemove` (#657, FR-566): what Refract left behind
// under each Project (worktree folders and generated-name branches no Session owns), and removing
// one on request. Nothing here is a new delete primitive: a folder goes through the Session
// delete's remover and a branch through its branch delete, behind the same holder and containment
// refusals, and nothing with work to lose goes without a confirm.

use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use serde::Serialize;
use serde_json::Value;
use tokio::sync::Mutex;

use crate::git::worktree_delete::{delete_branch_if_requested, remove_session_worktree};
use crate::git::worktree_holders::check_named_holders;
use crate::git::worktrees::worktrees_root;
use crate::git::worktrees_leftover::{scan_project, LeftoverScan};
use crate::git::worktrees_leftover_check::{check_branch, check_folder, LeftoverCheck};
use crate::git::worktrees_root_cleanup::remove_root_if_empty;
use crate::ipc::sessions_lifecycle::delete_pending::CONFIRM_REQUIRED;
use crate::store::registry::{Registry, Repository};

use super::{
    find_repository, invalid_argument, map_git_error, AppState, Dispatcher, HandlerFuture, IpcError,
};

pub fn register(d: &mut Dispatcher) {
    d.register("worktrees.leftoverList", worktrees_leftover_list);
    d.register("worktrees.leftoverRemove", worktrees_leftover_remove);
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum LeftoverKind {
    Folder,
    Branch,
}

impl LeftoverKind {
    fn parse(raw: &str) -> Option<Self> {
        match raw {
            "folder" => Some(Self::Folder),
            "branch" => Some(Self::Branch),
            _ => None,
        }
    }
}

/// One row of the Leftover worktrees list. A folder carries its `path` and size; a branch has
/// neither.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LeftoverWorktree {
    pub project_id: String,
    pub project_name: String,
    pub kind: LeftoverKind,
    pub name: String,
    pub path: Option<String>,
    pub size_bytes: Option<u64>,
    pub has_uncommitted_work: bool,
    pub has_unpushed_work: bool,
}

/// `None` until the first scan. Held across a scan, so a list asked for during the startup scan
/// waits for it rather than starting a second one.
static CACHE: LazyLock<Mutex<Option<Vec<LeftoverWorktree>>>> = LazyLock::new(|| Mutex::new(None));

/// What the Sessions of one Project own: the paths and branches a leftover must not be.
#[derive(Debug, Default)]
struct Owned {
    paths: Vec<String>,
    branches: Vec<String>,
}

fn owned_by(registry: &Registry, repository_id: &str) -> Owned {
    let mut owned = Owned::default();
    for binding in registry
        .sessions
        .iter()
        .filter_map(|session| session.project_binding())
        .filter(|binding| binding.repository_id == repository_id)
    {
        owned.paths.push(binding.worktree_path.to_string());
        owned.branches.push(binding.branch.to_string());
    }
    owned
}

async fn scan_one(repo: &Path, owned: &Owned) -> Result<LeftoverScan, IpcError> {
    scan_project(repo, &owned.paths, &owned.branches)
        .await
        .map_err(map_git_error)
}

fn row(
    repository: &Repository,
    kind: LeftoverKind,
    name: &str,
    path: Option<PathBuf>,
    check: LeftoverCheck,
) -> LeftoverWorktree {
    LeftoverWorktree {
        project_id: repository.id.clone(),
        project_name: repository.name.clone(),
        kind,
        name: name.to_string(),
        path: path.map(|p| p.to_string_lossy().into_owned()),
        size_bytes: check.size_bytes,
        has_uncommitted_work: check.has_uncommitted_work,
        has_unpushed_work: check.has_unpushed_work,
    }
}

async fn rows_for_project(repository: &Repository, owned: &Owned) -> Vec<LeftoverWorktree> {
    let repo = Path::new(&repository.path);
    // A Project git cannot read is left out rather than listed as clean.
    let scan = match scan_one(repo, owned).await {
        Ok(scan) => scan,
        Err(err) => {
            log::warn!(
                "worktrees.leftoverList: skipped {}: {}",
                repository.name,
                err.message
            );
            return Vec::new();
        }
    };
    let root = worktrees_root(repo);
    let mut rows = Vec::with_capacity(scan.folders.len() + scan.branches.len());
    for name in &scan.folders {
        let folder = root.join(name);
        let check = check_folder(repo, &folder).await;
        rows.push(row(
            repository,
            LeftoverKind::Folder,
            name,
            Some(folder),
            check,
        ));
    }
    for name in &scan.branches {
        let check = check_branch(repo, name).await;
        rows.push(row(repository, LeftoverKind::Branch, name, None, check));
    }
    rows
}

async fn scan_all(state: &AppState) -> Vec<LeftoverWorktree> {
    let registry = state.registry.lock().await.snapshot();
    let mut rows = Vec::new();
    for repository in &registry.repositories {
        let owned = owned_by(&registry, &repository.id);
        rows.extend(rows_for_project(repository, &owned).await);
    }
    rows
}

/// Fills the cache once the first frame is up, so the Settings list opens already populated.
pub fn start_at_launch(state: &AppState) {
    let state = state.clone();
    tauri::async_runtime::spawn(async move {
        let mut cache = CACHE.lock().await;
        if cache.is_none() {
            *cache = Some(scan_all(&state).await);
        }
    });
}

/// The cached list; `{ refresh: true }` scans again first.
pub fn worktrees_leftover_list(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let refresh = args
            .first()
            .and_then(|options| options.get("refresh"))
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let mut cache = CACHE.lock().await;
        if refresh || cache.is_none() {
            *cache = Some(scan_all(&state).await);
        }
        let rows = cache.clone().unwrap_or_default();
        Ok(serde_json::to_value(rows).unwrap_or(Value::Null))
    })
}

fn not_leftover(name: &str) -> IpcError {
    IpcError::new(
        "not-leftover",
        format!("{name} is no longer a leftover, so Refract did not remove it. Refresh the list."),
    )
}

fn confirm_required(name: &str, check: &LeftoverCheck) -> IpcError {
    let mut lost = Vec::new();
    if check.has_uncommitted_work {
        lost.push("uncommitted files");
    }
    if check.has_unpushed_work {
        lost.push("commits no remote has");
    }
    IpcError::new(
        CONFIRM_REQUIRED,
        format!(
            "{name} holds {}. Confirm removing it to lose that work.",
            lost.join(" and ")
        ),
    )
}

/// The folder half: holders first, then the Session delete's remover, which refuses a folder
/// outside Refract's worktrees root and takes a registered worktree's git entry with it.
async fn remove_folder(repo: &Path, name: &str) -> Result<(), IpcError> {
    let folder = worktrees_root(repo).join(name);
    check_named_holders(repo, &folder, &[])
        .await
        .map_err(map_git_error)?;
    remove_session_worktree(repo, &folder, "", false)
        .await
        .map_err(map_git_error)?;
    remove_root_if_empty(repo).await;
    Ok(())
}

/// Re-scans, so a name the Project now owns or that is gone is refused; then refuses work the
/// developer has not confirmed losing, and removes through the existing delete paths.
async fn remove_leftover(
    repo: &Path,
    owned: &Owned,
    kind: LeftoverKind,
    name: &str,
    confirmed: bool,
) -> Result<(), IpcError> {
    let scan = scan_one(repo, owned).await?;
    let listed = match kind {
        LeftoverKind::Folder => scan.folders.iter().any(|folder| folder == name),
        LeftoverKind::Branch => scan.branches.iter().any(|branch| branch == name),
    };
    if !listed {
        return Err(not_leftover(name));
    }
    let check = match kind {
        LeftoverKind::Folder => check_folder(repo, &worktrees_root(repo).join(name)).await,
        LeftoverKind::Branch => check_branch(repo, name).await,
    };
    if (check.has_uncommitted_work || check.has_unpushed_work) && !confirmed {
        return Err(confirm_required(name, &check));
    }
    match kind {
        LeftoverKind::Folder => remove_folder(repo, name).await,
        LeftoverKind::Branch => delete_branch_if_requested(repo, name, true, false)
            .await
            .map_err(map_git_error),
    }
}

/// `{ projectId, kind: 'folder' | 'branch', name, confirmed }`.
pub fn worktrees_leftover_remove(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let options = args.first().cloned().unwrap_or(Value::Null);
        let text = |key: &str| options.get(key).and_then(Value::as_str);
        let (Some(project_id), Some(kind), Some(name)) = (
            text("projectId"),
            text("kind").and_then(LeftoverKind::parse),
            text("name"),
        ) else {
            return Err(invalid_argument(
                "worktrees.leftoverRemove expects { projectId, kind: 'folder' | 'branch', name, confirmed }",
            ));
        };
        let confirmed = options
            .get("confirmed")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let repository = find_repository(&state, project_id).await?;
        let owned = owned_by(&state.registry.lock().await.snapshot(), project_id);
        remove_leftover(Path::new(&repository.path), &owned, kind, name, confirmed).await?;
        let mut cache = CACHE.lock().await;
        if let Some(rows) = cache.as_mut() {
            rows.retain(|r| !(r.project_id == project_id && r.kind == kind && r.name == name));
        }
        Ok(Value::Null)
    })
}

#[cfg(test)]
#[path = "worktrees_leftover.test.rs"]
mod tests;

// Shared scaffolding for the tests of the two list handlers (`issues.list`, `pullRequests.listAcross`):
// a registry of scratch Projects and a fake `gh` account lookup that can answer, fail or panic.

use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;

use serde_json::json;
use tokio::sync::Mutex as AsyncMutex;

use super::AppState;
use crate::events::EventSink;
use crate::github::gh::GhRawResult;
use crate::github::gh_fake;
use crate::session::SessionManager;
use crate::store::registry::{RegistryStore, Repository};
use crate::store::settings::SettingsStore;

const CACHE_FILE: &str = "listCache.json";

/// What `gh auth status --json hosts` does in a test.
#[derive(Clone, Copy)]
pub(crate) enum Account {
    Active(&'static str),
    NoAccounts,
    Fails,
    Panics,
}

impl Account {
    pub(crate) fn reply(self) -> GhRawResult {
        match self {
            Self::Active(login) => gh_fake::success(
                json!({ "hosts": { "github.com": [{
                    "host": "github.com", "login": login, "active": true, "state": "success"
                }] } })
                .to_string(),
            ),
            Self::NoAccounts => gh_fake::success(json!({ "hosts": {} }).to_string()),
            Self::Fails => gh_fake::failure("gh: not logged in"),
            Self::Panics => panic!("the account lookup panicked"),
        }
    }
}

pub(crate) fn is_auth_status(args: &[String]) -> bool {
    args.first().map(String::as_str) == Some("auth")
}

/// A state whose registry holds `(id, origin url)` Projects, each a scratch clone whose `origin`
/// names its owner/repo without any `gh` call.
pub(crate) async fn state_with_projects(label: &str, projects: &[(&str, &str)]) -> AppState {
    let dir = crate::test_scratch::path(format!(
        "refract-list-handlers-test-{label}-{}",
        uuid::Uuid::new_v4()
    ));
    std::fs::create_dir_all(&dir).expect("create temp dir");
    let registry = Arc::new(AsyncMutex::new(
        RegistryStore::open(&dir).await.expect("open registry"),
    ));
    let settings = Arc::new(AsyncMutex::new(
        SettingsStore::open(&dir).await.expect("open settings"),
    ));
    let app_handle: Arc<StdMutex<Option<tauri::AppHandle>>> = Arc::new(StdMutex::new(None));
    let events = EventSink::new(app_handle.clone(), registry.clone());
    let session_manager = SessionManager::new(registry.clone(), settings.clone(), events);
    for (id, origin) in projects {
        let repo = crate::git::test_support::init_repo().await;
        crate::git::test_support::run_git(&repo, &["remote", "add", "origin", origin]).await;
        registry
            .lock()
            .await
            .add_repository(Repository {
                id: (*id).to_string(),
                path: repo.to_string_lossy().into_owned(),
                name: format!("name-{id}"),
                default_branch: "main".to_string(),
                added_at: "2026-01-01T00:00:00.000Z".to_string(),
                color: None,
                mcp_policy: None,
            })
            .await
            .expect("add_repository");
    }
    AppState {
        data_dir: dir,
        registry,
        settings,
        app_handle,
        session_manager,
    }
}

/// True once the write-behind has put the List cache file on disk, waiting a few seconds for it.
pub(crate) async fn cache_file_appears(state: &AppState) -> bool {
    for _ in 0..100 {
        if state.data_dir.join(CACHE_FILE).exists() {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    false
}

/// True when no List cache file shows up after the write-behind has had time to run.
pub(crate) async fn cache_file_stays_absent(state: &AppState) -> bool {
    tokio::time::sleep(Duration::from_millis(300)).await;
    !state.data_dir.join(CACHE_FILE).exists()
}

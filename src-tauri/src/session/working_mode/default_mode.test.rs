use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use super::*;
use crate::omp::config::{OmpConfigError, OmpConfigErrorCode};
use crate::session::subagents::test_support::{
    agent_fixture, manager_fixture, personal_fixture, row_fixture, AgentFixture,
};
use crate::session::working_mode::{ensure_loaded, keep_modes_in_scratch_for_test, store};

async fn started(fx: &AgentFixture) -> WorkingMode {
    let _picker = test_omp::apply_picker();
    keep_modes_in_scratch_for_test(fx.dir.clone());
    ensure_loaded(&fx.agent).await;
    fx.agent.with_working_mode_state(|s| s.mode).await
}

async fn pick(fx: &AgentFixture, mode: WorkingMode) {
    fx.agent
        .settings()
        .lock()
        .await
        .set_default_working_mode(mode)
        .await
        .unwrap();
}

/// Counts only the notice a renderer shows: one carrying the default-mode source, because a
/// sourceless startup notice stays hidden and is dropped by the launch-time history merge.
async fn director_notices(fx: &AgentFixture) -> usize {
    fx.agent
        .notices_for_test()
        .await
        .iter()
        .filter(|(text, source)| {
            text.as_str() == DIRECTOR_NOTICE
                && *source == Some(crate::omp::transcript::NoticeSource::DefaultMode)
        })
        .count()
}

#[tokio::test]
async fn a_root_session_starts_in_director_until_a_mode_is_picked() {
    let fx = agent_fixture(false).await;

    assert_eq!(started(&fx).await, WorkingMode::Director);
}

#[tokio::test]
async fn a_root_session_starts_in_each_picked_mode() {
    for mode in [
        WorkingMode::Interactive,
        WorkingMode::Plan,
        WorkingMode::Grill,
        WorkingMode::Director,
    ] {
        let fx = agent_fixture(false).await;
        pick(&fx, mode).await;

        assert_eq!(started(&fx).await, mode);
    }
}

#[tokio::test]
async fn a_stored_mode_wins_over_the_picker() {
    let fx = agent_fixture(false).await;
    keep_modes_in_scratch_for_test(fx.dir.clone());
    store::save(fx.agent.session_id(), WorkingMode::Grill).await;
    pick(&fx, WorkingMode::Director).await;

    assert_eq!(started(&fx).await, WorkingMode::Grill);
    assert_eq!(director_notices(&fx).await, 0);
}

#[tokio::test]
async fn a_manager_starts_interactive_whatever_the_picker_says() {
    let fx = manager_fixture().await;
    pick(&fx, WorkingMode::Director).await;

    assert_eq!(started(&fx).await, WorkingMode::Interactive);
}

#[tokio::test]
async fn a_child_another_agent_created_starts_interactive() {
    let fx = row_fixture(|row| row.parent_session_id = Some("session-parent".to_string())).await;
    pick(&fx, WorkingMode::Director).await;

    assert_eq!(started(&fx).await, WorkingMode::Interactive);
}

#[tokio::test]
async fn the_personal_agent_starts_interactive() {
    let fx = personal_fixture().await;
    pick(&fx, WorkingMode::Director).await;

    assert_eq!(started(&fx).await, WorkingMode::Interactive);
}

#[tokio::test]
async fn the_director_notice_is_shown_once_however_often_it_is_announced() {
    let fx = agent_fixture(false).await;

    assert_eq!(started(&fx).await, WorkingMode::Director);
    announce_director_default(&fx.agent).await;
    announce_director_default(&fx.agent).await;

    assert_eq!(director_notices(&fx).await, 1);
    assert!(
        fx.agent
            .settings()
            .lock()
            .await
            .get()
            .default_working_mode
            .notice_seen
    );
}

#[tokio::test]
async fn a_session_that_finds_the_flag_set_shows_no_notice() {
    let fx = agent_fixture(false).await;
    fx.agent
        .settings()
        .lock()
        .await
        .mark_default_mode_notice_seen()
        .await
        .unwrap();

    assert_eq!(started(&fx).await, WorkingMode::Director);
    assert_eq!(director_notices(&fx).await, 0);
}

#[tokio::test]
async fn a_loaded_session_does_not_announce_again() {
    let fx = agent_fixture(false).await;
    assert_eq!(started(&fx).await, WorkingMode::Director);

    ensure_loaded(&fx.agent).await;

    assert_eq!(director_notices(&fx).await, 1);
}

#[tokio::test]
async fn the_director_notice_is_still_shown_once_the_launch_history_merge_has_run() {
    let fx = agent_fixture(false).await;
    assert_eq!(started(&fx).await, WorkingMode::Director);

    fx.agent
        .merge_launch_history_for_test(&[serde_json::json!({
            "role": "user",
            "content": "hi",
            "timestamp": 1
        })])
        .await;

    assert_eq!(director_notices(&fx).await, 1);
    assert_eq!(fx.agent.notices_for_test().await.len(), 1);
    assert!(
        fx.agent
            .settings()
            .lock()
            .await
            .get()
            .default_working_mode
            .notice_seen
    );
}

#[tokio::test]
async fn a_reopened_session_with_a_stored_director_mode_shows_no_notice_and_leaves_the_flag() {
    let fx = agent_fixture(false).await;
    keep_modes_in_scratch_for_test(fx.dir.clone());
    store::save(fx.agent.session_id(), WorkingMode::Director).await;

    assert_eq!(started(&fx).await, WorkingMode::Director);

    assert_eq!(director_notices(&fx).await, 0);
    assert!(
        !fx.agent
            .settings()
            .lock()
            .await
            .get()
            .default_working_mode
            .notice_seen
    );
}

#[tokio::test]
async fn no_notice_is_shown_when_the_default_is_not_director() {
    for mode in [
        WorkingMode::Interactive,
        WorkingMode::Plan,
        WorkingMode::Grill,
    ] {
        let fx = agent_fixture(false).await;
        pick(&fx, mode).await;

        started(&fx).await;

        assert_eq!(director_notices(&fx).await, 0, "{mode:?}");
        assert!(
            !fx.agent
                .settings()
                .lock()
                .await
                .get()
                .default_working_mode
                .notice_seen
        );
    }
}

#[tokio::test]
async fn no_notice_is_shown_for_sessions_that_never_take_the_picker() {
    for fx in [
        manager_fixture().await,
        row_fixture(|row| row.parent_session_id = Some("session-parent".to_string())).await,
        personal_fixture().await,
    ] {
        pick(&fx, WorkingMode::Director).await;

        started(&fx).await;

        assert_eq!(director_notices(&fx).await, 0);
        assert!(
            !fx.agent
                .settings()
                .lock()
                .await
                .get()
                .default_working_mode
                .notice_seen
        );
    }
}

#[tokio::test]
async fn a_default_that_was_applied_is_stored_for_cold_readers() {
    for mode in [WorkingMode::Plan, WorkingMode::Director] {
        let fx = agent_fixture(false).await;
        pick(&fx, mode).await;

        started(&fx).await;

        assert_eq!(store::load(fx.agent.session_id()).await, Some(mode));
        assert_eq!(
            crate::session::working_mode::persisted_is_director(fx.agent.session_id()).await,
            mode == WorkingMode::Director
        );
    }
}

#[tokio::test]
async fn a_session_that_never_takes_the_picker_stores_no_default() {
    let fx = manager_fixture().await;

    started(&fx).await;

    assert_eq!(store::load(fx.agent.session_id()).await, None);
}

#[tokio::test]
async fn a_legacy_plan_start_makes_a_new_root_session_start_in_plan() {
    test_omp::set_legacy_plan(Some(true));
    let fx = agent_fixture(false).await;

    assert_eq!(started(&fx).await, WorkingMode::Plan);
    assert_eq!(
        store::load(fx.agent.session_id()).await,
        Some(WorkingMode::Plan)
    );
    assert_eq!(director_notices(&fx).await, 0);
}

/// Answers the legacy plan switch and counts how often it was asked.
struct CountingOmp {
    answer: Option<bool>,
    reads: AtomicUsize,
}

impl CountingOmp {
    fn new(answer: Option<bool>) -> Self {
        Self {
            answer,
            reads: AtomicUsize::new(0),
        }
    }

    fn reads(&self) -> usize {
        self.reads.load(Ordering::SeqCst)
    }
}

impl OmpExecutor for CountingOmp {
    fn call<'a>(
        &'a self,
        _args: &'a [String],
        _failure_message: &'a str,
        _strip_env_vars: &'a [&'a str],
    ) -> Pin<Box<dyn Future<Output = Result<String, OmpConfigError>> + Send + 'a>> {
        self.reads.fetch_add(1, Ordering::SeqCst);
        let answer = self.answer;
        Box::pin(async move {
            match answer {
                Some(on) => Ok(serde_json::json!({ "value": on }).to_string()),
                None => Err(OmpConfigError::new(
                    OmpConfigErrorCode::OmpNotFound,
                    "omp is not available",
                )),
            }
        })
    }
}

async fn fresh_settings() -> (std::path::PathBuf, Mutex<SettingsStore>) {
    let dir = crate::test_scratch::path(format!("default-mode-legacy-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let store = SettingsStore::open(&dir).await.unwrap();
    (dir, Mutex::new(store))
}

#[tokio::test]
async fn a_legacy_plan_start_is_carried_over_once_and_persisted() {
    let (dir, settings) = fresh_settings().await;
    let omp = CountingOmp::new(Some(true));
    let unreadable = AtomicBool::new(false);

    let first = resolve_with(&settings, &omp, &unreadable).await;
    let later = CountingOmp::new(Some(false));
    let second = resolve_with(&settings, &later, &unreadable).await;

    assert_eq!(first.default_working_mode.mode, WorkingMode::Plan);
    assert_eq!(second.default_working_mode.mode, WorkingMode::Plan);
    assert_eq!(omp.reads(), 1);
    assert_eq!(later.reads(), 0);
    let reopened = SettingsStore::open(&dir).await.unwrap().get();
    assert_eq!(reopened.default_working_mode.mode, WorkingMode::Plan);
    assert!(reopened.default_working_mode.picker_written);
}

#[tokio::test]
async fn without_a_legacy_plan_start_the_default_is_director_and_settled() {
    let (dir, settings) = fresh_settings().await;
    let omp = CountingOmp::new(Some(false));
    let unreadable = AtomicBool::new(false);

    let first = resolve_with(&settings, &omp, &unreadable).await;
    resolve_with(&settings, &omp, &unreadable).await;

    assert_eq!(first.default_working_mode.mode, WorkingMode::Director);
    assert_eq!(omp.reads(), 1);
    assert!(
        SettingsStore::open(&dir)
            .await
            .unwrap()
            .get()
            .default_working_mode
            .picker_written
    );
}

#[tokio::test]
async fn an_unreadable_legacy_switch_means_director_and_omp_is_asked_once_per_process() {
    let (dir, settings) = fresh_settings().await;
    let omp = CountingOmp::new(None);
    let unreadable = AtomicBool::new(false);

    let first = resolve_with(&settings, &omp, &unreadable).await;
    let second = resolve_with(&settings, &omp, &unreadable).await;

    assert_eq!(first.default_working_mode.mode, WorkingMode::Director);
    assert_eq!(second.default_working_mode.mode, WorkingMode::Director);
    assert_eq!(omp.reads(), 1);
    assert!(
        !SettingsStore::open(&dir)
            .await
            .unwrap()
            .get()
            .default_working_mode
            .picker_written
    );
}

#[tokio::test]
async fn a_written_picker_wins_over_the_legacy_switch_either_way() {
    for legacy in [true, false] {
        let (_dir, settings) = fresh_settings().await;
        settings
            .lock()
            .await
            .set_default_working_mode(WorkingMode::Grill)
            .await
            .unwrap();
        let omp = CountingOmp::new(Some(legacy));
        let unreadable = AtomicBool::new(false);

        let resolved = resolve_with(&settings, &omp, &unreadable).await;

        assert_eq!(resolved.default_working_mode.mode, WorkingMode::Grill);
        assert_eq!(omp.reads(), 0, "legacy {legacy}");
    }
}

/// Writes the picker from inside the omp read, the way a Settings change lands between the read and
/// the lock that follows it.
struct PickerWritingOmp<'s> {
    settings: &'s Mutex<SettingsStore>,
    picked: WorkingMode,
}

impl OmpExecutor for PickerWritingOmp<'_> {
    fn call<'a>(
        &'a self,
        _args: &'a [String],
        _failure_message: &'a str,
        _strip_env_vars: &'a [&'a str],
    ) -> Pin<Box<dyn Future<Output = Result<String, OmpConfigError>> + Send + 'a>> {
        Box::pin(async move {
            self.settings
                .lock()
                .await
                .set_default_working_mode(self.picked)
                .await
                .unwrap();
            Ok(serde_json::json!({ "value": true }).to_string())
        })
    }
}

#[tokio::test]
async fn a_picker_written_while_omp_is_being_read_wins_over_the_legacy_switch() {
    let (dir, settings) = fresh_settings().await;
    let omp = PickerWritingOmp {
        settings: &settings,
        picked: WorkingMode::Grill,
    };

    let resolved = resolve_with(&settings, &omp, &AtomicBool::new(false)).await;

    assert_eq!(resolved.default_working_mode.mode, WorkingMode::Grill);
    let reopened = SettingsStore::open(&dir).await.unwrap().get();
    assert_eq!(reopened.default_working_mode.mode, WorkingMode::Grill);
}

#[tokio::test]
async fn a_default_that_cannot_be_persisted_is_still_returned_and_held_in_memory() {
    let (dir, settings) = fresh_settings().await;
    // A directory where settings.json belongs makes the atomic rename, and so the write, fail.
    tokio::fs::create_dir_all(dir.join("settings.json"))
        .await
        .unwrap();
    let omp = CountingOmp::new(Some(true));
    let unreadable = AtomicBool::new(false);

    let resolved = resolve_with(&settings, &omp, &unreadable).await;
    let later = CountingOmp::new(Some(false));
    let again = resolve_with(&settings, &later, &unreadable).await;

    assert_eq!(resolved.default_working_mode.mode, WorkingMode::Plan);
    assert!(resolved.default_working_mode.picker_written);
    assert_eq!(again.default_working_mode.mode, WorkingMode::Plan);
    assert_eq!(later.reads(), 0);
}

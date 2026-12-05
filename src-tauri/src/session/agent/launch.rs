// Start and reattach. Pure helpers live in the sibling `launch_support.rs`.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde_json::Value;

use super::launch_support::{
    append_ask_dialog_unavailable_notice, enable_message_deltas, fetch_all_messages,
    reattach_rebaseline_notice, registry_store_error_message, send_set_ask_dialog, to_process_mode,
};
use super::queued_handoff;
use super::{AgentError, SessionAgent, SessionStatus};
use crate::git::worktree_validity::{worktree_is_valid, WorktreeValidity};
use crate::omp::process::{OmpProcess, OmpProcessOptions};
use crate::session::side_chat::reset_after_start_with_conversation;
use crate::session::termination;
use crate::session::working_mode::director_mcp;
use crate::store::registry::{Session, SessionPatch};
use crate::store::session_kind::personal_home_folder;

impl SessionAgent {
    /// The agent's working folder, and whether omp must be told it with `--cwd`. A Project
    /// Session uses its worktree. The Personal Agent uses the home folder, resolved here on every
    /// launch and never stored; a missing one fails visibly with no fallback.
    async fn working_dir(
        &self,
        session: &Session,
        failure_prefix: &str,
    ) -> Result<(PathBuf, bool), AgentError> {
        if let Some(binding) = session.project_binding() {
            return Ok((PathBuf::from(binding.worktree_path), false));
        }
        match personal_home_folder().await {
            Ok(home) => Ok((home, true)),
            Err(message) => {
                let detail = format!("{failure_prefix}{message}");
                self.record_start_failure(&detail).await;
                Err(AgentError::new("start-failed", detail))
            }
        }
    }

    /// Refuses while the Session's worktree is being deleted. Called under `start_lock`, so a
    /// delete that claims the Session after the caller's earlier check cannot be raced.
    fn refuse_if_worktree_deleting(&self) -> Result<(), AgentError> {
        crate::ipc::sessions_lifecycle::delete_in_flight::refuse_if_deleting(&self.session_id)
            .map_err(|e| AgentError::new(e.code, e.message))
    }

    /// Starts the process, or joins a live one as a no-op. Serialised through `start_lock`.
    /// Refuses with `already-deleting` while the worktree is being deleted.
    pub async fn start(&self) -> Result<(), AgentError> {
        self.start_inner(true).await
    }

    /// Like `start`, without the deleting check. Only for the refused-Delete restart, which runs
    /// while its own delete still holds the claim.
    pub async fn start_unchecked(&self) -> Result<(), AgentError> {
        self.start_inner(false).await
    }

    async fn start_inner(&self, refuse_when_deleting: bool) -> Result<(), AgentError> {
        // Snapshot the generation before taking `start_lock`, so a concurrent `shutdown()` is
        // seen. The re-check and the reset must share one lock acquisition.
        let generation_at_entry = self.state.lock().await.shutdown_generation;
        let _guard = self.start_lock.lock().await;
        if refuse_when_deleting {
            self.refuse_if_worktree_deleting()?;
        }
        {
            let mut state = self.state.lock().await;
            if state.shutdown_generation != generation_at_entry {
                drop(state);
                self.mark_stopped_not_started().await;
                return Err(AgentError::new(
                    "not-started",
                    "SessionAgent: start cancelled",
                ));
            }
            if state.process.is_some() {
                return Ok(());
            }
            state.stop_requested = false;
        }
        let session = self.require_session().await?;
        if self.worktree_validity(&session).await == WorktreeValidity::Invalid {
            self.set_status(
                SessionStatus::Stopped,
                Some("worktree-missing"),
                session.worktree_path.clone(),
            )
            .await;
            return Err(AgentError::new(
                "worktree-missing",
                format!(
                    "Worktree missing: {}",
                    session.worktree_path.as_deref().unwrap_or_default()
                ),
            ));
        }
        let (work_dir, pass_cwd_flag) = self.working_dir(&session, "").await?;
        self.launch(&session, work_dir, pass_cwd_flag, "").await
    }

    /// Checks the worktree via git, not just the folder. `Unknown` never blocks a start,
    /// because a slow disk scan is not evidence that the worktree is missing.
    async fn worktree_validity(&self, session: &Session) -> WorktreeValidity {
        let Some(binding) = session.project_binding() else {
            return WorktreeValidity::Unknown;
        };
        let repo_path = {
            let registry = self.registry.lock().await;
            registry
                .get_repository(binding.repository_id)
                .map(|r| r.path.clone())
        };
        match repo_path {
            Some(path) => {
                worktree_is_valid(Path::new(&path), Path::new(binding.worktree_path)).await
            }
            None => WorktreeValidity::Invalid,
        }
    }

    /// A passive open never calls `start()`, so a stopped Session with a missing worktree is
    /// relabelled here. Only an unexplained stop is changed.
    pub async fn mark_worktree_missing_if_invalid(&self) {
        if self.status().await != SessionStatus::Stopped {
            return;
        }
        let reason = self
            .runtime_view()
            .await
            .get("stopReason")
            .and_then(Value::as_str)
            .map(str::to_string);
        if !matches!(reason.as_deref(), None | Some("not-started")) {
            return;
        }
        let Ok(session) = self.require_session().await else {
            return;
        };
        if self.worktree_validity(&session).await == WorktreeValidity::Invalid {
            self.set_status(
                SessionStatus::Stopped,
                Some("worktree-missing"),
                session.worktree_path.clone(),
            )
            .await;
        }
    }

    /// Resets side chat after the registry write, before `launch()`, so it runs even if the start fails.
    pub async fn start_with_conversation(&self, file: Option<String>) -> Result<(), AgentError> {
        // Same guards as `start()`.
        let generation_at_entry = self.state.lock().await.shutdown_generation;
        let _guard = self.start_lock.lock().await;
        self.refuse_if_worktree_deleting()?;
        {
            let mut state = self.state.lock().await;
            if state.shutdown_generation != generation_at_entry {
                drop(state);
                self.mark_stopped_not_started().await;
                return Err(AgentError::new(
                    "not-started",
                    "SessionAgent: start cancelled",
                ));
            }
            if state.process.is_some() || state.status != SessionStatus::Stopped {
                return Err(AgentError::new(
                    "not-idle",
                    format!(
                        "SessionAgent {}: cannot start while not idle",
                        self.session_id
                    ),
                ));
            }
            state.stop_requested = false;
        }
        let session = self.require_session().await?;
        let (work_dir, pass_cwd_flag) = self.working_dir(&session, "").await?;
        if tokio::fs::metadata(&work_dir).await.is_ok() {
            let prev = self.current_conversation_path().await;
            let patch = SessionPatch {
                current_conversation: Some(file.clone()),
                last_message_count: Some(None),
                ..Default::default()
            };
            self.registry
                .lock()
                .await
                .update_session(&self.session_id, patch)
                .await
                .map_err(|err| AgentError::new("git-failed", registry_store_error_message(err)))?;
            reset_after_start_with_conversation(self, file.as_deref(), Some(prev)).await;
            // The same in-memory agent serves every launch, so a stale notice would reach the new Conversation (#1861).
            self.state.lock().await.pending_agent_notice.clear();
        }
        let session = self.require_session().await?;
        self.launch(&session, work_dir, pass_cwd_flag, "").await
    }

    /// Writes the Session's effective MCP policy before launch; the outcome never blocks the
    /// start, and one that left the policy unapplied comes back as a notice to append later. The
    /// second value is whether the Project's configuration loads, read under the same lock as the
    /// policy so the launch reuses one answer.
    async fn apply_mcp_policy(
        &self,
        session: &Session,
        work_dir: &Path,
    ) -> (Option<(String, &'static str)>, bool) {
        let global = self.settings.lock().await.get().mcp_policy;
        let (policy, data_dir, loads_project_config) = {
            let registry = self.registry.lock().await;
            let policy = crate::mcp_policy::launch_hook::stored_policy(
                &global,
                registry.repositories(),
                session,
            );
            let loads = registry.loads_project_config(session);
            (policy, registry.data_dir().to_path_buf(), loads)
        };
        // omp ignores the worktree's MCP file for an untrusted Project, so a policy cannot take effect there.
        if !loads_project_config {
            let notice = (!policy.changes_nothing()).then(|| {
                (
                    "MCP policy not applied: this Project's agent configuration is not trusted."
                        .to_string(),
                    "info",
                )
            });
            return (notice, false);
        }
        let agent_dir = crate::omp::advisor_roster::agent_dir();
        let outcome = crate::mcp_policy::apply_for_launch(
            session,
            work_dir,
            &data_dir,
            agent_dir.as_deref(),
            &policy,
        )
        .await;
        let notice = crate::mcp_policy::launch_hook::launch_notice(&outcome);
        (notice, true)
    }

    /// Launches, and relaunches once when a Director launch found an MCP tool its overlay did not deny.
    pub(super) async fn launch(
        &self,
        session: &Session,
        work_dir: PathBuf,
        pass_cwd_flag: bool,
        failure_prefix: &str,
    ) -> Result<(), AgentError> {
        let first = self.launch_attempt(
            session,
            work_dir.clone(),
            pass_cwd_flag,
            failure_prefix,
            true,
        );
        if first.await? {
            self.launch_attempt(session, work_dir, pass_cwd_flag, failure_prefix, false)
                .await?;
        }
        Ok(())
    }

    /// `Ok(true)`: the process was stopped so the caller launches again with the overlay it learned.
    async fn launch_attempt(
        &self,
        session: &Session,
        work_dir: PathBuf,
        pass_cwd_flag: bool,
        failure_prefix: &str,
        allow_relaunch: bool,
    ) -> Result<bool, AgentError> {
        // A new life clears the previous life's stop marker.
        self.clear_stopped_on_request_marker().await;
        // Every life is a fresh run of the Conversation, so it hears the Checklist once, after a plain relaunch too.
        self.state.lock().await.checklist_line_due = true;
        // No turn survives a relaunch, so every entry left over from the last life is settled.
        self.settle_checklist_all().await;

        // Before the launch arguments are built, so omp reads the worktree file on this start.
        let (policy_notice, loads_project_config) = self.apply_mcp_policy(session, &work_dir).await;
        // omp cannot be told to skip a Project's custom tools, so an untrusted launch must not
        // reach them.
        if !loads_project_config {
            if let Some(location) = crate::omp::project_tools::blocking_location(&work_dir).await {
                let message = crate::omp::project_tools::refusal_message(location);
                return Err(self
                    .fail_start("project-tools-untrusted", failure_prefix, &message)
                    .await);
            }
        }
        let approval_watch = self
            .arm_project_approval_watch(!loads_project_config, &work_dir, failure_prefix)
            .await?;
        let settings = self.settings.lock().await.get();
        let mut opts =
            OmpProcessOptions::new(work_dir.clone(), to_process_mode(settings.approval_mode));
        opts.project_untrusted = !loads_project_config;
        opts.project_tools = approval_watch
            .as_ref()
            .map(|watch| watch.project_tools().clone())
            .unwrap_or_default();
        opts.pass_cwd_flag = pass_cwd_flag;
        // Always set, so a restart out of Plan launches without the plan-mode tool policy.
        opts.plan_mode = crate::session::working_mode::plan_for_launch(self).await;
        opts.tool_profile =
            crate::session::working_mode::profile_for_launch(self, settings.director.strict).await;
        let project = director_mcp::project_key(session, &work_dir);
        let mcp_cover = director_mcp::prepare(&mut opts, &project, &settings.director.mcp_allow);
        // Both launch sites read the depth here, so a restart after a re-parent sees the new one.
        let tool_access = {
            let registry = self.registry.lock().await;
            crate::agent_tools::ToolAccess::for_session(&registry.snapshot().sessions, &session.id)
        };
        opts.extra_config =
            crate::agent_tools::overlay_config(&crate::data_dir(), tool_access).await;
        // Fails the launch: a Session that starts without the Project's restrictions would not ask about folders it was told to guard.
        let restricted = {
            let repositories = self.registry.lock().await.snapshot().repositories;
            session.repository_id.as_deref().and_then(|id| {
                let repository = repositories.iter().find(|r| r.id == id)?;
                Some((
                    id.to_string(),
                    repository.restricted_folders.clone(),
                    PathBuf::from(&repository.path),
                ))
            })
        };
        if let Some((repository_id, folders, checkout)) = restricted {
            let cwds = [work_dir.as_path(), checkout.as_path()];
            match crate::omp::restricted_overlay::write(
                &crate::data_dir(),
                &repository_id,
                &folders,
                &cwds,
            )
            .await
            {
                Ok(file) => opts.restricted_config = file,
                Err(err) => {
                    let detail = format!("{failure_prefix}Could not set this Project's restricted folders ({err}); not launching without them.");
                    self.record_start_failure(&detail).await;
                    return Err(AgentError::new("start-failed", detail));
                }
            }
        }
        let setting_on = self.settings.lock().await.get().stacked_pull_requests;
        opts.stacked_prs = crate::github::gh_stack_state::stack_rules_enabled(
            setting_on,
            &crate::github::gh_stack_state::state(crate::github::gh_stack_state::runtime()).await,
        );

        // Process-wide start slot and low-memory defer.
        let slot_guard = crate::session::start_queue::acquire_slot(self).await?;
        // Clears the stage on every return path, so a failed start never leaves it stuck.
        let _stage_guard = crate::session::start_queue::guard_stage_for_attempt(self);

        let mut launch_warnings = Vec::new();
        // Detached so the filesystem walk never delays the launch; the notice emits when ready.
        let roster_agent = self.arc();
        let roster_cwd = work_dir;
        tokio::spawn(async move {
            if let Some(roster) = crate::omp::advisor_roster::detect_for(Some(roster_cwd)).await {
                roster_agent
                    .events()
                    .emit_advisor_roster_detected(&roster_agent.session_id, &roster);
            }
        });
        let connected = OmpProcess::connect_with_warnings(&opts, &mut launch_warnings).await;
        for reason in launch_warnings {
            self.events()
                .emit_token_guard_warning(&self.session_id, &reason);
        }
        let proc = match connected {
            Ok(p) => p,
            Err(err) => {
                let detail = format!("{failure_prefix}{}", err.message);
                self.record_start_failure(&detail).await;
                return Err(AgentError::new("start-failed", detail));
            }
        };
        let proc = Arc::new(proc);
        // Awaited, so this write always precedes any later `remove_process_record` for the pid.
        let spawned_guard = crate::session::start_queue::mark_spawned();
        if let Some(pid) = proc.pid() {
            crate::process::pid_records::record_process(pid, &self.session_id).await;
        }
        // Clears the previous life's slash-command list before the frame listener starts,
        // so it cannot wipe this life's own list.
        self.clear_reported_commands().await;
        // Subscribed before `wait_ready`, so no frame, including ready-wait frames, is missed.
        self.spawn_frame_listener(proc.clone(), proc.subscribe());
        // A cancel from here on must stop the spawned process, not just abandon the wait.
        let cancel_watch = crate::session::start_queue::watch_for_cancel(self, proc.clone()).await;
        let wait_result = proc.wait_ready(&opts).await;
        // Released here, before reattach and history fetch, so a late cancel cannot kill a ready agent.
        drop(cancel_watch);
        drop(slot_guard);
        drop(spawned_guard);
        if let Err(err) = wait_result {
            // A cancel already recorded its status, so skip the generic exit-before-ready error.
            if crate::session::start_queue::take_cancel_already_recorded(self).await {
                return Err(AgentError::new(
                    "not-started",
                    "SessionAgent: start cancelled",
                ));
            }
            return Err(self
                .fail_start("start-failed", failure_prefix, &err.message)
                .await);
        }
        // Clears any start-progress stage as soon as the ready frame arrives.
        crate::session::start_queue::clear_stage_on_ready(self).await;

        if self.state.lock().await.stop_requested {
            proc.stop().await;
            self.set_status(SessionStatus::Stopped, Some("not-started"), None)
                .await;
            return Err(AgentError::new(
                "not-started",
                "SessionAgent: stop requested during launch",
            ));
        }

        {
            let mut state = self.state.lock().await;
            state.process = Some(proc.clone());
            state.working_mode.set_settling_mcp(mcp_cover.is_some());
            // A new process life starts with no turn in flight.
            state.turn_abort_requested = false;
        }
        // Once `process` is set, so the watch ends with this life.
        self.watch_project_approvals(&proc, approval_watch);

        let state_data = match self.attach_and_verify(&proc, session).await {
            Ok(data) => {
                crate::mcp_policy::tool_counts::global().record_from_state(&data);
                data
            }
            Err(err) => {
                proc.stop().await;
                self.state.lock().await.process = None;
                // A `shutdown()` racing this await also fails the attach, so re-check the stop flag
                // and end stopped, not start-failed.
                if self.state.lock().await.stop_requested {
                    self.mark_stopped_not_started().await;
                    return Err(AgentError::new(
                        "not-started",
                        "SessionAgent: stop requested during launch",
                    ));
                }
                let detail = format!("{failure_prefix}{err}");
                self.record_start_failure(&detail).await;
                return Err(AgentError::new("reattach-failed", detail));
            }
        };
        let ask_dialog_enabled = send_set_ask_dialog(self, &proc).await;
        enable_message_deltas(&proc).await;
        let manager = self.tool_manager();
        crate::agent_tools::register_host_tools(
            &proc,
            tool_access,
            manager
                .as_ref()
                .map(|m| (m.checklists().as_ref(), session.id.as_str())),
        )
        .await;
        // After the host tools: omp's MCP servers join about 15 s after `set_host_tools`, so settling
        // earlier would see an empty list. Before the first prompt is released.
        if let Some(cover) = &mcp_cover {
            if director_mcp::settle_launch(self, &proc, &project, cover, allow_relaunch).await {
                self.state.lock().await.process = None;
                proc.stop().await;
                return Ok(true);
            }
        }
        // Compares the pre-launch count with the observed state before `sync_from_state` re-baselines it.
        let rebaseline_notice = session
            .current_conversation
            .as_ref()
            .and_then(|_| reattach_rebaseline_notice(session, &state_data));

        if self.state.lock().await.stop_requested {
            proc.stop().await;
            self.state.lock().await.process = None;
            self.set_status(SessionStatus::Stopped, Some("not-started"), None)
                .await;
            return Err(AgentError::new(
                "not-started",
                "SessionAgent: stop requested during launch",
            ));
        }

        let (messages, complete) = fetch_all_messages(&proc).await;
        let conv = session.current_conversation.as_deref();
        let terminated_unexpectedly =
            complete && termination::detect_unexpected_termination_for_transcript(conv).await;
        let note_live = queued_handoff::is_note_file(conv).await;
        let records = self.checklist_send_records().await;

        // A concurrent exit may clear `process` during the history fetch.
        self.fail_if_process_changed(&proc, failure_prefix).await?;
        // Before the merge below, so replayed `task()` cards are labelled from the cache in the same pass.
        crate::session::subagents::attach_synthesis_labels(self).await;

        let current_mode = self.settings.lock().await.get().approval_mode;
        {
            let mut state = self.state.lock().await;
            state.status = SessionStatus::Idle;
            state.stop_reason = None;
            state.stop_detail = None;
            state.launched_mode = settings.approval_mode;
            state.pending_mode = if current_mode == settings.approval_mode {
                None
            } else {
                Some(current_mode)
            };
            state.handoff.note_live = note_live;
            if complete {
                super::checklist_cards::merge_relaunch_history(
                    &mut state,
                    &messages,
                    terminated_unexpectedly,
                    &records,
                );
            }
        }
        // After the merge above, so the notice is not dropped as unpersisted.
        append_ask_dialog_unavailable_notice(self, ask_dialog_enabled).await;
        if let Some((text, level)) = policy_notice {
            self.append_notice(text, level).await;
        }
        // Sent before `sync_from_state` re-baselines `last_message_count`.
        if let Some(notice) = rebaseline_notice {
            self.append_notice(notice, "info").await;
        }
        crate::session::subagents::on_attach_reconcile(self).await;
        crate::session::readout::on_launch(self).await;
        crate::session::advisor::on_launch(self).await;
        crate::session::prewalk::on_launch(self).await;
        crate::session::goal::on_launch(self).await;
        if complete {
            crate::session::token_guard::on_history_loaded(self, &messages).await;
            crate::session::readout::on_history_loaded(self, &messages).await;
        }
        self.sync_from_state(&state_data, None).await;
        crate::session::model::on_launch(self).await;
        self.fail_if_process_changed(&proc, failure_prefix).await?;

        self.emit_status().await;
        self.emit_patch_reset().await;
        // A choice made while stopped applies before the first prompt.
        crate::session::pending_selection::drain(self).await;
        crate::session::working_mode::on_launched(self).await;
        Ok(false)
    }

    /// Closes stdin, waits for a graceful exit, then force-kills the process tree.
    pub async fn shutdown(&self) {
        {
            let mut state = self.state.lock().await;
            state.stop_requested = true;
            super::handoff_queue::clear(&mut state);
            // Bumped under this lock, before `start_lock` is awaited.
            state.shutdown_generation = state.shutdown_generation.wrapping_add(1);
        }
        // Stop, archive, delete and app quit all end here, so none can leave a name held.
        crate::session::subagents::release_personas(self).await;
        // Also reaches a start still queued or deferred, which has no process yet.
        self.cancel_start().await;
        let proc = { self.state.lock().await.process.clone() };
        if let Some(proc) = &proc {
            proc.stop().await;
        }
        // Waits for an in-flight `start()` to return, so its process cannot outlive this stop.
        // Held to the end of this function, so no new `start()` begins meanwhile.
        let _start_guard = self.start_lock.lock().await;
        // A start may have recorded a new process in the gap above, so stop it too.
        let proc_after = { self.state.lock().await.process.clone() };
        if let Some(proc_after) = &proc_after {
            if !proc.as_ref().is_some_and(|p| Arc::ptr_eq(p, proc_after)) {
                // Set the stop flag first, so this exit is not read as a crash.
                {
                    let mut state = self.state.lock().await;
                    state.stop_requested = true;
                }
                proc_after.stop().await;
            }
        }
    }
}

#[cfg(test)]
#[path = "launch.test.rs"]
mod tests;

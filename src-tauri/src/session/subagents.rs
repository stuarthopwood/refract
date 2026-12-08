// Subagent tracking from OMP's per-call and `subagent_*` frames.
// A `task` end frame applies only real per-index statuses, since blanket overrides break async batches.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use serde_json::{json, Value};

use crate::omp::process::ReadyWaitStage;
use crate::omp::transcript::synthesis_labels::SynthesisLookup;

use super::agent::SessionAgent;

#[path = "subagents_heartbeat.rs"]
mod subagents_heartbeat;
use subagents_heartbeat::RecentStep;

#[path = "subagents_progress.rs"]
mod subagents_progress;
use subagents_progress::{
    apply_jobs, apply_progress_to_batch, apply_subagent_frame, emit_subagents_update,
    queue_patch_ops, subscribe_to_subagent_frames, summaries_to_value,
};
pub(in crate::session) use subagents_progress::{notify_agents_aggregate, SUMMARIES_COALESCE_MS};

#[path = "subagents_synthesis_hook.rs"]
mod subagents_synthesis_hook;
use subagents_synthesis_hook::SynthesisState;

#[path = "subagents_persona.rs"]
mod subagents_persona;
use subagents_persona::EntryPersona;

#[path = "subagents_retention.rs"]
mod subagents_retention;
pub(super) use subagents_retention::subagent_count;
use subagents_retention::{
    drop_unavailable, note_message_start, prune_for_new_turn, stamp_new_entry,
};

#[cfg(test)]
#[path = "subagents_test_support.rs"]
pub(crate) mod test_support;

const NAME_OR_TASK_MAX_CHARS: usize = 60;
/// Task-summary budget, separate from `NAME_OR_TASK_MAX_CHARS` (#700/#701).
const TASK_SUMMARY_MAX_CHARS: usize = 100;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum SummaryStatus {
    Running,
    Finished,
    Failed,
    /// Split from `Failed`: a cancelled subagent did nothing wrong (#563).
    Cancelled,
    Exited,
}

impl SummaryStatus {
    fn as_wire(self) -> &'static str {
        match self {
            Self::Running => "running",
            Self::Finished => "finished",
            Self::Failed => "failed",
            Self::Cancelled => "cancelled",
            Self::Exited => "exited",
        }
    }
}

#[derive(Debug, Clone)]
pub(super) struct SummaryEntry {
    id: String,
    tool_call_id: String,
    spec_index: u32,
    name_or_task: String,
    /// Subagent's given `name`; `None` falls back to `nameOrTask` on the card.
    name: Option<String>,
    /// One-line summary for the Agents card, independent of `name`.
    task_summary: Option<String>,
    status: SummaryStatus,
    started_at: i64,
    duration_ms: Option<i64>,
    /// #712: OMP reported `detached: true` (an async background job).
    background: bool,
    /// Synthesised role label, at most 40 characters; `None` until the side call lands (#1925).
    role: Option<String>,
    /// Synthesised goal of the whole `task()` call, repeated on each of its agents (#1925).
    overall_goal: Option<String>,
    /// Synthesised title of the whole Stage, from its agents' own tasks and never the shared context.
    stage_title: Option<String>,
    /// Synthesised one- or two-line summary of this agent: from its brief, replaced by one from its result.
    card_summary: Option<String>,
    /// Paths this agent wrote or edited, first-seen order; live only, never replayed (#1925).
    files_touched: Vec<String>,
    /// Latest heartbeat steps, newest last (#1925).
    recent_steps: Vec<RecentStep>,
    /// The owning assistant message id, the key the transcript groups a Stage by; the call id
    /// stands in when no assistant message was seen (#1085).
    stage_key: String,
    /// Which turn (`State::turn`) created this agent; never serialized (#1085).
    turn: u32,
    /// The persona shown for this agent, when personas are on and its name gave one (#2675).
    persona: Option<EntryPersona>,
}

/// Subagent runtime state held inside `AgentState`, reached via `with_subagents_state`.
#[derive(Default)]
pub(super) struct State {
    /// Keyed by `(tool_call_id, spec_index)`; the public `id` gets a suffix on duplicate names.
    summaries: Vec<SummaryEntry>,
    /// Live stream rows per summary id.
    streams: HashMap<String, Vec<Value>>,
    /// Row ids per stream so the "already rendered?" check is O(1), not a vec scan.
    stream_ids: HashMap<String, HashSet<String>>,
    /// `None` = panel closed, so no `subagent:patch` is forwarded.
    visible_id: Option<String>,
    /// Coalesced patch ops for the visible subagent since the last flush.
    pending_patch_ops: Vec<Value>,
    patch_timer_pending: bool,
    /// Heartbeat-only changes since the last `subagents:update`; flushed by one timer per window (#1925).
    summaries_dirty: bool,
    summaries_timer_pending: bool,
    /// Executor, cache and per-call dedupe for the `tiny` labelling of each `task()` call (#1925).
    synthesis: SynthesisState,
    /// Id of the latest assistant message, stamped on agents created while it runs (#1085).
    current_message_id: String,
    /// Bumped at each `agent_start`; separates this turn's agents from retained earlier ones (#1085).
    turn: u32,
}

impl State {
    /// Whether any subagent of this Session is still running, so it is not idle.
    pub(super) fn has_running(&self) -> bool {
        self.summaries
            .iter()
            .any(|entry| entry.status == SummaryStatus::Running)
    }
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub(super) async fn on_frame(agent: &SessionAgent, frame_type: &str, frame: &Value) {
    match frame_type {
        "agent_start" => prune_for_new_turn(agent).await,
        "message_start" => {
            agent
                .with_subagents_state(|s| note_message_start(s, frame))
                .await
        }
        "tool_execution_start" => {
            if frame.get("toolName").and_then(Value::as_str) == Some("task") {
                let tool_call_id = frame
                    .get("toolCallId")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let args = frame.get("args").cloned().unwrap_or(Value::Null);
                handle_task_start(agent, &tool_call_id, &args).await;
            }
        }
        "tool_execution_update"
            if frame.get("toolName").and_then(Value::as_str) == Some("task") =>
        {
            let tool_call_id = frame
                .get("toolCallId")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            if let Some(progress) = frame
                .get("partialResult")
                .and_then(|p| p.get("details"))
                .and_then(|d| d.get("progress"))
                .and_then(Value::as_array)
            {
                apply_progress_to_batch(agent, &tool_call_id, progress, false).await;
            }
        }
        // Only real per-index statuses apply here; a background batch is still running.
        "tool_execution_end" => {
            let tool_call_id = frame
                .get("toolCallId")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            if frame.get("toolName").and_then(Value::as_str) == Some("task") {
                if let Some(progress) = frame
                    .get("result")
                    .and_then(|r| r.get("details"))
                    .and_then(|d| d.get("progress"))
                    .and_then(Value::as_array)
                {
                    apply_progress_to_batch(agent, &tool_call_id, progress, true).await;
                }
            }
            // The `wait` tool's end frame also carries completions, so check every end frame.
            if let Some(jobs) = frame
                .get("result")
                .and_then(|r| r.get("details"))
                .and_then(|d| d.get("jobs"))
                .and_then(Value::as_array)
            {
                apply_jobs(agent, jobs).await;
            }
        }
        "subagent_lifecycle" | "subagent_progress" => {
            if let Some(payload) = frame.get("payload") {
                apply_subagent_frame(agent, frame_type, payload).await;
            }
        }
        _ => {}
    }
    // The transcript holds the result by now; a background agent's result arrives later, on `message_end`.
    if matches!(
        frame_type,
        "tool_execution_end" | "subagent_lifecycle" | "message_end"
    ) {
        subagents_synthesis_hook::on_settled(agent, frame_type).await;
    }
}

/// Settles `Running` summaries on exit: `Cancelled` for a requested stop, else `Exited`.
pub(super) async fn on_exit(
    agent: &SessionAgent,
    _code: Option<i32>,
    requested: bool,
    stop_requested: bool,
) {
    let target = if requested && stop_requested {
        SummaryStatus::Cancelled
    } else {
        SummaryStatus::Exited
    };
    settle_running_subagents(
        agent,
        target,
        "No live output: this subagent was still running when the agent process stopped.",
    )
    .await;
}

pub(super) async fn on_start_progress(
    _agent: &SessionAgent,
    _stage: ReadyWaitStage,
    _elapsed_ms: u64,
) {
    // No-op: the start-progress banner belongs to `session::start_queue`.
}

/// Settles `Running` summaries to `target_status`, queueing a patch so an open panel sees it.
async fn settle_running_subagents(
    agent: &SessionAgent,
    target_status: SummaryStatus,
    notice_text: &str,
) {
    let manager = agent.tool_manager();
    let (summaries_value, visible_ops) = agent
        .with_subagents_state(|s| {
            let mut changed = false;
            let mut settled_ids = Vec::new();
            for entry in &mut s.summaries {
                if entry.status == SummaryStatus::Running {
                    entry.status = target_status;
                    changed = true;
                    settled_ids.push(entry.id.clone());
                }
            }
            subagents_persona::release_settled(manager.as_deref(), &mut s.summaries);
            let mut visible_ops = Vec::new();
            for id in settled_ids {
                let is_empty = s
                    .streams
                    .get(&id)
                    .map(|rows| rows.is_empty())
                    .unwrap_or(true);
                if is_empty {
                    let notice = json!({
                        "kind": "notice",
                        "id": format!("{id}{}", subagents_retention::NO_OUTPUT_NOTICE_SUFFIX),
                        "level": "info",
                        "text": notice_text,
                    });
                    s.streams.insert(id.clone(), vec![notice.clone()]);
                    s.stream_ids.insert(id.clone(), HashSet::new());
                    if s.visible_id.as_deref() == Some(id.as_str()) {
                        visible_ops.push(json!({ "op": "upsert", "item": notice }));
                    }
                }
            }
            (
                changed.then(|| summaries_to_value(&s.summaries)),
                visible_ops,
            )
        })
        .await;
    if !visible_ops.is_empty() {
        queue_patch_ops(agent, visible_ops).await;
    }
    if let Some(value) = summaries_value {
        emit_subagents_update(agent, value).await;
        super::readout::schedule_readout_update(agent).await;
    }
}

/// Launch hook: a new process can't confirm a `Running` summary and has no output for it, so such
/// agents leave the list at once instead of lingering as "exited" (#1085). The aggregate is pushed
/// even when nothing dropped, so a freshly attached Session's retained agents reach the Agents
/// panel without waiting for a frame (#490).
pub(super) async fn on_attach_reconcile(agent: &SessionAgent) {
    drop_unavailable(agent).await;
    subscribe_to_subagent_frames(agent).await;
    notify_agents_aggregate(agent);
}

/// Launch hook: hands the Session's synthesis cache to its transcript before history merges in, so
/// replayed cards carry their labels (ADR 0013 Q4).
pub(super) async fn attach_synthesis_labels(agent: &SessionAgent) {
    subagents_synthesis_hook::attach_to_transcript(agent).await;
}

/// The Session's synthesis cache as a read-only label source, for history shown without a live transcript.
pub(crate) async fn synthesis_lookup(agent: &SessionAgent) -> Option<Arc<dyn SynthesisLookup>> {
    subagents_synthesis_hook::lookup(agent).await
}

/// Session delete hook: stops the synthesis cache writing, before its folder is removed.
pub(crate) async fn discard_synthesis_cache(agent: &SessionAgent) {
    subagents_synthesis_hook::discard_cache(agent).await;
}

/// Conversation hook: clears the previous Conversation's subagents (#577).
pub(super) async fn on_conversation_reset(agent: &SessionAgent) {
    let manager = agent.tool_manager();
    let had_any = agent
        .with_subagents_state(|s| {
            let had = !s.summaries.is_empty();
            subagents_persona::release_all(manager.as_deref(), &mut s.summaries);
            s.summaries.clear();
            s.streams.clear();
            s.stream_ids.clear();
            s.visible_id = None;
            s.current_message_id.clear();
            s.pending_patch_ops.clear();
            had
        })
        .await;
    if had_any {
        emit_subagents_update(agent, Value::Array(Vec::new())).await;
    }
    super::readout::schedule_readout_update(agent).await;
    subscribe_to_subagent_frames(agent).await;
}

/// Frees the persona names this Session holds: its agent was stopped, paused, archived or
/// deleted, or the app is quitting (#2675).
pub(super) async fn release_personas(agent: &SessionAgent) {
    subagents_persona::release_session(agent).await;
}

/// Selects which subagent's live stream is forwarded as `subagent:patch`.
pub async fn set_visible(agent: &SessionAgent, subagent_id: Option<String>) {
    agent
        .with_subagents_state(|s| {
            s.visible_id = subagent_id;
            s.pending_patch_ops.clear();
        })
        .await;
}

/// Full current stream for one subagent, or `None` when the id is unknown (`not-found`).
pub async fn snapshot(agent: &SessionAgent, subagent_id: &str) -> Option<Vec<Value>> {
    agent
        .with_subagents_state(|s| {
            if !s.summaries.iter().any(|e| e.id == subagent_id) {
                return None;
            }
            Some(s.streams.get(subagent_id).cloned().unwrap_or_default())
        })
        .await
}

/// Live `SubagentSummary[]` for conversation snapshots, so a switch/resume shows running agents.
pub async fn current_summaries_value(agent: &SessionAgent) -> Value {
    agent
        .with_subagents_state(|s| summaries_to_value(&s.summaries))
        .await
}

/// `args.tasks[]` entries, read defensively.
fn read_task_specs(args: &Value) -> Vec<Value> {
    args.get("tasks")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter(|t| t.is_object()).cloned().collect())
        .unwrap_or_default()
}

fn subagent_name_or_task(spec: &Value) -> String {
    if let Some(name) = spec.get("name").and_then(Value::as_str) {
        if !name.is_empty() {
            return name.to_string();
        }
    }
    let task = spec.get("task").and_then(Value::as_str).unwrap_or("");
    if task.is_empty() {
        return "Subagent".to_string();
    }
    let chars: Vec<char> = task.chars().collect();
    if chars.len() > NAME_OR_TASK_MAX_CHARS {
        let truncated: String = chars[..NAME_OR_TASK_MAX_CHARS].iter().collect();
        format!("{truncated}...")
    } else {
        task.to_string()
    }
}

/// Subagent's given `name`; `None` when empty or absent.
fn subagent_name(spec: &Value) -> Option<String> {
    spec.get("name")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// One-line task summary: first sentence, capped at 100 chars. `None` when empty.
fn subagent_task_summary(spec: &Value) -> Option<String> {
    let raw = spec.get("task").and_then(Value::as_str).unwrap_or("");
    let collapsed = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    let without_heading = if collapsed.starts_with('#') {
        collapsed.trim_start_matches('#').trim_start()
    } else {
        collapsed.as_str()
    };
    if without_heading.is_empty() {
        return None;
    }
    let mut sentence_end = None;
    for (i, c) in without_heading.char_indices() {
        if c != '.' && c != '!' && c != '?' {
            continue;
        }
        let after = i + c.len_utf8();
        if without_heading[after..]
            .chars()
            .next()
            .is_none_or(char::is_whitespace)
        {
            sentence_end = Some(after);
            break;
        }
    }
    let sentence = sentence_end
        .map_or(without_heading, |end| &without_heading[..end])
        .trim();
    if sentence.is_empty() {
        return None;
    }
    let char_count = sentence.chars().count();
    if char_count > TASK_SUMMARY_MAX_CHARS {
        let keep = TASK_SUMMARY_MAX_CHARS.saturating_sub(3);
        let byte_end = sentence
            .char_indices()
            .nth(keep)
            .map_or(sentence.len(), |(i, _)| i);
        let truncated = sentence[..byte_end].trim_end();
        Some(format!("{truncated}..."))
    } else {
        Some(sentence.to_string())
    }
}

/// `tool_execution_start` for `task`: creates one `SubagentSummary` per spec.
async fn handle_task_start(agent: &SessionAgent, tool_call_id: &str, args: &Value) {
    let specs = read_task_specs(args);
    if specs.is_empty() {
        return;
    }
    let started_at = now_ms();
    let base_ids: Vec<String> = specs
        .iter()
        .map(|spec| format!("{tool_call_id}:{}", subagent_name_or_task(spec)))
        .collect();
    let mut base_id_counts: HashMap<&str, u32> = HashMap::new();
    for base_id in &base_ids {
        *base_id_counts.entry(base_id.as_str()).or_insert(0) += 1;
    }
    let mut occurrence_index: HashMap<&str, u32> = HashMap::new();
    let mut personas = subagents_persona::resolve(agent, args, &specs).await;
    let mut created = Vec::with_capacity(specs.len());
    for (index, spec) in specs.iter().enumerate() {
        let base_id = base_ids[index].as_str();
        let occurrence = *occurrence_index.get(base_id).unwrap_or(&0);
        occurrence_index.insert(base_id, occurrence + 1);
        let id = if *base_id_counts.get(base_id).unwrap_or(&0) > 1 {
            format!("{base_id}:{occurrence}")
        } else {
            base_id.to_string()
        };
        created.push(SummaryEntry {
            id,
            tool_call_id: tool_call_id.to_string(),
            stage_key: String::new(),
            turn: 0,
            spec_index: index as u32,
            name_or_task: subagent_name_or_task(spec),
            name: subagent_name(spec),
            task_summary: subagent_task_summary(spec),
            status: SummaryStatus::Running,
            started_at,
            duration_ms: None,
            background: false,
            role: None,
            overall_goal: None,
            stage_title: None,
            card_summary: None,
            files_touched: Vec::new(),
            recent_steps: Vec::new(),
            persona: personas[index].take(),
        });
    }

    let summaries_value = agent
        .with_subagents_state(|s| {
            for entry in &mut created {
                stamp_new_entry(s, entry);
                s.streams.entry(entry.id.clone()).or_default();
                s.stream_ids.entry(entry.id.clone()).or_default();
            }
            s.summaries.extend(created);
            summaries_to_value(&s.summaries)
        })
        .await;
    emit_subagents_update(agent, summaries_value).await;
    super::readout::schedule_readout_update(agent).await;
    subagents_synthesis_hook::on_task_start(agent, tool_call_id, args).await;
}

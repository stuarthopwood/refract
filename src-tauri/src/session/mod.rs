// Rust port of the session agent and manager. Module layout is documented in `agent/mod.rs`.

pub mod advisor;
pub mod agent;
mod ai_credits;
<<<<<<< HEAD
pub mod auto_handoff;
pub mod auto_handoff_run;
=======
mod avatar_tap;
>>>>>>> c78920a (feat(avatar): Session tap follows a Personal Agent's status and text-free frames (#2512, T325))
pub(crate) mod checklist_source;
pub mod cleanup;
pub(crate) mod conversation_tree;
pub(crate) mod github_writes;
pub mod goal;
mod handoff_note;
pub mod health;
pub mod idle_reaper;
pub mod last_user_message;
pub mod manager;
pub(crate) mod manager_personas;
pub mod model;
pub mod pending_selection;
pub mod prewalk;
pub mod readout;
mod readout_head_watch;
pub mod saved_history;
pub mod saved_history_cache;
pub mod side_chat;
pub mod start_queue;
pub mod subagents;
pub mod subagents_synthesis;
pub mod subagents_synthesis_cache;
pub mod termination;
pub mod thinking_level;
pub mod token_guard;
mod usage_nudge;
pub mod working_mode;

pub use agent::{AgentError, RewindOutcome, SessionAgent, SessionStatus};
pub use manager::SessionManager;

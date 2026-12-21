// Persistent stores: atomic JSON, registry and settings.

pub mod approval_mode;
pub mod atomic_json;
#[cfg(test)]
pub(crate) mod character_fixtures;
pub(crate) mod character_import;
pub mod character_packs;
pub mod chat_width;
pub mod handoff_notes;
pub mod holiday_touches;
pub mod import;
pub mod last_commands;
pub mod list_cache;
pub mod profile_cache;
pub mod quarantine_prune;
pub mod registry;
pub mod registry_error;
pub mod session_kind;
pub mod session_tree;
pub mod settings;
pub mod theme_files;
pub mod theme_id;
pub mod tmp_sweep;
pub mod voice_turns;

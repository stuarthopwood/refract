// Refract's own usage database, fed from OMP's session files and Copilot CLI's session events.

pub mod budget;
pub mod copilot_cli;
pub mod credits;
pub mod error_category;
mod fingerprint;
pub mod frustration;
pub mod ingest;
pub mod paths;
pub mod project_label;
pub mod queries;
pub mod queries_errors;
mod queries_session;
pub mod queries_summary;
pub mod queries_tables;
mod relabel;
pub mod rollup;
pub mod scan;
pub mod schema;
pub mod service;
pub mod timeutil;
pub mod voice_metadata;
pub mod voice_prices;
pub mod voice_queries;
pub mod voice_recorder;

pub use service::{
    open_reader, shared, shared_or_init, ProjectsProvider, StatusEmit, UsageService, UsageStatus,
};

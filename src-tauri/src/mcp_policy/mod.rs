// Per-Project MCP policy (#2155): turns an enabled and instructions policy into the worktree's
// `.omp/mcp.json`, which omp merges over the user's servers. The user's own files are never written.

pub mod apply;
pub mod exclude;
pub mod launch_hook;
pub mod model;
pub mod ownership;
pub mod render;
pub mod rows;
pub mod tool_counts;
pub mod user_servers;

pub use apply::{apply, cleanup, Outcome};
pub use launch_hook::apply_for_launch;
pub use model::{effective, McpPolicy, ServerPolicy};
pub use ownership::Target;
pub use user_servers::UserServers;

/// The file Refract writes, relative to a worktree.
pub const POLICY_FILE: &str = ".omp/mcp.json";

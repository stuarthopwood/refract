// Director mode: the limit is the tool list `omp` is launched with, because omp has
// no tool toggle in rpc-ui and a prompt or an approval rule is not a limit. Every name here is an
// omp 19.4.1 built-in. An allow-list rather than a deny-list, so a tool omp adds
// later that can change files stays out until someone adds it here.

/// What a launch may use. A Manager (#2673) has its own variant so a Session row, not a mode switch,
/// picks it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum ToolProfile {
    #[default]
    Standard,
    Director {
        strict: bool,
    },
    /// A Director's child: the non-strict Director list, so it delegates to its own Staff.
    Manager,
}

impl ToolProfile {
    /// Whether the launch hides the developer's MCP tools unless they opted in: `--tools` cannot
    /// limit those, so the launch also writes a deny overlay.
    pub fn limits_mcp(self) -> bool {
        matches!(self, ToolProfile::Director { .. } | ToolProfile::Manager)
    }
}

/// Reads, searches, delegation and the todo list; nothing that writes a file or runs a command.
const DIRECTOR_TOOLS: [&str; 9] = [
    "read",
    "grep",
    "glob",
    "find",
    "ast_grep",
    "web_search",
    "task",
    "wait",
    "todo",
];

/// Strict: no read tool, so the Director sees only what its Staff report.
const STRICT_TOOLS: [&str; 3] = ["task", "wait", "todo"];

/// The `--tools` list for a profile; `None` means the launch passes no `--tools` at all.
pub fn allow_list(profile: ToolProfile) -> Option<Vec<&'static str>> {
    match profile {
        ToolProfile::Standard => None,
        ToolProfile::Director { strict: false } | ToolProfile::Manager => {
            Some(DIRECTOR_TOOLS.to_vec())
        }
        ToolProfile::Director { strict: true } => Some(STRICT_TOOLS.to_vec()),
    }
}

#[cfg(test)]
#[path = "director_tools.test.rs"]
mod tests;

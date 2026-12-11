//! Shell-free git wrappers and worktree operations.

// `git::git` is intentional; clippy::module_inception would otherwise flag it.
pub mod changes_diff;
pub mod changes_discard;
pub mod changes_parse;
pub mod changes_score;
pub mod changes_status;
pub mod commit_message_index;
pub mod commit_message_parse;
pub mod commit_message_secrets;
pub mod diff_stat;
#[allow(clippy::module_inception)]
pub mod git;
pub mod git_stream;
pub mod head_commit;
pub mod issue_branch;
pub mod pathspec;
pub mod pull_origin;
pub mod push;
pub mod remote;
pub mod repo_trust;
pub mod status;
pub mod sync_default;
#[cfg(test)]
pub(crate) mod test_support;
pub mod worktree_delete;
pub mod worktree_delete_check;
pub mod worktree_holders;
pub mod worktree_in_flight;
pub mod worktree_validity;
pub mod worktrees;
pub mod worktrees_leftover;
pub mod worktrees_leftover_check;
pub mod worktrees_root_cleanup;

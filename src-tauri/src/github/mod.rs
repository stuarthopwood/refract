// GitHub access through the user's own `gh` CLI (no stored token).

pub mod cli;
pub mod clone_destination;
pub mod copilot_plan;
pub mod gh;
pub mod gh_close;
pub mod gh_closed_branches;
mod gh_command;
pub mod gh_concurrent;
#[cfg(test)]
pub(crate) mod gh_fake;
pub mod gh_issue_list;
pub mod gh_issues;
pub mod gh_mutations;
pub mod gh_permission;
pub mod gh_pr_search_across;
pub mod gh_pull_requests;
pub mod gh_stack_state;
pub mod gh_viewer;
pub mod images;
pub mod item_ref;
pub mod pr_create;
pub mod pr_merged;
pub mod profile;
pub mod repo_clone;
pub mod repo_list;
pub mod repo_match;
pub mod repo_ref;
pub mod stack_merge;
pub mod stacks;

use super::*;

/// Built-ins of omp 19.4.1 that can change a file or run a command (FINDINGS item 68).
const MUTATING: [&str; 8] = [
    "edit", "write", "ast_edit", "bash", "eval", "debug", "lsp", "notebook",
];

#[test]
fn standard_profile_passes_no_tool_list() {
    assert_eq!(allow_list(ToolProfile::Standard), None);
}

#[test]
fn director_list_is_the_read_only_set() {
    assert_eq!(
        allow_list(ToolProfile::Director { strict: false }).unwrap(),
        [
            "read",
            "grep",
            "glob",
            "find",
            "ast_grep",
            "web_search",
            "task",
            "wait",
            "todo"
        ]
    );
}

#[test]
fn strict_list_is_task_wait_todo() {
    assert_eq!(
        allow_list(ToolProfile::Director { strict: true }).unwrap(),
        ["task", "wait", "todo"]
    );
}

#[test]
fn no_director_entry_can_change_a_file_or_run_a_command() {
    for strict in [false, true] {
        let list = allow_list(ToolProfile::Director { strict }).unwrap();
        for tool in list {
            assert!(
                !MUTATING.contains(&tool),
                "{tool} would let the Director change things"
            );
        }
    }
}

#[test]
fn strict_is_a_strict_subset_of_the_default_list() {
    let default = allow_list(ToolProfile::Director { strict: false }).unwrap();
    let strict = allow_list(ToolProfile::Director { strict: true }).unwrap();
    assert!(strict.len() < default.len());
    assert!(strict.iter().all(|tool| default.contains(tool)));
}

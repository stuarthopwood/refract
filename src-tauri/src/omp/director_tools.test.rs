use super::*;

/// Built-ins of omp 19.4.1 that can change a file or run a command.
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
            "wait"
        ]
    );
}

#[test]
fn strict_list_is_task_wait() {
    assert_eq!(
        allow_list(ToolProfile::Director { strict: true }).unwrap(),
        ["task", "wait"]
    );
}

#[test]
fn no_director_or_manager_list_carries_the_omp_todo() {
    for profile in [
        ToolProfile::Director { strict: false },
        ToolProfile::Director { strict: true },
        ToolProfile::Manager,
    ] {
        assert!(!allow_list(profile).unwrap().contains(&"todo"));
    }
}

#[test]
fn no_director_or_manager_entry_can_change_a_file_or_run_a_command() {
    let profiles = [
        ToolProfile::Director { strict: false },
        ToolProfile::Director { strict: true },
        ToolProfile::Manager,
    ];
    for profile in profiles {
        for tool in allow_list(profile).unwrap() {
            assert!(
                !MUTATING.contains(&tool),
                "{tool} would let a {profile:?} change things"
            );
        }
    }
}

#[test]
fn manager_gets_the_non_strict_director_list_so_it_can_delegate_to_staff() {
    let manager = allow_list(ToolProfile::Manager).unwrap();
    assert_eq!(
        manager,
        allow_list(ToolProfile::Director { strict: false }).unwrap()
    );
    assert!(manager.contains(&"task") && manager.contains(&"wait"));
}

#[test]
fn only_director_and_manager_profiles_hide_the_developers_mcp_tools() {
    assert!(!ToolProfile::Standard.limits_mcp());
    assert!(ToolProfile::Director { strict: true }.limits_mcp());
    assert!(ToolProfile::Manager.limits_mcp());
}

#[test]
fn strict_is_a_strict_subset_of_the_default_list() {
    let default = allow_list(ToolProfile::Director { strict: false }).unwrap();
    let strict = allow_list(ToolProfile::Director { strict: true }).unwrap();
    assert!(strict.len() < default.len());
    assert!(strict.iter().all(|tool| default.contains(tool)));
}

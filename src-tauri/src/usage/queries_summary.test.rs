use super::*;
use crate::usage::error_category::ErrorCategory;
use crate::usage::rollup::{record_tool_call, record_tool_result, ToolCallRow};
use crate::usage::schema;

const NOW: i64 = 1_790_000_000_000;

fn ctx() -> QueryCtx {
    QueryCtx {
        now_ms: NOW,
        tz_offset_minutes: 0,
    }
}

fn scratch_db() -> Connection {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = crate::test_scratch::path(format!(
        "refract-usage-summary-{}-{nanos}",
        std::process::id()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    schema::open_db(&dir.join("usage.db")).unwrap()
}

/// One failed, one successful and one running call.
fn error_success_running() -> Connection {
    let conn = scratch_db();
    for id in ["failed", "ok", "pending"] {
        let row = ToolCallRow {
            tool_call_id: id,
            entry_id: "e",
            ts: NOW - 60_000,
            tool: "bash",
            cost_usd: 0.0,
            project_id: "proj",
            model: "m1",
            reasoning: "",
            agent_type: "main",
        };
        assert!(record_tool_call(&conn, "file", &row).unwrap());
    }
    record_tool_result(
        &conn,
        "file",
        "failed",
        Some(ErrorCategory::Other),
        4,
        false,
    )
    .unwrap();
    record_tool_result(&conn, "file", "ok", None, 4, false).unwrap();
    conn
}

fn assert_half_of_two_resolved(s: &Summary) {
    assert_eq!(s.tool_calls, 3);
    assert_eq!(s.tool_resolved, 2);
    assert!((s.tool_error_rate - 0.5).abs() < 1e-9);
}

#[test]
fn the_error_rate_ignores_a_running_call_on_the_rollup_path() {
    let conn = error_success_running();
    let f = Filters {
        range: "7d".into(),
        ..Filters::default()
    };
    assert!(!f.needs_tool_calls());

    assert_half_of_two_resolved(&summary(&conn, &f, &ctx()).unwrap());
}

#[test]
fn the_error_rate_ignores_a_running_call_on_the_per_call_path() {
    let conn = error_success_running();
    let f = Filters {
        range: "7d".into(),
        model: Some("m1".into()),
        ..Filters::default()
    };
    assert!(f.needs_tool_calls());

    assert_half_of_two_resolved(&summary(&conn, &f, &ctx()).unwrap());
}

#[test]
fn a_window_with_only_running_calls_has_a_zero_rate_not_a_division_error() {
    let conn = scratch_db();
    let row = ToolCallRow {
        tool_call_id: "pending",
        entry_id: "e",
        ts: NOW - 60_000,
        tool: "bash",
        cost_usd: 0.0,
        project_id: "proj",
        model: "m1",
        reasoning: "",
        agent_type: "main",
    };
    record_tool_call(&conn, "file", &row).unwrap();
    let f = Filters {
        range: "7d".into(),
        ..Filters::default()
    };

    let s = summary(&conn, &f, &ctx()).unwrap();

    assert_eq!((s.tool_calls, s.tool_resolved), (1, 0));
    assert_eq!(s.tool_error_rate, 0.0);
}

fn tool_row<'a>(id: &'a str, tool: &'a str, model: &'a str) -> ToolCallRow<'a> {
    ToolCallRow {
        tool_call_id: id,
        entry_id: "e",
        ts: NOW - 60_000,
        tool,
        cost_usd: 0.0,
        project_id: "proj",
        model,
        reasoning: "",
        agent_type: "main",
    }
}

/// Refract calls: one repaired, one failed, one running, plus a failing built-in tool and a
/// look-alike name that only contains `refract` (`_` must not act as a LIKE wildcard).
fn mixed_refract_and_builtin() -> Connection {
    let conn = scratch_db();
    for (id, tool, model) in [
        ("fixed", "refract_open_panel", "m1"),
        ("failed", "refract_open_panel", "m1"),
        ("running", "refract_list_panels", "m1"),
        ("builtin", "bash", "m1"),
        ("lookalike", "refractXopen", "m1"),
        ("other-model", "refract_open_panel", "m2"),
    ] {
        assert!(record_tool_call(&conn, "file", &tool_row(id, tool, model)).unwrap());
    }
    record_tool_result(&conn, "file", "fixed", None, 4, true).unwrap();
    record_tool_result(
        &conn,
        "file",
        "failed",
        Some(ErrorCategory::Other),
        4,
        false,
    )
    .unwrap();
    record_tool_result(
        &conn,
        "file",
        "builtin",
        Some(ErrorCategory::Other),
        4,
        false,
    )
    .unwrap();
    record_tool_result(
        &conn,
        "file",
        "lookalike",
        Some(ErrorCategory::Other),
        4,
        false,
    )
    .unwrap();
    record_tool_result(&conn, "file", "other-model", None, 4, true).unwrap();
    conn
}

fn refract_figures(s: &Summary) -> (i64, i64, i64) {
    (s.refract_resolved, s.refract_errors, s.refract_repaired)
}

#[test]
fn refract_totals_count_only_refract_tools_on_the_rollup_path() {
    let conn = mixed_refract_and_builtin();
    let f = Filters {
        range: "7d".into(),
        ..Filters::default()
    };
    assert!(!f.needs_tool_calls());

    let s = summary(&conn, &f, &ctx()).unwrap();

    // Resolved: fixed, failed, other-model; errors: failed; repaired: fixed, other-model.
    assert_eq!(refract_figures(&s), (3, 1, 2));
    assert_eq!(s.tool_calls, 6);
}

#[test]
fn refract_totals_honour_every_filter_on_the_per_call_path() {
    let conn = mixed_refract_and_builtin();
    let f = Filters {
        range: "7d".into(),
        model: Some("m1".into()),
        ..Filters::default()
    };
    assert!(f.needs_tool_calls());

    let s = summary(&conn, &f, &ctx()).unwrap();

    assert_eq!(refract_figures(&s), (2, 1, 1));
}

#[test]
fn a_window_with_no_refract_calls_has_zero_refract_totals() {
    let conn = error_success_running();
    let f = Filters {
        range: "7d".into(),
        ..Filters::default()
    };

    let s = summary(&conn, &f, &ctx()).unwrap();

    assert_eq!(refract_figures(&s), (0, 0, 0));
}

#[test]
fn the_refract_tool_pattern_agrees_with_the_tool_prefix() {
    let stem = crate::agent_tools::TOOL_PREFIX.trim_end_matches('_');
    assert_eq!(REFRACT_TOOLS, format!("tool LIKE '{stem}\\_%' ESCAPE '\\'"));
}

const DAY: i64 = 86_400_000;

fn call_ago(conn: &Connection, id: &str, ago: i64) {
    let row = ToolCallRow {
        tool_call_id: id,
        entry_id: "e",
        ts: NOW - ago,
        tool: "bash",
        cost_usd: 0.0,
        project_id: "proj",
        model: "m1",
        reasoning: "",
        agent_type: "main",
    };
    assert!(record_tool_call(conn, "file", &row).unwrap());
}

fn filters(range: &str) -> Filters {
    Filters {
        range: range.into(),
        ..Filters::default()
    }
}

#[test]
fn the_previous_window_counts_only_the_equal_length_interval_before_a_named_range() {
    let conn = scratch_db();
    call_ago(&conn, "now", 60_000);
    call_ago(&conn, "prior-a", 8 * DAY);
    call_ago(&conn, "prior-b", 13 * DAY);
    call_ago(&conn, "older", 20 * DAY);

    let current = summary(&conn, &filters("7d"), &ctx()).unwrap();
    let previous = previous_summary(&conn, &filters("7d"), &ctx())
        .unwrap()
        .expect("a 7d range has a prior window");

    assert_eq!(current.tool_calls, 1);
    assert_eq!(previous.tool_calls, 2);
}

#[test]
fn a_call_on_the_boundary_belongs_to_one_window_only() {
    let conn = scratch_db();
    call_ago(&conn, "edge", 7 * DAY);

    let current = summary(&conn, &filters("7d"), &ctx()).unwrap();
    let previous = previous_summary(&conn, &filters("7d"), &ctx())
        .unwrap()
        .unwrap();

    assert_eq!(current.tool_calls + previous.tool_calls, 1);
}

#[test]
fn a_closed_custom_range_shifts_back_by_its_own_length() {
    let prior = previous_window(
        &Filters {
            range: "custom".into(),
            from: Some(10_000),
            to: Some(12_000),
            ..Filters::default()
        },
        &ctx(),
    )
    .unwrap()
    .expect("a closed custom range has a prior window");

    assert_eq!((prior.from, prior.to), (Some(7_999), Some(9_999)));
}

#[test]
fn ranges_with_no_prior_window_return_none() {
    let conn = scratch_db();
    let open_start = Filters {
        range: "custom".into(),
        to: Some(NOW),
        ..Filters::default()
    };
    let open_end = Filters {
        range: "custom".into(),
        from: Some(NOW - DAY),
        ..Filters::default()
    };

    for f in [filters("all"), open_start, open_end] {
        assert!(previous_summary(&conn, &f, &ctx()).unwrap().is_none());
    }
}

#[test]
fn an_invalid_range_is_an_error_not_a_missing_window() {
    let conn = scratch_db();

    assert!(previous_summary(&conn, &filters("forever"), &ctx()).is_err());
}

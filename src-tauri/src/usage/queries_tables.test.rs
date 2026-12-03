use super::*;
use crate::usage::rollup::{record_message, MessageRow};
use crate::usage::schema;
use crate::usage::timeutil::DAY_MS;

const NOW: i64 = 1_790_000_000_000;

fn ctx() -> QueryCtx {
    QueryCtx {
        now_ms: NOW,
        tz_offset_minutes: 0,
    }
}

fn filters(range: &str) -> Filters {
    Filters {
        range: range.into(),
        ..Filters::default()
    }
}

fn scratch_db() -> Connection {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = crate::test_scratch::path(format!(
        "refract-usage-tables-{}-{nanos}",
        std::process::id()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    schema::open_db(&dir.join("usage.db")).unwrap()
}

fn record(
    conn: &Connection,
    id: &str,
    agent: &str,
    project: &str,
    model: &str,
    cost: f64,
    ago: i64,
) {
    let row = MessageRow {
        entry_id: id.into(),
        ts: NOW - ago,
        session_id: "s".into(),
        provider: "github-copilot".into(),
        model: model.into(),
        agent_type: agent.into(),
        project_id: project.into(),
        total_tokens: 100,
        cost_total: cost,
        credits: Some(cost * 100.0),
        ..MessageRow::default()
    };
    assert!(record_message(conn, "file", &row).unwrap());
}

fn seeded() -> Connection {
    let conn = scratch_db();
    record(&conn, "m1", "main", "proj", "m1", 4.0, 60_000);
    record(&conn, "m2", "main", "proj", "m1", 2.0, 60_000);
    record(&conn, "s1", "subagent", "proj", "m2", 1.5, 60_000);
    record(&conn, "a1", "advisor", "other", "m1", 0.5, 60_000);
    record(&conn, "old", "subagent", "proj", "m1", 9.0, 20 * DAY_MS);
    conn
}

/// (label, usd, calls) per row, in the order returned.
fn shape(rows: &[BreakdownRow]) -> Vec<(&str, f64, i64)> {
    rows.iter()
        .map(|r| (r.label.as_str(), r.usd, r.calls))
        .collect()
}

#[test]
fn the_agent_breakdown_has_one_row_each_for_main_sub_agents_and_advisor() {
    let rows = breakdown(&seeded(), &filters("7d"), BreakdownBy::Agent, &ctx()).unwrap();

    assert_eq!(
        shape(&rows),
        vec![
            ("Main", 6.0, 2),
            ("Sub-agents", 1.5, 1),
            ("Advisor", 0.5, 1)
        ]
    );
    let ids: Vec<_> = rows.iter().map(|r| r.id.as_deref().unwrap()).collect();
    assert_eq!(ids, vec!["main", "subagent", "advisor"]);
    assert_eq!(rows[0].tokens, 200);
    assert!((rows[0].credits - 600.0).abs() < 1e-9);
}

#[test]
fn an_agent_kind_with_no_spend_still_gets_a_zero_row() {
    let conn = scratch_db();
    record(&conn, "m1", "main", "proj", "m1", 3.0, 60_000);

    let rows = breakdown(&conn, &filters("7d"), BreakdownBy::Agent, &ctx()).unwrap();

    assert_eq!(
        shape(&rows),
        vec![
            ("Main", 3.0, 1),
            ("Sub-agents", 0.0, 0),
            ("Advisor", 0.0, 0)
        ]
    );
}

#[test]
fn the_date_range_drops_spend_outside_it() {
    let rows = breakdown(&seeded(), &filters("all"), BreakdownBy::Agent, &ctx()).unwrap();

    assert_eq!(rows[1].usd, 10.5);
}

#[test]
fn project_model_and_reasoning_filters_narrow_the_split() {
    let conn = seeded();
    let project = Filters {
        project: Some("other".into()),
        ..filters("7d")
    };
    let model = Filters {
        model: Some("m2".into()),
        ..filters("7d")
    };
    let nothing = Filters {
        reasoning: Some("high".into()),
        ..filters("7d")
    };

    let by_project = breakdown(&conn, &project, BreakdownBy::Agent, &ctx()).unwrap();
    let by_model = breakdown(&conn, &model, BreakdownBy::Agent, &ctx()).unwrap();
    let by_reasoning = breakdown(&conn, &nothing, BreakdownBy::Agent, &ctx()).unwrap();

    assert_eq!(
        shape(&by_project),
        vec![
            ("Main", 0.0, 0),
            ("Sub-agents", 0.0, 0),
            ("Advisor", 0.5, 1)
        ]
    );
    assert_eq!(
        shape(&by_model),
        vec![
            ("Main", 0.0, 0),
            ("Sub-agents", 1.5, 1),
            ("Advisor", 0.0, 0)
        ]
    );
    assert!(by_reasoning.iter().all(|r| r.calls == 0));
}

#[test]
fn an_agent_type_filter_leaves_only_that_kind_with_spend() {
    let only_advisor = Filters {
        agent_type: Some("advisor".into()),
        ..filters("7d")
    };

    let rows = breakdown(&seeded(), &only_advisor, BreakdownBy::Agent, &ctx()).unwrap();

    assert_eq!(
        shape(&rows),
        vec![
            ("Main", 0.0, 0),
            ("Sub-agents", 0.0, 0),
            ("Advisor", 0.5, 1)
        ]
    );
}

#[test]
fn breakdown_by_parses_agent_and_rejects_unknown_values() {
    assert_eq!(BreakdownBy::parse("agent").unwrap(), BreakdownBy::Agent);
    assert!(BreakdownBy::parse("agents").is_err());
}

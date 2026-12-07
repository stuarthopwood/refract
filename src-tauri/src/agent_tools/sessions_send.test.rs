use super::*;
use crate::agent_tools::sessions_limit::MAX_SENDS;

fn row(id: &str, status: &str) -> Value {
    json!({ "id": id, "kind": "project", "status": status, "archivedAt": null })
}

fn code<T: std::fmt::Debug>(r: Result<T, ToolError>) -> String {
    r.unwrap_err().code
}

#[test]
fn arguments_must_be_non_empty_and_within_32_kb() {
    assert_eq!(
        code(parse_args(&json!({"id": "", "text": "hi"}))),
        INVALID_INPUT
    );
    assert_eq!(
        code(parse_args(&json!({"id": "a", "text": "  "}))),
        INVALID_INPUT
    );
    assert_eq!(code(parse_args(&json!({"id": "a"}))), INVALID_INPUT);
    let big = "x".repeat(MAX_TEXT_BYTES + 1);
    assert_eq!(
        code(parse_args(&json!({"id": "a", "text": big}))),
        INVALID_INPUT
    );
    assert_eq!(
        parse_args(&json!({"id": "a", "text": "hi"})).unwrap(),
        ("a", "hi")
    );
}

#[test]
fn unknown_target_is_not_found() {
    assert_eq!(
        code(check_target(&[row("a", "idle")], "me", "zzz", false)),
        NOT_FOUND
    );
}

#[test]
fn own_id_is_an_invalid_target() {
    let rows = [row("me", "idle")];
    assert_eq!(code(check_target(&rows, "me", "me", false)), INVALID_TARGET);
}

#[test]
fn stopped_target_is_refused_with_its_status() {
    let rows = [row("t", "stopped")];
    let err = check_target(&rows, "me", "t", false).unwrap_err();
    assert_eq!(err.code, SESSION_NOT_RUNNING);
    assert!(err.message.contains("stopped"));
}

#[test]
fn a_stopped_target_that_kept_its_pause_is_refused_as_stopped() {
    let paused = [
        json!({"id": "t", "kind": "project", "status": "stopped", "pause": "paused", "archivedAt": null}),
    ];
    let err = check_target(&paused, "me", "t", false).unwrap_err();
    assert_eq!(err.code, SESSION_NOT_RUNNING);
    assert!(err.message.contains("stopped"));
    assert!(!err.message.contains("paused"));
}

#[test]
fn archived_targets_are_refused_as_archived() {
    let archived = [json!({"id": "t", "kind": "project", "status": "idle", "archivedAt": "x"})];
    let err = check_target(&archived, "me", "t", false).unwrap_err();
    assert_eq!(err.code, SESSION_NOT_RUNNING);
    assert!(err.message.contains("archived"));
}

#[test]
fn a_status_the_tools_read_as_stopped_is_refused() {
    for status in ["starting", "weird"] {
        let err = check_target(&[row("t", status)], "me", "t", false).unwrap_err();
        assert_eq!(err.code, SESSION_NOT_RUNNING);
        assert!(err.message.contains("stopped"));
    }
    let no_status = [json!({"id": "t", "kind": "project", "archivedAt": null})];
    assert_eq!(
        code(check_target(&no_status, "me", "t", false)),
        SESSION_NOT_RUNNING
    );
}

#[test]
fn running_targets_pass_including_a_live_paused_one() {
    for status in ["idle", "working", "needs-you"] {
        assert!(check_target(&[row("t", status)], "me", "t", false).is_ok());
    }
    let paused = [
        json!({"id": "t", "kind": "project", "status": "idle", "pause": "paused", "archivedAt": null}),
    ];
    assert!(check_target(&paused, "me", "t", false).is_ok());
}

#[test]
fn checks_run_in_the_contract_order() {
    // Own id that is also stopped: invalid_target beats session_not_running.
    let rows = [row("me", "stopped")];
    assert_eq!(code(check_target(&rows, "me", "me", false)), INVALID_TARGET);
    // Unknown beats everything.
    assert_eq!(code(check_target(&rows, "me", "gone", false)), NOT_FOUND);
}

fn rows() -> Vec<Value> {
    vec![
        json!({"id": "me", "kind": "project", "name": "Alpha", "status": "working", "archivedAt": null}),
        json!({"id": "t", "kind": "project", "name": "Beta", "status": "idle", "archivedAt": null}),
        row("dead", "stopped"),
    ]
}

fn plan_with<'a>(
    args: &'a Value,
    rows: &'a [Value],
    limiter: &'a SendLimiter,
) -> Result<SendPlan<'a>, ToolError> {
    plan_send(args, rows, "me", limiter, Instant::now(), false)
}

fn used(limiter: &SendLimiter, to: &str, now: Instant) -> usize {
    // Probing takes every free slot, so each grant is handed straight back.
    let granted = (0..MAX_SENDS)
        .filter(|_| limiter.try_acquire("me", to, now).is_ok())
        .count();
    for _ in 0..granted {
        limiter.release("me", to, now);
    }
    MAX_SENDS - granted
}

#[test]
fn the_planner_checks_in_the_contract_order() {
    let limiter = SendLimiter::default();
    let rows = rows();
    let ok = json!({"id": "t", "text": "hi"});
    let now = Instant::now();
    for _ in 0..MAX_SENDS {
        std::mem::forget(plan_send(&ok, &rows, "me", &limiter, now, false).unwrap());
    }
    // The limit is spent for every target below, so only the check order decides each result.
    for to in ["gone", "me", "dead"] {
        for _ in 0..MAX_SENDS {
            limiter.try_acquire("me", to, now).unwrap();
        }
    }
    // Each failure beats every check after it.
    let cases = [
        (json!({"id": "t", "text": ""}), INVALID_INPUT),
        (json!({"id": "gone", "text": "hi"}), NOT_FOUND),
        (json!({"id": "me", "text": "hi"}), INVALID_TARGET),
        (json!({"id": "dead", "text": "hi"}), SESSION_NOT_RUNNING),
        (ok.clone(), RATE_LIMITED),
    ];
    for (args, expected) in cases {
        assert_eq!(
            code(plan_send(&args, &rows, "me", &limiter, now, false)),
            expected
        );
    }
}

#[test]
fn a_refused_plan_takes_no_slot() {
    let limiter = SendLimiter::default();
    let rows = rows();
    let now = Instant::now();
    for args in [
        json!({"id": "dead", "text": "hi"}),
        json!({"id": "gone", "text": "hi"}),
        json!({"id": "t"}),
    ] {
        assert!(plan_with(&args, &rows, &limiter).is_err());
    }
    assert_eq!(used(&limiter, "dead", now), 0);
    assert_eq!(used(&limiter, "gone", now), 0);
}

#[test]
fn the_sender_name_falls_back_to_the_id() {
    let limiter = SendLimiter::default();
    let args = json!({"id": "t", "text": "hi"});
    let named = rows();
    assert_eq!(plan_with(&args, &named, &limiter).unwrap().sender, "Alpha");
    let unnamed = [json!({"id": "t", "kind": "project", "status": "idle", "archivedAt": null})];
    assert_eq!(plan_with(&args, &unnamed, &limiter).unwrap().sender, "me");
}

#[test]
fn a_failed_delivery_gives_its_slot_back_and_a_delivered_one_keeps_it() {
    let limiter = SendLimiter::default();
    let rows = rows();
    let args = json!({"id": "t", "text": "hi"});
    let plan = plan_with(&args, &rows, &limiter).unwrap();
    let slot = plan.slot;
    let failed = settle(&plan, Err(AgentError::new("prompt-failed", "boom")));
    assert_eq!(code(failed), "prompt-failed");
    assert_eq!(used(&limiter, "t", slot), 0);

    let plan = plan_with(&args, &rows, &limiter).unwrap();
    let slot = plan.slot;
    let sent = settle(&plan, Ok(MessageDelivery::Queued)).unwrap();
    assert_eq!(sent["outcome"], "queued");
    assert_eq!(used(&limiter, "t", slot), 1);
    drop(plan);
    assert_eq!(
        used(&limiter, "t", slot),
        1,
        "a settled send keeps its slot after the plan drops"
    );
}

#[test]
fn dropping_an_unsettled_plan_releases_its_slot() {
    let limiter = SendLimiter::default();
    let rows = rows();
    let args = json!({"id": "t", "text": "hi"});
    let plan = plan_with(&args, &rows, &limiter).unwrap();
    let slot = plan.slot;
    assert_eq!(used(&limiter, "t", slot), 1);
    drop(plan);
    assert_eq!(used(&limiter, "t", slot), 0);
}

#[test]
fn a_childs_reports_to_its_parent_count_toward_the_per_pair_limit() {
    let limiter = SendLimiter::default();
    let rows = [
        json!({"id": "kid", "kind": "project", "name": "Kid", "status": "working", "archivedAt": null, "parentSessionId": "mum"}),
        json!({"id": "mum", "kind": "project", "name": "Mum", "status": "idle", "archivedAt": null}),
    ];
    let args = json!({"id": "mum", "text": "done"});
    let now = Instant::now();
    for _ in 0..MAX_SENDS {
        std::mem::forget(plan_send(&args, &rows, "kid", &limiter, now, false).unwrap());
    }
    let refused = plan_send(&args, &rows, "kid", &limiter, now, false);
    assert_eq!(code(refused), RATE_LIMITED);
    let reverse = json!({"id": "kid", "text": "ok"});
    assert!(plan_send(&reverse, &rows, "mum", &limiter, now, false).is_ok());
}

#[test]
fn a_target_that_stopped_mid_send_is_session_not_running() {
    let limiter = SendLimiter::default();
    let rows = rows();
    let args = json!({"id": "t", "text": "hi"});
    let plan = plan_with(&args, &rows, &limiter).unwrap();
    let err = settle(
        &plan,
        Err(AgentError::new("agent-not-running", "no process")),
    )
    .unwrap_err();
    assert_eq!(err.code, SESSION_NOT_RUNNING);
    assert!(err.message.contains("stopped"));
}

#[test]
fn outcome_names_match_the_contract() {
    assert_eq!(outcome_name(MessageDelivery::Sent), "sent");
    assert_eq!(outcome_name(MessageDelivery::Queued), "queued");
    assert_eq!(outcome_name(MessageDelivery::Held), "held");
}

fn across_projects() -> Vec<Value> {
    vec![
        json!({"id": "pa", "kind": "personal", "repositoryId": null, "name": "Assistant", "status": "idle", "archivedAt": null}),
        json!({"id": "p1", "kind": "project", "repositoryId": "r1", "name": "One", "status": "idle", "archivedAt": null}),
        json!({"id": "p2", "kind": "project", "repositoryId": "r2", "name": "Two", "status": "working", "archivedAt": null}),
    ]
}

#[test]
fn the_personal_agent_reaches_a_running_session_in_any_project() {
    let rows = across_projects();
    for target in ["p1", "p2"] {
        assert_eq!(
            check_target(&rows, "pa", target, false).unwrap()["id"],
            target
        );
    }
    let limiter = SendLimiter::default();
    let args = json!({"id": "p2", "text": "status?"});
    let plan = plan_send(&args, &rows, "pa", &limiter, Instant::now(), false).unwrap();
    assert_eq!((plan.from, plan.sender), ("pa", "Assistant"));
}

#[test]
fn with_the_switch_off_a_project_caller_never_reaches_the_personal_agent() {
    let rows = across_projects();
    assert!(check_target(&rows, "p1", "p2", false).is_ok());
    assert_eq!(code(check_target(&rows, "p1", "pa", false)), NOT_FOUND);
    assert_eq!(code(check_target(&rows, "pa", "pa", false)), NOT_FOUND);
    let args = json!({"id": "pa", "text": "hi"});
    let limiter = SendLimiter::default();
    let refused = plan_send(&args, &rows, "p1", &limiter, Instant::now(), false);
    assert_eq!(code(refused), NOT_FOUND);
}

#[test]
fn with_the_switch_on_a_project_caller_reaches_the_running_personal_agent() {
    let rows = across_projects();
    assert_eq!(check_target(&rows, "p1", "pa", true).unwrap()["id"], "pa");
    let limiter = SendLimiter::default();
    let args = json!({"id": "pa", "text": "hi"});
    let plan = plan_send(&args, &rows, "p1", &limiter, Instant::now(), true).unwrap();
    assert_eq!((plan.from, plan.id, plan.sender), ("p1", "pa", "One"));
}

#[test]
fn only_the_personal_agents_row_marks_its_envelope_whatever_a_project_is_named() {
    let mut rows = across_projects();
    rows[1]["name"] = json!("Assistant");
    let limiter = SendLimiter::default();
    let now = Instant::now();
    let envelope_from = |caller: &str, target: &str| {
        let args = json!({"id": target, "text": "hi"});
        let plan = plan_send(&args, &rows, caller, &limiter, now, true).unwrap();
        let wrapped = envelope::wrap(plan.sender, plan.from, plan.personal, plan.text);
        envelope::parse(&wrapped).unwrap()
    };
    let from_personal = envelope_from("pa", "p2");
    let from_lookalike = envelope_from("p1", "p2");
    assert_eq!(from_personal.name, from_lookalike.name);
    assert!(from_personal.personal);
    assert!(!from_lookalike.personal);
}

#[test]
fn the_switch_does_not_change_what_the_personal_agent_reaches() {
    let rows = across_projects();
    for personal_reachable in [false, true] {
        for target in ["p1", "p2"] {
            let found = check_target(&rows, "pa", target, personal_reachable);
            assert_eq!(found.unwrap()["id"], target);
        }
    }
}

#[test]
fn a_personal_caller_targeting_itself_is_not_found_with_the_switch_on() {
    let rows = across_projects();
    assert_eq!(code(check_target(&rows, "pa", "pa", true)), NOT_FOUND);
    let limiter = SendLimiter::default();
    let args = json!({"id": "pa", "text": "hi"});
    let refused = plan_send(&args, &rows, "pa", &limiter, Instant::now(), true);
    assert_eq!(code(refused), NOT_FOUND);
}

#[test]
fn a_stopped_or_archived_personal_agent_is_session_not_running_and_takes_no_slot() {
    let limiter = SendLimiter::default();
    let args = json!({"id": "pa", "text": "hi"});
    let now = Instant::now();
    for (status, shown) in [("stopped", "stopped"), ("idle", "archived")] {
        let mut rows = across_projects();
        rows[0]["status"] = status.into();
        if shown == "archived" {
            rows[0]["archivedAt"] = "2026-01-01".into();
        }
        let err = plan_send(&args, &rows, "p1", &limiter, now, true).unwrap_err();
        assert_eq!(err.code, SESSION_NOT_RUNNING);
        assert!(err.message.contains(shown));
        assert!(err.message.contains("never start a Session"));
    }
    let running = across_projects();
    for _ in 0..MAX_SENDS {
        std::mem::forget(plan_send(&args, &running, "p1", &limiter, now, true).unwrap());
    }
}

#[test]
fn sends_to_the_personal_agent_share_the_per_pair_rate_limit() {
    let limiter = SendLimiter::default();
    let rows = across_projects();
    let args = json!({"id": "pa", "text": "hi"});
    let now = Instant::now();
    for _ in 0..MAX_SENDS {
        std::mem::forget(plan_send(&args, &rows, "p1", &limiter, now, true).unwrap());
    }
    let refused = plan_send(&args, &rows, "p1", &limiter, now, true);
    assert_eq!(code(refused), RATE_LIMITED);
}

#[test]
fn a_row_of_missing_or_unknown_kind_is_not_found_with_the_switch_on() {
    let mut missing = across_projects().remove(0);
    missing.as_object_mut().unwrap().remove("kind");
    let mut unknown = across_projects().remove(0);
    unknown["kind"] = "mystery".into();
    for row in [missing, unknown] {
        assert_eq!(code(check_target(&[row], "p1", "pa", true)), NOT_FOUND);
    }
}

use super::{parse, Command};

#[test]
fn the_director_command_splits_into_on_off_and_a_prompt() {
    let cases = [
        ("", Command::On),
        ("   ", Command::On),
        ("off", Command::Off),
        (" OFF ", Command::Off),
        (
            "fix the login bug",
            Command::OnThenSend("fix the login bug"),
        ),
        // Only a lone `off` leaves; the rest is the user's prompt.
        (
            "off the record, plan a release",
            Command::OnThenSend("off the record, plan a release"),
        ),
    ];
    for (rest, want) in cases {
        assert_eq!(parse(rest), want, "{rest:?}");
    }
}

#[tokio::test]
async fn off_during_away_that_began_in_director_leaves_director() {
    use super::apply;
    use crate::session::working_mode::{is_director, keep_modes_in_scratch_for_test, set_mode};

    let fx = crate::session::subagents::test_support::agent_fixture(false).await;
    keep_modes_in_scratch_for_test(fx.dir.clone());
    set_mode(&fx.agent, "director").await.unwrap();
    set_mode(&fx.agent, "away").await.unwrap();
    assert!(
        is_director(&fx.agent).await,
        "Away from Director still limits tools"
    );

    let sent = apply(&fx.agent, "off").await.unwrap();

    assert_eq!(sent, None);
    assert!(!is_director(&fx.agent).await);
}

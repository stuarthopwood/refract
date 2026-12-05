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

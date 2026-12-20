// The always-on pins overlay reaches every launch profile; a child of the launch tests so it shares their fixtures.

use super::*;
use crate::omp::token_guard::args::build_args as guard_args;
use crate::omp::token_guard::overlay::PINS_FILE_NAME;

#[tokio::test]
async fn standard_director_and_manager_launches_each_carry_the_pins_overlay_that_turns_todo_off() {
    for (label, profile) in [
        ("pins-standard", ToolProfile::Standard),
        ("pins-director", ToolProfile::Director { strict: false }),
        ("pins-strict", ToolProfile::Director { strict: true }),
        ("pins-manager", ToolProfile::Manager),
    ] {
        let dir = data_dir_with(label, Vec::new()).await;
        let guard = guard_args(&dir, true, false, false, None).await;
        let mut opts = launch_options(false, None);
        opts.tool_profile = profile;

        let (args, _) = build_args_in(&opts, &dir, None, Ok(()), guard)
            .await
            .unwrap();

        let pins: Vec<String> = pairs(&args, "--config")
            .into_iter()
            .filter(|path| path.ends_with(PINS_FILE_NAME))
            .collect();
        assert_eq!(pins.len(), 1, "{label}: {args:?}");
        let text = std::fs::read_to_string(&pins[0]).unwrap();
        assert!(
            text.contains("todo:\n  enabled: false\n"),
            "{label}: {text}"
        );
    }
}

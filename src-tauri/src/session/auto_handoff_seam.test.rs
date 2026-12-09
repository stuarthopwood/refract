// The debug-only launch failure seam: honoured in debug builds, ignored in release builds.
use super::fail_launch_seam;

#[test]
fn a_debug_build_fails_the_launch_when_the_variable_is_set_to_one() {
    assert!(fail_launch_seam(true, Some("1")));
}

#[test]
fn a_release_build_ignores_the_variable() {
    assert!(!fail_launch_seam(false, Some("1")));
}

#[test]
fn a_debug_build_without_the_variable_or_with_another_value_launches_normally() {
    assert!(!fail_launch_seam(true, None));
    assert!(!fail_launch_seam(true, Some("0")));
}

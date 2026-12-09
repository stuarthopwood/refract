// The debug-only launch failure seam: honoured in debug builds, ignored in release builds, and it fires once.
use std::sync::atomic::AtomicBool;

use super::{fail_launch_seam, take_launch_failure_with};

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

#[test]
fn the_launch_failure_fires_once_and_then_the_launch_goes_ahead() {
    let used = AtomicBool::new(false);
    assert!(take_launch_failure_with(true, Some("1"), &used));
    assert!(!take_launch_failure_with(true, Some("1"), &used));
    assert!(!take_launch_failure_with(true, Some("1"), &used));
}

#[test]
fn a_seam_that_is_off_does_not_spend_the_one_failure() {
    let used = AtomicBool::new(false);
    assert!(!take_launch_failure_with(false, Some("1"), &used));
    assert!(!take_launch_failure_with(true, None, &used));
    assert!(take_launch_failure_with(true, Some("1"), &used));
}

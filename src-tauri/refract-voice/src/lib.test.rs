#[test]
fn protocol_versions_span_one_to_two() {
    assert_eq!(crate::MIN_PROTOCOL_VERSION, 1);
    assert_eq!(crate::PROTOCOL_VERSION, 2);
}

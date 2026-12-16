#[test]
fn protocol_versions_span_one_to_the_current_version() {
    assert_eq!(crate::MIN_PROTOCOL_VERSION, 1);
    const { assert!(crate::PROTOCOL_VERSION > crate::MIN_PROTOCOL_VERSION) };
}

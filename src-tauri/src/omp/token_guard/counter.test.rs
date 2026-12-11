// FR-002/FR-006 (#2670): the Rust thresholds must equal the renderer's, which stays the source of the banner.
use super::{AUTO_HANDOFF_CALLS, AUTO_HANDOFF_GRACE};

fn ts_number(source: &str, name: &str) -> u32 {
    let (_, rest) = source
        .split_once(&format!("export const {name} = "))
        .unwrap_or_else(|| panic!("{name} missing from tokenGuard.ts"));
    let digits: String = rest
        .chars()
        .take_while(|c| c.is_ascii_digit() || *c == '_')
        .filter(|c| *c != '_')
        .collect();
    digits.parse().unwrap_or_else(|e| panic!("{name}: {e}"))
}

#[test]
fn the_handoff_thresholds_are_the_values_the_spec_names() {
    assert_eq!(AUTO_HANDOFF_CALLS, 500);
    assert_eq!(AUTO_HANDOFF_GRACE, 100);
}

#[test]
fn the_rust_thresholds_equal_the_renderer_constants() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/shared/tokenGuard.ts");
    let source =
        std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    assert_eq!(
        ts_number(&source, "LONG_CONVERSATION_BANNER_CALLS"),
        AUTO_HANDOFF_CALLS
    );
}

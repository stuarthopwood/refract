use super::*;

/// The TypeScript file the picker's error copy reads; Rust is the authority it must match.
const TS_LIMITS: &str = include_str!("../../../src/shared/character-pack-limits.ts");
/// `zip_reader` keeps its caps private, so they are read from its source.
const ZIP_READER: &str = include_str!("character_import/zip_reader.rs");

/// Evaluates `a * b * c` with optional `_` digit separators.
fn product(expr: &str) -> u64 {
    expr.split('*')
        .map(|factor| {
            let digits = factor.trim().replace('_', "");
            digits
                .parse::<u64>()
                .unwrap_or_else(|_| panic!("not a plain number: `{digits}` in `{expr}`"))
        })
        .product()
}

fn ts_limit(key: &str) -> u64 {
    let marker = format!("  {key}: ");
    let start = TS_LIMITS
        .find(&marker)
        .unwrap_or_else(|| panic!("{key} is missing from character-pack-limits.ts"))
        + marker.len();
    let line = TS_LIMITS[start..].lines().next().unwrap();
    product(line.trim_end().trim_end_matches(','))
}

fn rust_const(source: &str, name: &str) -> u64 {
    let marker = format!("const {name}:");
    let start = source
        .find(&marker)
        .unwrap_or_else(|| panic!("const {name} is missing"));
    let rest = &source[start..];
    let value = &rest[rest.find('=').unwrap() + 1..rest.find(';').unwrap()];
    product(value)
}

#[test]
fn the_typescript_limits_equal_the_rust_constants() {
    assert_eq!(ts_limit("frameSidePx"), u64::from(FRAME_SIDE));
    assert_eq!(ts_limit("frameMaxBytes"), MAX_FRAME_BYTES);
    assert_eq!(ts_limit("manifestMaxBytes"), MAX_MANIFEST_BYTES);
    assert_eq!(ts_limit("idMaxChars"), MAX_ID_CHARS as u64);
    assert_eq!(ts_limit("maxPacks"), MAX_PACKS as u64);
    assert_eq!(
        ts_limit("archiveMaxBytes"),
        rust_const(ZIP_READER, "MAX_ARCHIVE_BYTES")
    );
    assert_eq!(
        ts_limit("archiveMaxEntries"),
        rust_const(ZIP_READER, "MAX_ZIP_ENTRIES")
    );
}

#[test]
fn the_id_rule_accepts_the_limit_and_refuses_one_more() {
    assert!(is_valid_id(&"a".repeat(MAX_ID_CHARS)));
    assert!(!is_valid_id(&"a".repeat(MAX_ID_CHARS + 1)));
}

#[test]
fn the_limit_parser_reads_products_and_separators() {
    assert_eq!(product("2 * 1024 * 1024"), 2_097_152);
    assert_eq!(product(" 1_000 "), 1000);
}

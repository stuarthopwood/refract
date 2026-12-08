use super::*;

#[test]
fn step_parse_accepts_the_three_readiness_keys() {
    assert_eq!(Step::parse("git"), Some(Step::Git));
    assert_eq!(Step::parse("omp"), Some(Step::Omp));
    assert_eq!(Step::parse("ompSignedIn"), Some(Step::OmpSignedIn));
}

#[test]
fn step_parse_rejects_unknown_keys_and_case_or_whitespace_variants() {
    for raw in [
        "github",
        "",
        "Git",
        "GIT",
        " git",
        "git ",
        "omp\n",
        "ompsignedin",
        "OmpSignedIn",
    ] {
        assert_eq!(Step::parse(raw), None, "{raw:?} must be rejected");
    }
}

#[test]
fn step_from_args_rejects_non_string_and_missing_arguments() {
    for args in [
        vec![Value::from(1)],
        vec![Value::Null],
        vec![serde_json::json!(["git"])],
        vec![],
    ] {
        let err = step_from_args(&args).expect_err("must reject");
        assert_eq!(err.code, "invalid-argument");
    }
    assert_eq!(step_from_args(&[Value::from("omp")]).unwrap(), Step::Omp);
}

#[test]
fn omp_gate_fails_below_the_floor() {
    for version in ["omp/17.9.0", "16.0.0", "18.6.2", "18.5.9"] {
        let check = classify_omp_version(version);
        assert!(!check.ok, "{version} should fail");
        assert_eq!(
            check.found.as_deref(),
            Some(version.trim_start_matches("omp/"))
        );
        assert!(check.hint.unwrap().contains(&omp_floor_text()));
    }
}

#[test]
fn omp_gate_passes_the_floor_and_the_reviewed_line_without_warning() {
    let reviewed = format!("{OMP_TESTED_MAJOR}.{OMP_TESTED_MINOR}");
    let versions = [
        "18.6.3".to_string(),
        "18.17.0".to_string(),
        "18.22.2".to_string(),
        format!("{OMP_TESTED_MAJOR}.0.0"),
        format!("{reviewed}.0"),
        format!("{reviewed}.8"),
    ];
    for version in versions {
        let check = classify_omp_version(&version);
        assert!(check.ok, "{version} should pass");
        assert_eq!(check.found.as_deref(), Some(version.as_str()));
        assert_eq!(check.warning, None, "{version} should not warn");
        assert_eq!(check.hint, None, "{version} should have no hint");
    }
}

#[test]
fn omp_gate_warns_on_a_newer_minor_and_names_the_reviewed_line() {
    let version = format!("{OMP_TESTED_MAJOR}.{}.0", OMP_TESTED_MINOR + 1);
    let check = classify_omp_version(&version);
    assert!(check.ok, "{version} should start");
    assert_eq!(check.found.as_deref(), Some(version.as_str()));
    assert_eq!(check.warning, Some(true), "{version} should warn");
    let hint = check.hint.unwrap();
    assert!(hint.contains(&format!("{OMP_TESTED_MAJOR}.{OMP_TESTED_MINOR}.x")));
    assert!(hint.contains("expected to keep working"));
    assert!(!hint.contains("18.17"));
}

#[test]
fn omp_gate_warns_on_a_newer_major_and_names_the_reviewed_line() {
    let version = format!("{}.0.0", OMP_TESTED_MAJOR + 1);
    let check = classify_omp_version(&version);
    assert!(check.ok, "{version} should start");
    assert_eq!(check.found.as_deref(), Some(version.as_str()));
    assert_eq!(check.warning, Some(true), "{version} should warn");
    let hint = check.hint.unwrap();
    assert!(hint.contains(&format!("{OMP_TESTED_MAJOR}.{OMP_TESTED_MINOR}.x")));
    assert!(!hint.contains("expected to keep working"));
    assert!(!hint.contains("18.17"));
    assert!(hint.contains(
        "Refract has not been checked against this version, and some features may not work correctly."
    ));
}

// Literal versions on purpose: bumping the reviewed-line constants must update this test.
#[test]
fn omp_gate_pins_the_19_4_reviewed_line_by_literal_version() {
    for version in ["omp 19.4.0", "19.4.8", "19.4.99"] {
        let check = classify_omp_version(version);
        assert!(check.ok, "{version} should pass");
        assert_eq!(check.warning, None, "{version} should not warn");
        assert_eq!(check.hint, None, "{version} should have no hint");
    }

    let newer_minor = classify_omp_version("19.5.0");
    assert_eq!(newer_minor.warning, Some(true));
    let hint = newer_minor.hint.unwrap();
    assert!(hint.contains("19.4.x"));
    assert!(hint.contains("expected to keep working"));

    let newer_major = classify_omp_version("20.0.0");
    assert_eq!(newer_major.warning, Some(true));
    let hint = newer_major.hint.unwrap();
    assert!(hint.contains("19.4.x"));
    assert!(hint.contains("has not been checked against this version"));
    assert!(!hint.contains("18.17"));
}

#[test]
fn omp_gate_fails_when_no_version_is_found() {
    let check = classify_omp_version("garbage");
    assert!(!check.ok);
    assert_eq!(check.found.as_deref(), Some("garbage"));
    assert!(check.hint.unwrap().contains(&omp_floor_text()));
}

#[test]
fn omp_gate_fails_on_an_overflowing_component() {
    let check = classify_omp_version("omp/4294967296.0.0");
    assert!(!check.ok);
}

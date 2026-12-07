use super::*;

fn temp_folder(name: &str) -> PathBuf {
    let dir =
        std::env::temp_dir().join(format!("refract-restricted-{name}-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn tilde_expands_against_the_home_folder() {
    let home = temp_folder("home-a");
    assert_eq!(expand("~", Some(&home)).unwrap(), home);
    assert_eq!(
        expand("~/secrets", Some(&home)).unwrap(),
        home.join("secrets")
    );
    assert_eq!(
        expand("~\\secrets", Some(&home)).unwrap(),
        home.join("secrets")
    );
}

#[test]
fn a_relative_path_is_refused() {
    assert!(expand("secrets/keys", None)
        .unwrap_err()
        .contains("absolute"));
    // `~name` is another user's folder, not the home folder, so it is not expanded.
    assert!(expand("~other", Some(Path::new("/home/me"))).is_err());
}

#[test]
fn a_trailing_separator_does_not_make_a_second_entry() {
    let dir = temp_folder("trailing");
    let with_slash = format!("{}/", dir.display());
    let rt = tokio::runtime::Builder::new_current_thread()
        .build()
        .unwrap();
    let list = rt
        .block_on(validate(
            &[dir.to_string_lossy().into_owned(), with_slash],
            None,
        ))
        .unwrap();
    let canonical = dunce::canonicalize(&dir)
        .unwrap()
        .to_string_lossy()
        .into_owned();
    assert_eq!(list, vec![canonical]);
}

#[test]
fn a_dotted_path_is_stored_canonical_without_the_verbatim_prefix() {
    let dir = temp_folder("dotted");
    std::fs::create_dir_all(dir.join("inner")).unwrap();
    let rt = tokio::runtime::Builder::new_current_thread()
        .build()
        .unwrap();
    let typed = format!("{}/inner/../inner", dir.display());
    let list = rt.block_on(validate(&[typed], None)).unwrap();
    let stored = &list[0];
    assert!(!stored.starts_with(r"\\?\"), "{stored}");
    assert_eq!(
        Path::new(stored),
        dunce::canonicalize(dir.join("inner")).unwrap()
    );
}

#[test]
fn network_paths_are_refused_before_the_filesystem_is_touched() {
    for unc in [
        r"\\host\share\folder",
        "//host/share/folder",
        r"\\?\UNC\host\share",
        r"\\.\pipe\x",
    ] {
        let err = expand(unc, None).unwrap_err();
        assert!(err.contains("network path"), "{unc}: {err}");
    }
    assert!(!is_network_path(r"C:\local"));
    assert!(!is_network_path(r"\\?\C:\local"));
}

#[test]
fn a_missing_folder_and_a_file_are_both_refused() {
    let dir = temp_folder("missing");
    let file = dir.join("a.txt");
    std::fs::write(&file, "x").unwrap();
    let rt = tokio::runtime::Builder::new_current_thread()
        .build()
        .unwrap();
    let missing = dir.join("nope").to_string_lossy().into_owned();
    assert!(rt
        .block_on(validate(&[missing], None))
        .unwrap_err()
        .contains("does not exist"));
    assert!(rt
        .block_on(validate(&[file.to_string_lossy().into_owned()], None))
        .unwrap_err()
        .contains("not a folder"));
}

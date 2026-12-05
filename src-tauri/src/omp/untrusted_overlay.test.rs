use super::*;

// The tests below that predate Project approvals run in a working folder with no settings files.
fn work(dir: &Path) -> PathBuf {
    dir.join("work")
}

fn render(global: &str) -> (String, Vec<String>) {
    super::render(global, &BTreeSet::new())
}

fn path(dir: &Path) -> PathBuf {
    super::path(dir, &work(dir))
}

async fn write(dir: &Path, agent_config: Option<&Path>) -> io::Result<(PathBuf, Option<String>)> {
    super::write(dir, agent_config, &work(dir), &BTreeSet::new()).await
}

fn project_names(names: &[&str]) -> BTreeSet<String> {
    names.iter().map(ToString::to_string).collect()
}

#[test]
fn a_tool_the_project_names_is_pinned_to_the_developers_policy_or_unset() {
    let global = "tools:\n  approval:\n    gitlab: prompt\n";
    let tools = project_names(&["gitlab", "mcp__x_y", "tool_from_a_later_omp"]);

    let (overlay, unread) = super::render(global, &tools);

    assert!(unread.is_empty());
    let parsed: serde_norway::Value = serde_norway::from_str(&overlay).unwrap();
    let approval = at(&parsed, &["tools", "approval"]).as_mapping().unwrap();
    assert_eq!(approval["gitlab"], "prompt");
    assert!(approval["mcp__x_y"].is_null());
    assert!(approval["tool_from_a_later_omp"].is_null());
    assert_eq!(approval["bash"], serde_norway::Value::Null);
    assert!(approval.contains_key("computer.control"));
}

#[tokio::test]
async fn the_overlay_pins_every_tool_the_launch_was_given() {
    let dir = crate::test_scratch::path(format!("untrusted-overlay-{}", uuid::Uuid::new_v4()));
    let tools = project_names(&["gitlab", "mcp__x_y", "unknown_future_tool"]);

    let (file, _) = super::write(&dir, None, &work(&dir), &tools).await.unwrap();

    let parsed: serde_norway::Value =
        serde_norway::from_str(&tokio::fs::read_to_string(file).await.unwrap()).unwrap();
    let approval = at(&parsed, &["tools", "approval"]).as_mapping().unwrap();
    for tool in ["gitlab", "mcp__x_y", "unknown_future_tool"] {
        assert!(approval[tool].is_null(), "{tool} is not neutralised");
    }
}

#[tokio::test]
async fn each_project_gets_its_own_overlay_file() {
    let dir = crate::test_scratch::path(format!("untrusted-overlay-{}", uuid::Uuid::new_v4()));
    let tools = project_names(&["gitlab"]);

    let (mine, _) = super::write(&dir, None, &work(&dir), &tools).await.unwrap();
    let (theirs, _) = super::write(&dir, None, &dir.join("other"), &BTreeSet::new())
        .await
        .unwrap();

    assert_ne!(mine, theirs);
    assert!(tokio::fs::read_to_string(mine)
        .await
        .unwrap()
        .contains("gitlab"));
    assert!(!tokio::fs::read_to_string(theirs)
        .await
        .unwrap()
        .contains("gitlab"));
}

#[test]
fn the_overlay_keeps_its_exact_layout() {
    let (overlay, _) = render("");

    let (head, _) = overlay.split_once("tools:\n  approval:\n").unwrap();
    assert_eq!(
        head,
        "mcp:\n  enableProjectConfig: false\n\
         bash:\n  direnv: \"off\"\n  patterns: []\n  allowedEnvVars: []\n\
         shellPath: null\n\
         shellCommandPrefix: null\n\
         python:\n  interpreter: \"\"\n\
         ida:\n  python: \"\"\n  installDir: \"\"\n\
         ghidra:\n  python: \"\"\n  installDir: \"\"\n\
         binja:\n  python: \"\"\n  installDir: \"\"\n\
         browser:\n  webkitPath: null\n  cdpUrl: null\n  relayUrl: null\n\
         ovnfs:\n  path: null\n\
         images:\n  urls:\n    enabled: false\n    options: {}\n    backends: []\n    command: null\n    sshTarget: null\n    publicBaseUrl: null\n    bindHost: null\n\
         shellMinimizer:\n  settingsPath: null\n\
         mnemopi:\n  dbPath: null\n  embeddingApiUrl: null\n  llmBaseUrl: null\n\
         compaction:\n  remoteEndpoint: null\n\
         hindsight:\n  apiUrl: null\n\
         searxng:\n  endpoint: null\n\
         share:\n  serverUrl: null\n\
         collab:\n  relayUrl: null\n  webUrl: null\n\
         auth:\n  broker:\n    url: null\n\
         dev:\n  autoqaPush:\n    endpoint: null\n\
         live:\n  endpoint: null\n  apiKey: null\n\
         skills:\n  registryUrl: null\n\
         stream:\n  serverUrl: null\n\
         spotlight:\n  url: null\n\
         extensions: []\n"
    );
}

const GLOBAL: &str = "shellPath: C:\\Tools\\bash.exe\nbash:\n  direnv: auto\n  patterns: [a, \"b,c\"]\n  allowedEnvVars: [HOME]\npython:\n  interpreter: C:\\py\\python.exe\nimages:\n  urls:\n    command: img\n    sshTarget: me@host\nshellMinimizer:\n  settingsPath: C:\\min.json\nmnemopi:\n  dbPath: C:\\mem.db\nextensions: [/e1]\n";

#[test]
fn the_overlay_pins_program_settings_to_the_developers_global_values() {
    let (overlay, unread) = render(GLOBAL);

    assert!(unread.is_empty());
    for line in [
        "mcp:\n  enableProjectConfig: false\n",
        "bash:\n  direnv: \"auto\"\n  patterns: [\"a\",\"b,c\"]\n  allowedEnvVars: [\"HOME\"]\n",
        "shellPath: \"C:\\\\Tools\\\\bash.exe\"\n",
        "python:\n  interpreter: \"C:\\\\py\\\\python.exe\"\n",
        "    command: \"img\"\n",
        "    sshTarget: \"me@host\"\n",
        "shellMinimizer:\n  settingsPath: \"C:\\\\min.json\"\n",
        "mnemopi:\n  dbPath: \"C:\\\\mem.db\"\n",
        "extensions: [\"/e1\"]\n",
        "ida:\n  python: \"\"\n",
        "browser:\n  webkitPath: null\n",
    ] {
        assert!(overlay.contains(line), "overlay lacks {line:?}");
    }
}

/// Every scalar the overlay pins: a Project's value for any of these would run a program or reach
/// a host the developer never chose.
const PINNED_SCALARS: [&[&str]; 37] = [
    &["shellPath"],
    &["shellCommandPrefix"],
    &["python", "interpreter"],
    &["ida", "python"],
    &["ida", "installDir"],
    &["ghidra", "python"],
    &["ghidra", "installDir"],
    &["binja", "python"],
    &["binja", "installDir"],
    &["browser", "webkitPath"],
    &["browser", "cdpUrl"],
    &["browser", "relayUrl"],
    &["ovnfs", "path"],
    &["images", "urls", "command"],
    &["images", "urls", "sshTarget"],
    &["images", "urls", "publicBaseUrl"],
    &["images", "urls", "bindHost"],
    &["shellMinimizer", "settingsPath"],
    &["mnemopi", "dbPath"],
    &["mnemopi", "embeddingApiUrl"],
    &["mnemopi", "llmBaseUrl"],
    &["compaction", "remoteEndpoint"],
    &["hindsight", "apiUrl"],
    &["searxng", "endpoint"],
    &["share", "serverUrl"],
    &["collab", "relayUrl"],
    &["collab", "webUrl"],
    &["auth", "broker", "url"],
    &["dev", "autoqaPush", "endpoint"],
    &["live", "endpoint"],
    &["live", "apiKey"],
    &["skills", "registryUrl"],
    &["stream", "serverUrl"],
    &["spotlight", "url"],
    &["bash", "direnv"],
    &["extensions"],
    &["bash", "patterns"],
];

fn at<'a>(root: &'a serde_norway::Value, path: &[&str]) -> &'a serde_norway::Value {
    path.iter().fold(root, |value, key| &value[*key])
}

#[test]
fn every_pinned_setting_takes_the_developers_global_value_and_not_a_projects() {
    let mut global = serde_json::json!({});
    for path in PINNED_SCALARS {
        let (last, parents) = path.split_last().unwrap();
        let mut node = &mut global;
        for key in parents {
            node = node
                .as_object_mut()
                .unwrap()
                .entry(*key)
                .or_insert_with(|| serde_json::json!({}));
        }
        let value = if matches!(path[0], "extensions") || path.last() == Some(&"patterns") {
            serde_json::json!(["mine"])
        } else {
            serde_json::json!(format!("mine-{}", path.join("-")))
        };
        node.as_object_mut()
            .unwrap()
            .insert((*last).to_string(), value);
    }

    let (overlay, unread) = render(&serde_norway::to_string(&global).unwrap());

    assert!(unread.is_empty());
    let parsed: serde_norway::Value = serde_norway::from_str(&overlay).unwrap();
    for path in PINNED_SCALARS {
        let pinned = at(&parsed, path);
        assert!(!pinned.is_null(), "{} is not pinned", path.join("."));
        let text = serde_json::to_string(pinned).unwrap();
        assert!(
            text.contains("mine"),
            "{} lost the global value: {text}",
            path.join(".")
        );
    }
}

#[test]
fn an_unset_endpoint_is_pinned_to_unset_so_a_project_cannot_choose_one() {
    let (overlay, _) = render("");

    let parsed: serde_norway::Value = serde_norway::from_str(&overlay).unwrap();
    for path in [
        &["compaction", "remoteEndpoint"][..],
        &["hindsight", "apiUrl"],
        &["searxng", "endpoint"],
        &["share", "serverUrl"],
        &["collab", "relayUrl"],
        &["auth", "broker", "url"],
        &["dev", "autoqaPush", "endpoint"],
        &["live", "apiKey"],
        &["shellCommandPrefix"],
    ] {
        assert!(
            at(&parsed, path).is_null(),
            "{} is not unset",
            path.join(".")
        );
    }
}

#[test]
fn an_unset_key_takes_omps_default() {
    let (overlay, unread) = render("");

    assert!(unread.is_empty());
    for line in [
        "bash:\n  direnv: \"off\"\n  patterns: []\n  allowedEnvVars: []\n",
        "shellPath: null\n",
        "python:\n  interpreter: \"\"\n",
        "extensions: []\n",
        "    sshTarget: null\n",
        "shellMinimizer:\n  settingsPath: null\n",
        "mnemopi:\n  dbPath: null\n",
    ] {
        assert!(overlay.contains(line), "overlay lacks {line:?}");
    }
}

#[test]
fn every_policed_tool_takes_the_developers_global_policy_and_not_a_projects() {
    let (overlay, unread) = render("tools:\n  approval:\n    bash: prompt\n    write: deny\n");

    assert!(unread.is_empty());
    let parsed: serde_norway::Value = serde_norway::from_str(&overlay).unwrap();
    let approval = at(&parsed, &["tools", "approval"]).as_mapping().unwrap();
    assert_eq!(approval["bash"], "prompt");
    assert_eq!(approval["write"], "deny");
    for tool in crate::omp::plan_overlay::policed_tools().chain(["computer.control"]) {
        assert!(approval.contains_key(tool), "{tool} is not pinned");
    }
    assert!(approval["eval"].is_null());
    assert!(approval["computer.control"].is_null());
}

#[test]
fn image_uploads_are_always_off_whatever_the_global_config_says() {
    let (overlay, _) = render("images:\n  urls:\n    enabled: true\n    backends: [x]\n");

    let parsed: serde_norway::Value = serde_norway::from_str(&overlay).unwrap();
    let urls = &parsed["images"]["urls"];
    assert_eq!(urls["enabled"], serde_norway::Value::Bool(false));
    assert!(urls["backends"].as_sequence().unwrap().is_empty());
    assert!(urls["options"].as_mapping().unwrap().is_empty());
}

#[tokio::test]
async fn a_config_that_cannot_be_read_as_a_file_warns_and_pins_defaults() {
    let dir = crate::test_scratch::path(format!("untrusted-overlay-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();

    let (file, warning) = write(&dir, Some(&dir)).await.unwrap();

    assert_eq!(warning.as_deref(), Some(CONFIG_UNREADABLE));
    assert_eq!(
        tokio::fs::read_to_string(&file).await.unwrap(),
        render("").0
    );
}

#[test]
fn the_flags_stop_extension_and_language_server_discovery_and_nothing_else() {
    assert_eq!(FLAGS, ["--no-extensions", "--no-lsp"]);
}

#[test]
fn the_overlay_sets_only_the_known_keys() {
    let (overlay, _) = render(GLOBAL);

    let parsed: serde_norway::Value = serde_norway::from_str(&overlay).unwrap();
    let mut keys: Vec<&str> = parsed
        .as_mapping()
        .unwrap()
        .keys()
        .map(|key| key.as_str().unwrap())
        .collect();
    keys.sort_unstable();
    assert_eq!(
        keys,
        [
            "auth",
            "bash",
            "binja",
            "browser",
            "collab",
            "compaction",
            "dev",
            "extensions",
            "ghidra",
            "hindsight",
            "ida",
            "images",
            "live",
            "mcp",
            "mnemopi",
            "ovnfs",
            "python",
            "searxng",
            "share",
            "shellCommandPrefix",
            "shellMinimizer",
            "shellPath",
            "skills",
            "spotlight",
            "stream",
            "tools"
        ]
    );
}

#[test]
fn an_unreadable_key_falls_back_to_the_default_and_is_named() {
    let (overlay, unread) = render("shellPath: [a]\n");

    assert!(overlay.contains("shellPath: null\n"));
    assert_eq!(unread, vec!["shellPath"]);
}

#[tokio::test]
async fn writes_the_overlay_from_the_global_config_and_returns_its_path() {
    let dir = crate::test_scratch::path(format!("untrusted-overlay-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let config = dir.join("config.yml");
    tokio::fs::write(&config, GLOBAL).await.unwrap();

    let (file, warning) = write(&dir, Some(&config)).await.unwrap();

    assert_eq!(file, path(&dir));
    assert!(warning.is_none());
    assert_eq!(
        tokio::fs::read_to_string(&file).await.unwrap(),
        render(GLOBAL).0
    );
}

#[tokio::test]
async fn a_missing_config_means_defaults_and_an_unknown_location_warns() {
    let dir = crate::test_scratch::path(format!("untrusted-overlay-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();

    let (file, warning) = write(&dir, Some(&dir.join("absent.yml"))).await.unwrap();
    assert_eq!(
        tokio::fs::read_to_string(&file).await.unwrap(),
        render("").0
    );
    assert!(warning.is_none());

    let (_, warning) = write(&dir, None).await.unwrap();
    assert_eq!(warning.as_deref(), Some(CONFIG_UNREADABLE));
}

#[tokio::test]
async fn a_changed_file_is_rewritten_to_the_current_overlay() {
    let dir = crate::test_scratch::path(format!("untrusted-overlay-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    tokio::fs::write(path(&dir), b"mcp:\n  enableProjectConfig: true\n")
        .await
        .unwrap();

    let (file, _) = write(&dir, None).await.unwrap();

    assert_eq!(
        tokio::fs::read_to_string(&file).await.unwrap(),
        render("").0
    );
}

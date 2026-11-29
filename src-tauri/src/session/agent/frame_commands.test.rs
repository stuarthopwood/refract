// The slash-command report (#2046): macros are appended to what OMP reports, and the report is kept
// unfiltered so a later macro edit or a builtin that claims a macro's name can be applied.

use serde_json::{json, Value};

use crate::preinstalled::commands::{self, EffectiveCommand};
use crate::preinstalled::{bundled, manifest};
use crate::session::agent::pause_subagents::fixture::fixture;

fn names(list: &[Value]) -> Vec<&str> {
    list.iter().filter_map(|c| c["name"].as_str()).collect()
}

fn report(commands: &[Value]) -> Value {
    json!({ "type": "available_commands_update", "commands": commands })
}

#[tokio::test]
async fn a_report_is_listed_with_the_macros_and_stored_unfiltered() {
    let fx = fixture(&[], &[]).await;
    let reported = vec![
        json!({ "name": "review", "source": "file" }),
        json!({ "name": "compact", "source": "builtin" }),
    ];

    fx.agent.handle_frame(report(&reported)).await;

    let listed = fx.agent.available_commands().await;
    let readme = listed.iter().find(|c| c["name"] == "readme").unwrap();
    assert_eq!(readme["source"], "preinstalled");
    assert!(names(&listed).contains(&"review"));
    assert_eq!(fx.agent.raw_commands().await, reported);
    assert!(
        !fx.agent
            .raw_commands()
            .await
            .iter()
            .any(|c| c["name"] == "readme"),
        "the stored list has no macro in it"
    );
}

#[tokio::test]
async fn a_builtin_the_agent_reports_hides_the_macro_of_that_name() {
    let fx = fixture(&[], &[]).await;

    fx.agent
        .handle_frame(report(&[json!({ "name": "readme", "source": "builtin" })]))
        .await;

    let listed = fx.agent.available_commands().await;
    assert!(
        !listed.iter().any(|c| c["source"] == "preinstalled"),
        "{listed:?}"
    );
}

#[tokio::test]
async fn refresh_applies_a_disabled_macro_to_the_stored_report() {
    let fx = fixture(&[], &[]).await;
    let data_dir = fx.agent.registry().lock().await.data_dir().to_path_buf();
    fx.agent
        .handle_frame(report(&[json!({ "name": "review", "source": "file" })]))
        .await;
    assert!(names(&fx.agent.available_commands().await).contains(&"readme"));
    manifest::update(&data_dir, |m| {
        commands::set_enabled(m, "readme", false).unwrap();
        Ok::<_, manifest::ManifestError>(())
    })
    .await
    .unwrap();

    fx.agent.refresh_commands(&data_dir).await;

    assert!(!names(&fx.agent.available_commands().await).contains(&"readme"));
}

#[tokio::test]
async fn refresh_with_nothing_reported_leaves_the_list_and_the_manifest_alone() {
    let fx = fixture(&[], &[]).await;
    let data_dir = fx.agent.registry().lock().await.data_dir().to_path_buf();
    fx.agent.state.lock().await.commands = vec![json!({ "name": "kept" })];

    fx.agent.refresh_commands(&data_dir).await;

    assert_eq!(
        fx.agent.available_commands().await,
        vec![json!({ "name": "kept" })]
    );
    assert!(
        !data_dir.join("preinstalled").join("manifest.json").exists(),
        "no report, so the manifest was never read"
    );
}

#[tokio::test]
async fn a_new_life_forgets_the_previous_lifes_reported_list() {
    let fx = fixture(&[], &[]).await;
    fx.agent
        .handle_frame(report(&[json!({ "name": "review", "source": "file" })]))
        .await;
    assert!(!fx.agent.raw_commands().await.is_empty());

    fx.agent.clear_reported_commands().await;

    assert!(fx.agent.raw_commands().await.is_empty());
    assert!(fx.agent.available_commands().await.is_empty());
}

#[test]
fn the_bundle_holds_the_readme_the_tests_above_rely_on() {
    let items = bundled::items();
    let effective: Vec<EffectiveCommand> = commands::effective(
        &manifest::Manifest {
            version: manifest::VERSION,
            items,
        },
        &Default::default(),
    );
    assert_eq!(effective[0].name, "readme");
}

use std::path::Path;

use super::preinstalled_overlay;
use super::process::{OmpProcessOptions, ProcessError};
use crate::preinstalled::install;
use crate::preinstalled::manifest::{self, Item, Kind};

/// The `--config` pair that carries plan mode's tool policy. A plan launch without it would let the
/// agent write files, so a failed write fails the launch instead of degrading to a warning.
async fn plan_overlay_args(dir: &Path) -> Result<[String; 2], ProcessError> {
    let path = super::plan_overlay::write(dir).await.map_err(|err| {
        ProcessError::new(format!(
            "OmpProcess: plan mode needs its tool policy file and it could not be written ({err}); not launching without it"
        ))
    })?;
    Ok(["--config".to_string(), path.to_string_lossy().into_owned()])
}

/// The launch arguments for pre-installed items: the skills overlay (`--config`) and one `--hook`
/// pair per enabled hook, by name. Nothing here fails a launch: when the items are not ready or the
/// manifest cannot be read, the launch carries on without them and returns a warning.
async fn preinstalled_args(
    data_dir: &Path,
    agent_config: Option<&Path>,
    ready: Result<(), String>,
) -> (Vec<String>, Vec<String>) {
    let mut args = Vec::new();
    let mut warnings = Vec::new();
    let manifest = match ready {
        Ok(()) => manifest::load(data_dir)
            .await
            .map_err(|err| err.to_string()),
        Err(why) => Err(why),
    };
    let manifest = match manifest {
        Ok(manifest) => manifest,
        Err(why) => {
            log::warn!("preinstalled: items not loaded: {why}");
            warnings.push(format!("Pre-installed items were not loaded: {why}"));
            return (args, warnings);
        }
    };
    let mut disabled: Vec<String> = manifest
        .items
        .iter()
        .filter(|i| i.kind == Kind::Skill && !i.enabled)
        .map(|i| i.name.clone())
        .collect();
    disabled.sort();
    match preinstalled_overlay::write(data_dir, agent_config, &disabled).await {
        Ok(file) => {
            args.push("--config".to_string());
            args.push(file.to_string_lossy().into_owned());
        }
        Err(warning) => warnings.push(warning),
    }
    let mut hooks: Vec<&Item> = manifest
        .items
        .iter()
        .filter(|i| i.kind == Kind::Hook && i.enabled)
        .collect();
    hooks.sort_by(|a, b| a.name.cmp(&b.name));
    for hook in hooks {
        // The path comes from the validated name, never from a manifest `path` string.
        match install::file_path(data_dir, Kind::Hook, &hook.name).filter(|file| file.is_file()) {
            Some(file) => {
                args.push("--hook".to_string());
                args.push(file.to_string_lossy().into_owned());
            }
            None => warnings.push(format!(
                "The pre-installed hook {} was skipped because its file is missing.",
                hook.name
            )),
        }
    }
    (args, warnings)
}

pub(super) async fn build_args(
    opts: &OmpProcessOptions,
) -> Result<(Vec<String>, Vec<String>), ProcessError> {
    let ready = crate::preinstalled::ensure_ready().await;
    let mut args = vec![
        "--mode".to_string(),
        "rpc-ui".to_string(),
        format!("--approval-mode={}", opts.approval_mode.omp_flag()),
    ];
    if opts.pass_cwd_flag {
        args.push(format!("--cwd={}", opts.cwd.display()));
    }
    if opts.no_session {
        args.push("--no-session".to_string());
    }
    let (guard_args, mut warnings) =
        super::token_guard::args::launch_args(&crate::data_dir(), opts.stacked_prs).await;
    args.extend(guard_args);
    let agent_config = super::advisor_roster::agent_dir().map(|dir| dir.join("config.yml"));
    let (item_args, item_warnings) =
        preinstalled_args(&crate::data_dir(), agent_config.as_deref(), ready).await;
    args.extend(item_args);
    warnings.extend(item_warnings);
    if opts.plan_mode {
        args.extend(plan_overlay_args(&crate::data_dir()).await?);
    }
    if let Some(path) = &opts.extra_config {
        args.push("--config".to_string());
        args.push(path.to_string_lossy().into_owned());
    }
    Ok((args, warnings))
}

/// Makes the agent trust the OS certificate store, so TLS-inspecting networks work without setup.
pub(super) fn trust_system_ca(command: &mut tokio::process::Command) {
    if std::env::var_os("NODE_USE_SYSTEM_CA").is_none() {
        command.env("NODE_USE_SYSTEM_CA", "1");
    }
}

#[cfg(test)]
#[path = "process_args.test.rs"]
mod tests;

use std::collections::BTreeSet;
use std::path::Path;

use super::director_overlay::Deny;
use super::director_tools::{allow_list, ToolProfile};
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

/// The `--tools <list>` pair for a profile, or nothing for `Standard`. A Director launch without
/// its list would give the agent every tool, so a profile that limits tools but has no list fails
/// the launch.
fn tools_args(profile: ToolProfile) -> Result<Vec<String>, ProcessError> {
    tools_args_for(profile, allow_list(profile))
}

fn tools_args_for(
    profile: ToolProfile,
    list: Option<Vec<&'static str>>,
) -> Result<Vec<String>, ProcessError> {
    match (profile, list) {
        (ToolProfile::Standard, _) => Ok(Vec::new()),
        (_, Some(list)) if !list.is_empty() => Ok(vec!["--tools".to_string(), list.join(",")]),
        _ => Err(ProcessError::new(
            "OmpProcess: Director mode needs its tool list and none is defined; not launching without it",
        )),
    }
}

/// The `--config` pair that denies the developer's MCP tools to a Director launch, or nothing for
/// another profile or when no name is known. A failed write fails the launch: without it the
/// Director would see tools `--tools` cannot limit.
async fn director_overlay_args(
    dir: &Path,
    profile: ToolProfile,
    deny: &Deny,
) -> Result<Vec<String>, ProcessError> {
    if !profile.limits_mcp() || deny.names.is_empty() {
        return Ok(Vec::new());
    }
    let path = super::director_overlay::write(dir, deny).await.map_err(|err| {
        ProcessError::new(format!(
            "OmpProcess: Director mode needs its MCP tool policy file and it could not be written ({err}); not launching without it"
        ))
    })?;
    Ok(vec![
        "--config".to_string(),
        path.to_string_lossy().into_owned(),
    ])
}

/// The `--config` pair that switches the Project's MCP configuration off and pins the settings that
/// run code, and the tool approvals the Project names, to the developer's global values, plus a
/// warning when some could not be read. A launch without it would run what an untrusted Project
/// names, so a failed write fails the launch.
async fn untrusted_overlay_args(
    dir: &Path,
    agent_config: Option<&Path>,
    work_dir: &Path,
    project_tools: &BTreeSet<String>,
) -> Result<([String; 2], Option<String>), ProcessError> {
    let (path, warning) =
        super::untrusted_overlay::write(dir, agent_config, work_dir, project_tools)
            .await
            .map_err(|err| {
                ProcessError::new(format!(
                    "OmpProcess: an untrusted Project needs its safe-start file and it could not be written ({err}); not launching without it"
                ))
            })?;
    Ok((
        ["--config".to_string(), path.to_string_lossy().into_owned()],
        warning,
    ))
}

/// The `--config` pair that turns on omp's `goal` RPC. A failed write only costs the Goal mode, so
/// it is a warning and the launch carries on.
async fn goal_overlay_args(dir: &Path) -> Result<[String; 2], String> {
    let path = super::goal_overlay::write(dir).await.map_err(|err| {
        format!("Goal mode is unavailable: its config file could not be written ({err}).")
    })?;
    Ok(["--config".to_string(), path.to_string_lossy().into_owned()])
}

/// The launch arguments for pre-installed items: the skills overlay (`--config`) and one `--hook`
/// pair per enabled hook, by name. Nothing here fails a launch. When the install was not clean
/// (`ready` is an `Err`) or the overlay cannot be built, the launch carries on with what it can
/// load and returns a warning, so one failed file never drops the others (for example a hook that
/// guards deletes).
async fn preinstalled_args(
    data_dir: &Path,
    agent_config: Option<&Path>,
    ready: Result<(), String>,
) -> (Vec<String>, Vec<String>) {
    let mut args = Vec::new();
    let mut warnings = Vec::new();
    let install_failed = ready.is_err();
    if let Err(why) = ready {
        log::warn!("preinstalled: install was not clean: {why}");
        warnings.push(format!("Pre-installed items were not fully loaded: {why}"));
    }
    let manifest = match manifest::load(data_dir).await {
        Ok(manifest) => manifest,
        Err(err) => {
            log::warn!("preinstalled: items not loaded: {err}");
            if !install_failed {
                warnings.push(format!("Pre-installed items were not loaded: {err}"));
            }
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
    // Without the developer's config location the overlay would replace their skill lists.
    match agent_config {
        None => {
            log::warn!("preinstalled: omp agent folder unknown, skills overlay skipped");
            warnings.push(preinstalled_overlay::AGENT_DIR_UNKNOWN.to_string());
        }
        Some(config) => match preinstalled_overlay::write(data_dir, config, &disabled).await {
            Ok(file) => {
                args.push("--config".to_string());
                args.push(file.to_string_lossy().into_owned());
            }
            Err(warning) => warnings.push(warning),
        },
    }
    let mut hooks: Vec<&Item> = manifest
        .items
        .iter()
        .filter(|i| i.kind == Kind::Hook && i.enabled)
        .collect();
    hooks.sort_by(|a, b| a.name.cmp(&b.name));
    for hook in hooks {
        // The path comes from the validated name, never from a manifest `path` string, and must
        // be a regular file: a link could point the agent at a file outside the data folder.
        let file = install::file_path(data_dir, Kind::Hook, &hook.name);
        let regular = match &file {
            Some(file) => tokio::fs::symlink_metadata(file)
                .await
                .is_ok_and(|meta| meta.is_file()),
            None => false,
        };
        match file.filter(|_| regular) {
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
    let data_dir = crate::data_dir();
    let guard = super::token_guard::args::launch_args(
        &data_dir,
        opts.stacked_prs,
        opts.staff_names,
        opts.peer_notice.as_ref(),
    )
    .await;
    let agent_config = super::advisor_roster::agent_dir().map(|dir| dir.join("config.yml"));
    let (mut args, warnings) =
        build_args_in(opts, &data_dir, agent_config.as_deref(), ready, guard).await?;
    args.extend(super::agent_name::launch_args(opts.agent_name.as_deref()).await);
    Ok((args, warnings))
}

/// Split from `build_args` so a test can pass its own folders and the token guard result without
/// touching the real data folder or omp config. The skills overlay and hooks come last, so no
/// other `--config` can replace the skill lists they carry.
async fn build_args_in(
    opts: &OmpProcessOptions,
    data_dir: &Path,
    agent_config: Option<&Path>,
    ready: Result<(), String>,
    guard: (Vec<String>, Vec<String>),
) -> Result<(Vec<String>, Vec<String>), ProcessError> {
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
    let (guard_args, mut warnings) = guard;
    args.extend(guard_args);
    if opts.project_untrusted {
        let (pair, warning) =
            untrusted_overlay_args(data_dir, agent_config, &opts.cwd, &opts.project_tools).await?;
        args.extend(pair);
        warnings.extend(warning);
        args.extend(super::untrusted_overlay::FLAGS.map(String::from));
    }
    if opts.plan_mode {
        args.extend(plan_overlay_args(data_dir).await?);
    }
    args.extend(tools_args(opts.tool_profile)?);
    args.extend(director_overlay_args(data_dir, opts.tool_profile, &opts.mcp_deny).await?);
    match goal_overlay_args(data_dir).await {
        Ok(pair) => args.extend(pair),
        Err(warning) => {
            log::warn!("goal overlay skipped: {warning}");
            warnings.push(warning);
        }
    }
    if let Some(path) = &opts.extra_config {
        args.push("--config".to_string());
        args.push(path.to_string_lossy().into_owned());
    }
    if let Some(path) = &opts.restricted_config {
        args.push("--config".to_string());
        args.push(path.to_string_lossy().into_owned());
    }
    let (item_args, item_warnings) = preinstalled_args(data_dir, agent_config, ready).await;
    args.extend(item_args);
    warnings.extend(item_warnings);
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

#[cfg(test)]
#[path = "process_args_director.test.rs"]
mod director_tests;

// A working mode that has its own model role owns the Session's model role while it lasts (#1946).
// Under rpc-ui omp never picks `modelRoles.plan` itself (only its TUI does), and no mode picks
// `director`, so Refract queues a switch to the mode's role when a launch in that mode starts and
// queues the previous role or pinned model back once a launch outside the mode follows.

use std::future::Future;

use crate::session::pending_selection::Target;

use super::super::agent::SessionAgent;
use super::{model_support, State};

pub(in crate::session) const PLAN_ROLE: &str = "plan";
pub(in crate::session) const DIRECTOR_ROLE: &str = "director";
/// Where a Session that was already on the mode's role goes on leaving the mode.
const FALLBACK_ROLE: &str = "default";

/// A working mode that swaps the Session's model role.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Mode {
    Plan,
    Director,
}

impl Mode {
    fn role(self) -> &'static str {
        match self {
            Self::Plan => PLAN_ROLE,
            Self::Director => DIRECTOR_ROLE,
        }
    }

    async fn launched(self, agent: &SessionAgent) -> bool {
        match self {
            Self::Plan => crate::session::working_mode::launched_plan(agent).await,
            Self::Director => crate::session::working_mode::launched_director(agent).await,
        }
    }

    fn slot(self, state: &mut State) -> &mut Option<Swap> {
        match self {
            Self::Plan => &mut state.plan_swap,
            Self::Director => &mut state.director_swap,
        }
    }

    async fn swap(self, agent: &SessionAgent) -> Option<Swap> {
        agent.with_model_state(|s| self.slot(s).clone()).await
    }

    async fn set_swap(self, agent: &SessionAgent, swap: Option<Swap>) {
        agent.with_model_state(|s| *self.slot(s) = swap).await;
    }
}

/// What a mode displaced, held for the whole stint (it survives the mode's restart).
#[derive(Clone, Debug, PartialEq, Eq)]
pub(in crate::session) struct Swap {
    restore: Target,
}

/// The Session's selection as the launch sees it.
pub(super) struct Selection<'a> {
    pub(super) pinned: bool,
    pub(super) role: Option<&'a str>,
    /// `(provider, id)` of the registry's last model, the one a pin names.
    pub(super) last_model: Option<(&'a str, &'a str)>,
    /// A role or model the user queued while the Session was stopped, not yet applied. The mode's own
    /// queued switch is not counted: it is what a launch queues, never what the user chose.
    pub(super) queued: Option<&'a Target>,
}

impl Selection<'_> {
    fn user_queued(&self, mode_role: &str) -> Option<&Target> {
        self.queued
            .filter(|target| **target != Target::Role(mode_role.to_string()))
    }
}

#[derive(Debug, PartialEq, Eq)]
pub(super) enum Step {
    Keep,
    /// First launch in the mode: remember `restore`, and queue the mode's role when `apply`.
    Enter {
        swap: Swap,
        apply: bool,
    },
    /// First launch outside the mode after a stint: queue `restore` back.
    Leave {
        restore: Target,
    },
    /// The stint ended but the user chose another role or model meanwhile; leave that choice alone.
    Forget,
}

/// A role that names nothing to go back to: omp's ad-hoc `/switch @<role>` marker, the retry
/// fallback marker, a blank value, or the mode's own role.
fn names_no_role(mode_role: &str, role: &str) -> bool {
    role.is_empty()
        || role == mode_role
        || role == model_support::AD_HOC_ROLE
        || role == model_support::FALLBACK_MARKER_ROLE
}

/// What to bring back on leaving the mode: the user's queued pick, else the pinned model, else the
/// role the Session was on. When none of those is known (a restart lost the carried role, or a pin
/// has no recorded model) it is `default`, so the Session never stays on the mode's role.
fn displaced(mode_role: &str, selection: &Selection<'_>) -> Target {
    if let Some(queued) = selection.user_queued(mode_role) {
        return queued.clone();
    }
    if selection.pinned {
        if let Some((provider, id)) = selection.last_model {
            return Target::Model {
                provider: provider.to_string(),
                model_id: id.to_string(),
            };
        }
    } else if let Some(role) = selection
        .role
        .filter(|role| !names_no_role(mode_role, role))
    {
        return Target::Role(role.to_string());
    }
    Target::Role(FALLBACK_ROLE.to_string())
}

/// `configured` is whether `modelRoles.<mode_role>` resolves; without it the switch could never apply.
pub(super) fn step(
    mode_role: &str,
    launched: bool,
    swap: Option<&Swap>,
    selection: &Selection<'_>,
    configured: bool,
) -> Step {
    match (launched, swap) {
        (true, None) if configured => Step::Enter {
            swap: Swap {
                restore: displaced(mode_role, selection),
            },
            // A queued pick would otherwise be applied over the mode's role, so the mode's role goes in its place.
            apply: selection.pinned
                || selection.role != Some(mode_role)
                || selection.user_queued(mode_role).is_some(),
        },
        // The user picked something while stopped: their queued choice wins over the restore.
        (false, Some(_)) if selection.user_queued(mode_role).is_some() => Step::Forget,
        (false, Some(swap)) if !selection.pinned && selection.role == Some(mode_role) => {
            Step::Leave {
                restore: swap.restore.clone(),
            }
        }
        (false, Some(_)) => Step::Forget,
        _ => Step::Keep,
    }
}

async fn last_model(agent: &SessionAgent) -> Option<(String, String)> {
    let registry = agent.registry().lock().await;
    let model = registry
        .get_session(agent.session_id())?
        .last_model
        .as_ref()?;
    Some((model.provider.clone(), model.id.clone()))
}

/// Whether omp's role map resolves `modelRoles.<role>`.
async fn role_configured(role: &'static str) -> bool {
    match crate::ipc::model_roles::get_model_roles_reliable().await {
        Ok(map) => model_support::resolve_role_selector(&map, role).is_some(),
        Err(err) => {
            log::warn!("mode_role: could not read the model roles: {err}");
            false
        }
    }
}

/// Runs at every launch, after the role is seeded; the launch's closing drain applies what it queues.
pub(super) async fn on_launch(agent: &SessionAgent) {
    on_launch_with(agent, role_configured).await;
}

/// `configured` is the seam that lets a test drive the launch without spawning omp.
async fn on_launch_with<F, Fut>(agent: &SessionAgent, mut configured: F)
where
    F: FnMut(&'static str) -> Fut,
    Fut: Future<Output = bool>,
{
    // A stint that ends goes first: its restore lands in the queue, where the entering mode reads it
    // as the role to go back to instead of seeing the ending mode's own role.
    let order = if Mode::Plan.launched(agent).await {
        [Mode::Director, Mode::Plan]
    } else {
        [Mode::Plan, Mode::Director]
    };
    for mode in order {
        launch_mode(agent, mode, &mut configured).await;
    }
}

async fn launch_mode<F, Fut>(agent: &SessionAgent, mode: Mode, configured: &mut F)
where
    F: FnMut(&'static str) -> Fut,
    Fut: Future<Output = bool>,
{
    let mode_role = mode.role();
    let launched = mode.launched(agent).await;
    let swap = mode.swap(agent).await;
    if launched == swap.is_some() {
        return;
    }
    let (pinned, role) = model_support::resolve_current_selection(agent).await;
    let last = last_model(agent).await;
    let queued = crate::session::pending_selection::queued_target(agent).await;
    let selection = Selection {
        pinned,
        role: role.as_deref(),
        last_model: last.as_ref().map(|(p, i)| (p.as_str(), i.as_str())),
        queued: queued.as_ref(),
    };
    // Only an entering launch needs omp's role map, so a restart inside a stint skips the read.
    let configured = launched && configured(mode_role).await;
    match step(mode_role, launched, swap.as_ref(), &selection, configured) {
        Step::Keep => {}
        Step::Enter { swap, apply } => {
            mode.set_swap(agent, Some(swap)).await;
            if apply {
                crate::session::pending_selection::queue(
                    agent,
                    Target::Role(mode_role.to_string()),
                )
                .await;
            }
        }
        Step::Leave { restore } => {
            mode.set_swap(agent, None).await;
            crate::session::pending_selection::queue(agent, restore).await;
        }
        // The mode's own switch may still be queued if the drain never ran; left alone it would put the
        // Session on the mode's role after the mode ended. Only that exact target is the mode's to clear.
        Step::Forget => {
            mode.set_swap(agent, None).await;
            crate::session::pending_selection::unqueue(agent, &Target::Role(mode_role.to_string()))
                .await;
        }
    }
}

#[cfg(test)]
#[path = "mode_role.test.rs"]
mod tests;

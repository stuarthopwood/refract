use super::*;
use crate::session::subagents::test_support::{agent_fixture, seed_running_subagent, AgentFixture};

const PROJECT: &str = "repo-synth";

async fn stored(fx: &AgentFixture) -> Option<Persona> {
    fx.manager
        .registry
        .lock()
        .await
        .get_session(&fx.id)
        .and_then(|session| session.persona.clone())
}

async fn assigned(fx: &AgentFixture) -> Persona {
    fx.manager
        .assign_manager_persona(&fx.id, &Spec::default())
        .await
        .expect("personas are on by default")
}

#[tokio::test]
async fn a_new_manager_holds_its_persona_and_keeps_it_on_the_session() {
    let fx = agent_fixture(false).await;
    let persona = assigned(&fx).await;

    assert_eq!(stored(&fx).await, Some(persona.clone()));
    assert!(fx.manager.personas().holds(PROJECT, &persona.task_name));
}

#[tokio::test]
async fn a_restart_gives_the_manager_the_persona_it_had() {
    let fx = agent_fixture(false).await;
    let persona = assigned(&fx).await;
    fx.manager.personas().release_session(&fx.id);
    assert!(!fx.manager.personas().holds(PROJECT, &persona.task_name));

    let reclaimed = fx.manager.reclaim_manager_persona(&fx.id).await;

    assert_eq!(reclaimed, Some(persona.clone()));
    assert!(fx.manager.personas().holds(PROJECT, &persona.task_name));
    assert_eq!(stored(&fx).await, Some(persona));
}

#[tokio::test]
async fn idle_with_no_live_staff_frees_the_name_and_working_takes_it_back() {
    let fx = agent_fixture(false).await;
    let persona = assigned(&fx).await;

    fx.agent.set_status(SessionStatus::Idle, None, None).await;
    assert!(!fx.manager.personas().holds(PROJECT, &persona.task_name));

    fx.agent
        .set_status(SessionStatus::Working, None, None)
        .await;
    assert!(fx.manager.personas().holds(PROJECT, &persona.task_name));
    assert_eq!(stored(&fx).await, Some(persona));
}

#[tokio::test]
async fn idle_with_live_staff_keeps_the_name() {
    let fx = agent_fixture(false).await;
    let persona = assigned(&fx).await;
    // The fixture goes idle before its Staff exists, which frees the name; working then holds it.
    seed_running_subagent(&fx.agent).await;
    fx.agent
        .set_status(SessionStatus::Working, None, None)
        .await;

    fx.agent.set_status(SessionStatus::Idle, None, None).await;

    assert!(fx.manager.personas().holds(PROJECT, &persona.task_name));
}

#[tokio::test]
async fn a_name_taken_meanwhile_gives_the_manager_a_new_persona() {
    let fx = agent_fixture(false).await;
    let persona = assigned(&fx).await;
    fx.manager.personas().release_session(&fx.id);
    assert!(fx
        .manager
        .personas()
        .adopt_running(PROJECT, &persona, "another-session"));

    let reclaimed = fx
        .manager
        .reclaim_manager_persona(&fx.id)
        .await
        .expect("a persona");

    assert_ne!(reclaimed.task_name, persona.task_name);
    assert!(fx.manager.personas().holds(PROJECT, &reclaimed.task_name));
    assert_eq!(stored(&fx).await, Some(reclaimed));
}

async fn working_manager_with_a_staff_name(fx: &AgentFixture) -> (Persona, Persona) {
    let persona = assigned(fx).await;
    fx.agent
        .set_status(SessionStatus::Working, None, None)
        .await;
    let staff =
        fx.manager
            .personas()
            .assign_running(PROJECT, &fx.id, Tone::Normal, &Spec::default());
    assert!(fx.manager.personas().holds(PROJECT, &persona.task_name));
    assert!(fx.manager.personas().holds(PROJECT, &staff.task_name));
    (persona, staff)
}

#[tokio::test]
async fn an_exit_or_crash_frees_the_manager_and_staff_names() {
    let fx = agent_fixture(false).await;
    let (persona, staff) = working_manager_with_a_staff_name(&fx).await;

    fx.agent
        .set_status(SessionStatus::Stopped, Some("agent-exited"), None)
        .await;

    assert!(!fx.manager.personas().holds(PROJECT, &persona.task_name));
    assert!(!fx.manager.personas().holds(PROJECT, &staff.task_name));
    assert_eq!(stored(&fx).await, Some(persona), "the stored persona stays");
}

#[tokio::test]
async fn a_failed_launch_frees_the_manager_and_staff_names() {
    let fx = agent_fixture(false).await;
    let (persona, staff) = working_manager_with_a_staff_name(&fx).await;

    fx.agent.record_start_failure("omp did not start").await;

    assert!(!fx.manager.personas().holds(PROJECT, &persona.task_name));
    assert!(!fx.manager.personas().holds(PROJECT, &staff.task_name));
}

#[tokio::test]
async fn waiting_on_the_user_keeps_the_names_because_the_process_is_alive() {
    let fx = agent_fixture(false).await;
    let (persona, staff) = working_manager_with_a_staff_name(&fx).await;

    fx.agent
        .set_status(SessionStatus::NeedsYou, None, None)
        .await;

    assert!(fx.manager.personas().holds(PROJECT, &persona.task_name));
    assert!(fx.manager.personas().holds(PROJECT, &staff.task_name));
}

#[tokio::test]
async fn working_again_keeps_the_persona_the_session_already_holds() {
    let fx = agent_fixture(false).await;
    let persona = assigned(&fx).await;

    for _ in 0..2 {
        fx.agent
            .set_status(SessionStatus::Working, None, None)
            .await;
    }

    assert_eq!(stored(&fx).await, Some(persona.clone()));
    assert!(fx
        .manager
        .personas()
        .holds_running(PROJECT, &persona.task_name, &fx.id));
}

#[tokio::test]
async fn idle_frees_only_the_managers_own_name_not_a_staff_name_the_session_holds() {
    let fx = agent_fixture(false).await;
    let (persona, staff) = working_manager_with_a_staff_name(&fx).await;

    fx.agent.set_status(SessionStatus::Idle, None, None).await;

    assert!(!fx.manager.personas().holds(PROJECT, &persona.task_name));
    assert!(fx.manager.personas().holds(PROJECT, &staff.task_name));
}

#[tokio::test]
async fn idle_never_frees_a_name_another_session_took_from_the_manager() {
    let fx = agent_fixture(false).await;
    let persona = assigned(&fx).await;
    fx.manager.personas().release_session(&fx.id);
    assert!(fx
        .manager
        .personas()
        .adopt_running(PROJECT, &persona, "another-session"));

    fx.agent.set_status(SessionStatus::Idle, None, None).await;

    assert!(fx
        .manager
        .personas()
        .holds_running(PROJECT, &persona.task_name, "another-session"));
}

#[tokio::test]
async fn personas_off_sets_no_persona_and_reclaims_none() {
    let fx = agent_fixture(false).await;
    let persona = assigned(&fx).await;
    fx.manager
        .settings
        .lock()
        .await
        .set_agent_personas(false)
        .await
        .unwrap();

    assert_eq!(fx.manager.reclaim_manager_persona(&fx.id).await, None);

    let other = agent_fixture(false).await;
    other
        .manager
        .settings
        .lock()
        .await
        .set_agent_personas(false)
        .await
        .unwrap();
    assert_eq!(
        other
            .manager
            .assign_manager_persona(&other.id, &Spec::default())
            .await,
        None
    );
    assert_eq!(stored(&other).await, None);
    assert!(!other.manager.personas().holds(PROJECT, &persona.task_name));
}

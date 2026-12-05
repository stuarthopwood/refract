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

// Personas for agents that arrive with an OMP fallback name such as `Flake2668`: Refract assigns
// one for display only; the agent's OMP id stays available elsewhere.
use super::registry::{PersonaRegistry, Spec};
use super::{Persona, Tone};

/// `^[A-Z][a-z]+[0-9]{2,6}$`, the shape of an OMP-generated agent name.
pub fn is_omp_fallback_name(name: &str) -> bool {
    let bytes = name.as_bytes();
    let letters_end = 1 + bytes
        .iter()
        .skip(1)
        .take_while(|b| b.is_ascii_lowercase())
        .count();
    let digits = &bytes[letters_end.min(bytes.len())..];
    bytes.first().is_some_and(u8::is_ascii_uppercase)
        && letters_end >= 2
        && (2..=6).contains(&digits.len())
        && digits.iter().all(u8::is_ascii_digit)
}

/// Registers a persona for `omp_name` when it is a fallback name the registry does not hold, so a
/// name Refract reserved (even one that has the fallback shape) and a name the agent chose on
/// purpose are both left alone.
pub fn assign_display_persona(
    registry: &mut PersonaRegistry,
    project: &str,
    session: &str,
    omp_name: &str,
    tone: Tone,
    spec: &Spec,
) -> Option<Persona> {
    if !is_omp_fallback_name(omp_name) || registry.holds(project, omp_name) {
        return None;
    }
    Some(registry.assign_running(project, session, tone, spec))
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use std::time::Instant;

    use super::*;

    fn registry() -> PersonaRegistry {
        PersonaRegistry::new(Arc::new(Instant::now))
    }

    #[test]
    fn omp_fallback_shapes_match() {
        // `Spec2675` has the same shape as `Flake2668`; the shape alone cannot tell a name an agent
        // chose from one OMP generated.
        for name in ["Flake2668", "Spec2675", "Ab12", "Mark123456"] {
            assert!(is_omp_fallback_name(name), "{name}");
        }
    }

    #[test]
    fn names_the_agent_chose_or_reserved_names_do_not_match() {
        for name in [
            "LaneG1600",
            "PriyaTestLead",
            "Priya",
            "flake2668",
            "Flake2",
            "Flake1234567",
            "A12",
            "Flake26x8",
            "Flake-2668",
            "",
        ] {
            assert!(!is_omp_fallback_name(name), "{name}");
        }
    }

    #[test]
    fn a_fallback_named_agent_gets_a_registered_persona() {
        let mut reg = registry();
        let spec = Spec {
            agent: Some("scout".into()),
            task: None,
        };
        let persona =
            assign_display_persona(&mut reg, "p", "s1", "Flake2668", Tone::Serious, &spec).unwrap();
        assert_eq!(persona.title, "Codebase scout");
        assert!(reg.holds("p", &persona.task_name));
        assert_eq!(reg.release_session("s1"), 1);
    }

    #[test]
    fn a_name_the_agent_chose_gets_no_persona() {
        let mut reg = registry();
        let spec = Spec::default();
        assert!(
            assign_display_persona(&mut reg, "p", "s1", "LaneG1600x", Tone::Normal, &spec)
                .is_none()
        );
        assert!(
            assign_display_persona(&mut reg, "p", "s1", "PriyaTestLead", Tone::Normal, &spec)
                .is_none()
        );
        assert_eq!(reg.release_session("s1"), 0);
    }

    #[test]
    fn a_reserved_name_is_never_treated_as_a_fallback() {
        let mut reg = registry();
        for tone in Tone::ALL {
            let total = tone.names().len();
            for persona in reg.reserve("p", total.min(8) * 3, tone, &[]) {
                assert!(
                    assign_display_persona(
                        &mut reg,
                        "p",
                        "s1",
                        &persona.task_name,
                        tone,
                        &Spec::default()
                    )
                    .is_none(),
                    "{}",
                    persona.task_name
                );
            }
        }
        assert_eq!(reg.release_session("s1"), 0);
    }
}

use std::collections::HashSet;
use std::sync::Arc;
use std::time::Instant;

use super::*;

fn registry() -> PersonaRegistry {
    PersonaRegistry::new(Arc::new(Instant::now))
}

fn task_names(answer: &Value) -> Vec<String> {
    answer["names"]
        .as_array()
        .unwrap()
        .iter()
        .map(|n| n["taskName"].as_str().unwrap().to_string())
        .collect()
}

#[test]
fn personas_off_answers_false_with_no_names_and_a_message() {
    let mut reg = registry();
    let out = answer(false, Tone::Normal, &mut reg, "p", 3, &[]);
    assert_eq!(out["personas"], false);
    assert_eq!(out["names"], json!([]));
    assert!(out["message"].as_str().unwrap().contains("off"));
    assert!(out.get("tone").is_none());
}

#[test]
fn n_names_come_back_unique_titled_and_in_the_shape_the_contract_names() {
    for tone in Tone::ALL {
        let mut reg = registry();
        let out = answer(true, tone, &mut reg, "p", 8, &[]);
        assert_eq!(out["personas"], true);
        assert_eq!(out["tone"], tone.as_str());
        let names = out["names"].as_array().unwrap();
        assert_eq!(names.len(), 8);
        for name in names {
            let task = name["taskName"].as_str().unwrap();
            assert!(task.len() <= 32, "{task}");
            assert!(
                task.chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-'),
                "{task}"
            );
            assert!(!name["displayName"].as_str().unwrap().is_empty());
            assert!(!name["title"].as_str().unwrap().is_empty());
        }
        let unique: HashSet<_> = task_names(&out).into_iter().collect();
        assert_eq!(unique.len(), 8, "{tone:?}");
    }
}

#[test]
fn two_calls_for_one_project_never_share_a_name_and_each_name_is_held() {
    let mut reg = registry();
    let first = task_names(&answer(true, Tone::Silly, &mut reg, "p", 8, &[]));
    let second = task_names(&answer(true, Tone::Silly, &mut reg, "p", 8, &[]));
    let all: HashSet<_> = first.iter().chain(&second).collect();
    assert_eq!(all.len(), 16);
    assert!(first.iter().all(|name| reg.holds("p", name)));
}

#[test]
fn for_entries_shape_the_titles_in_order() {
    let mut reg = registry();
    let specs = [
        Spec {
            agent: Some("reviewer".into()),
            task: None,
        },
        Spec {
            agent: None,
            task: Some("write the tests".into()),
        },
    ];
    let out = answer(true, Tone::Normal, &mut reg, "p", 3, &specs);
    let titles: Vec<&str> = out["names"]
        .as_array()
        .unwrap()
        .iter()
        .map(|n| n["title"].as_str().unwrap())
        .collect();
    assert_eq!(titles.len(), 3);
    assert_eq!(
        titles[0],
        crate::personas::titles::title_for(Tone::Normal, Some("reviewer"), None)
    );
    assert_eq!(
        titles[1],
        crate::personas::titles::title_for(Tone::Normal, None, Some("write the tests"))
    );
    assert_eq!(
        titles[2],
        crate::personas::titles::title_for(Tone::Normal, None, None)
    );
}

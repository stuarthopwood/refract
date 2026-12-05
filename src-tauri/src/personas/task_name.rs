// The one pure builder of a persona's `taskName`, `displayName` and `title`.
use super::Persona;

/// OMP's limit on a `task` name.
pub const MAX_LEN: usize = 32;

/// Whether `name` is safe to hand to omp as a `task` or `--agent-name` value: ASCII letters and
/// digits only, at most `MAX_LEN` long. Every name `build` makes passes; a stored or received one
/// may not.
pub fn is_valid(name: &str) -> bool {
    (1..=MAX_LEN).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_alphanumeric())
}

/// `first` is never cut; trailing title words go first, then the last one is cut to fit. `suffix`
/// is the numeral that keeps a name unique when a tone's list is exhausted and is always kept.
pub fn build(first: &str, surname: &str, title: &str, suffix: Option<u32>) -> Persona {
    let suffix_text = suffix.map(|n| n.to_string()).unwrap_or_default();
    let display_name = match suffix {
        Some(n) => format!("{first} {surname} {n}"),
        None => format!("{first} {surname}"),
    };

    let budget = MAX_LEN.saturating_sub(first.len() + suffix_text.len());
    let mut words = pascal_words(title);
    let mut total: usize = words.iter().map(String::len).sum();
    while total > budget && words.len() > 1 {
        if let Some(dropped) = words.pop() {
            total -= dropped.len();
        }
    }
    if let Some(last) = words.last_mut() {
        last.truncate(budget);
    }

    Persona {
        task_name: format!("{first}{}{suffix_text}", words.concat()),
        display_name,
        title: title.to_string(),
    }
}

/// Words split on anything that is not an ASCII letter or digit, each capitalised and lower-cased after.
fn pascal_words(title: &str) -> Vec<String> {
    title
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(|word| {
            let (head, rest) = word.split_at(1);
            format!("{}{}", head.to_ascii_uppercase(), rest.to_ascii_lowercase())
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::personas::{names_normal, names_serious, names_silly};

    #[test]
    fn a_normal_title_becomes_pascal_case_after_the_first_name() {
        let persona = build("Priya", "Shah", "Test lead", None);
        assert_eq!(persona.task_name, "PriyaTestLead");
        assert_eq!(persona.display_name, "Priya Shah");
        assert_eq!(persona.title, "Test lead");
    }

    #[test]
    fn a_numeral_suffix_lands_on_both_names_and_is_never_cut() {
        let persona = build("Priya", "Shah", "Test lead", Some(2));
        assert_eq!(persona.task_name, "PriyaTestLead2");
        assert_eq!(persona.display_name, "Priya Shah 2");

        let long = build(
            "Bartholomew",
            "Bumblesnatch",
            "Performance engineer",
            Some(12),
        );
        assert!(long.task_name.ends_with("12"), "{}", long.task_name);
        assert!(long.task_name.len() <= MAX_LEN);
        assert!(long.task_name.starts_with("Bartholomew"));
    }

    #[test]
    fn punctuation_and_non_ascii_in_a_title_are_dropped_from_the_task_name_only() {
        let persona = build("Sam", "Taylor", "QA/UX, lead (2nd) caf\u{e9}", None);
        assert_eq!(persona.task_name, "SamQaUxLead2ndCaf");
        assert_eq!(persona.title, "QA/UX, lead (2nd) caf\u{e9}");
        assert!(persona.task_name.chars().all(|c| c.is_ascii_alphanumeric()));
    }

    #[test]
    fn trailing_title_words_are_dropped_before_the_last_one_is_cut() {
        // "Bartholomew" is 11 characters, leaving 21 for the title.
        let persona = build(
            "Bartholomew",
            "Bumblesnatch",
            "Chief tinkerer extraordinaire",
            None,
        );
        assert_eq!(persona.task_name, "BartholomewChiefTinkerer");
        assert_eq!(persona.title, "Chief tinkerer extraordinaire");

        let cut = build(
            "Bartholomew",
            "Bumblesnatch",
            "Extraordinarilyverylongword",
            None,
        );
        assert_eq!(cut.task_name.len(), MAX_LEN);
        assert_eq!(cut.task_name, "BartholomewExtraordinarilyverylo");
    }

    #[test]
    fn an_empty_title_leaves_just_the_first_name() {
        assert_eq!(build("Sam", "Taylor", "", None).task_name, "Sam");
        assert_eq!(build("Sam", "Taylor", " - ", Some(3)).task_name, "Sam3");
    }

    #[test]
    fn the_longest_list_name_with_the_longest_title_still_fits() {
        let longest_first = [
            names_serious::NAMES,
            names_normal::NAMES,
            names_silly::NAMES,
        ]
        .concat()
        .into_iter()
        .max_by_key(|(first, _)| first.len())
        .unwrap();
        let title = "Accessibility auditor and performance engineer extraordinaire";
        for suffix in [None, Some(2), Some(120)] {
            let persona = build(longest_first.0, longest_first.1, title, suffix);
            assert!(persona.task_name.len() <= MAX_LEN, "{}", persona.task_name);
            assert!(persona.task_name.starts_with(longest_first.0));
            assert!(persona.task_name.chars().all(|c| c.is_ascii_alphanumeric()));
        }
    }

    #[test]
    fn every_listed_name_builds_a_valid_task_name_for_every_title_length() {
        let titles = [
            "",
            "Staff",
            "Accessibility auditor and performance engineer",
        ];
        for list in [
            names_serious::NAMES,
            names_normal::NAMES,
            names_silly::NAMES,
        ] {
            for (first, surname) in list {
                for title in titles {
                    let name = build(first, surname, title, None).task_name;
                    assert!(name.len() <= MAX_LEN, "{name}");
                    assert!(name.starts_with(first), "{name}");
                }
            }
        }
    }

    #[test]
    fn only_short_ascii_alphanumeric_names_are_valid() {
        let longest = "a".repeat(MAX_LEN);
        let too_long = "a".repeat(MAX_LEN + 1);
        for good in ["Sam", "PriyaTestLead2", longest.as_str()] {
            assert!(is_valid(good), "{good}");
        }
        for bad in [
            "",
            "Priya Shah",
            "Priya-Lead",
            "--flag",
            "Sam\n",
            "caf\u{e9}",
            too_long.as_str(),
        ] {
            assert!(!is_valid(bad), "{bad:?}");
        }
    }
}

// Refract rules file. Passed to `omp` by path so its text is not quoted on the Windows command line.

use std::io;
use std::path::{Path, PathBuf};

pub const FILE_NAME: &str = "refract-rules.md";
const RULES: &str = include_str!("../../../resources/refract-rules.md");
const STACK_RULES: &str = include_str!("../../../resources/refract-stack-rules.md");
const STAFF_RULES: &str = include_str!("../../../resources/refract-staff-rules.md");

fn content(stacked: bool, staff_names: bool) -> String {
    let mut text = RULES.to_string();
    if stacked {
        text.push_str(STACK_RULES);
    }
    if staff_names {
        text.push_str(STAFF_RULES);
    }
    text
}

/// One file whatever the blocks, so there is still a single `--append-system-prompt` flag; the blocks follow the `stackedPullRequests` setting (#1867) and the agent personas setting (#2675).
pub async fn write(dir: &Path, stacked: bool, staff_names: bool) -> io::Result<PathBuf> {
    let file = dir.join(FILE_NAME);
    super::write_atomic_if_changed(&file, content(stacked, staff_names).as_bytes()).await?;
    Ok(file)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The block's start; it runs to the end of the file.
    const BLOCK_HEADING: &str = "## Pick the right way to delegate";
    /// The staff block's heading.
    const STAFF_MARKER: &str = "## Name your subagents";

    #[test]
    fn shipped_rules_stay_within_their_size_bound() {
        assert!((1000..=2900).contains(&RULES.len()));
    }

    #[test]
    fn the_rule_of_thumb_block_names_the_three_way_choice_within_900_chars() {
        let block = &RULES[RULES.find(BLOCK_HEADING).expect("block heading")..];
        assert!(block.chars().count() <= 900, "{}", block.chars().count());
        for term in [
            "subagent",
            "background agents",
            "child Session",
            "refract_create_session",
        ] {
            assert!(block.contains(term), "{term}");
        }
    }

    #[test]
    fn the_rules_name_every_end_tool_and_say_delete_always_asks() {
        for tool in crate::agent_tools::sessions_end::EndTool::ALL {
            assert!(RULES.contains(tool.name()), "{}", tool.name());
        }
        assert!(RULES.contains("Delete always asks"));
    }

    #[test]
    fn stack_block_is_present_only_when_stacked() {
        assert!(content(true, false).contains("gh stack submit --auto"));
        assert!(!content(false, false).contains("gh stack"));
        assert!(!content(true, false).contains(STAFF_MARKER));
        assert!(STACK_RULES.len() < 1500);
    }

    #[test]
    fn staff_block_is_present_only_when_personas_are_on_and_names_the_tool() {
        for stacked in [false, true] {
            let on = content(stacked, true);
            assert!(on.contains(STAFF_MARKER));
            assert!(on.contains("refract_staff_names"));
            assert!(on.contains("taskName"));
            assert!(!content(stacked, false).contains("refract_staff_names"));
        }
        assert!(STAFF_RULES.len() < 1200);
    }

    #[tokio::test]
    async fn the_file_is_rewritten_when_the_toggle_flips() {
        let dir = std::env::temp_dir().join(format!("refract-rules-stack-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = write(&dir, true, true).await.unwrap();
        assert!(std::fs::read_to_string(&path).unwrap().contains("gh stack"));
        write(&dir, false, true).await.unwrap();
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(!text.contains("gh stack") && text.contains(STAFF_MARKER));
        write(&dir, false, false).await.unwrap();
        assert!(!std::fs::read_to_string(&path)
            .unwrap()
            .contains(STAFF_MARKER));
        let _ = std::fs::remove_dir_all(&dir);
    }
}

// Turns `omp commit --dry-run` stdout into a subject and body, or a typed failure. Pure, so the
// fallback and split-plan shapes that must never fill the commit box are pinned by unit tests.

const MARKER: &str = "Generated commit message:";
const SPLIT_PLAN: &str = "Split commit plan";
const WARNINGS: &str = "Warnings:";
/// `omp` writes this to stderr when its message failed its own validation.
const MANUAL_CORRECTION: &str = "requires manual correction";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommitMessage {
    pub subject: String,
    pub body: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CommitMessageFailure {
    NoMarker,
    /// `omp` gave up on the model and printed a `Warnings:` block with a canned message.
    Fallback,
    Placeholder,
    SplitPlan,
}

impl CommitMessageFailure {
    pub fn user_message(self) -> &'static str {
        match self {
            Self::NoMarker => "The model did not return a commit message.",
            Self::Fallback => {
                "The model could not describe these changes, so no message was written."
            }
            Self::Placeholder => {
                "The model returned an empty placeholder, so no message was written."
            }
            Self::SplitPlan => {
                "The model proposed several commits instead of one message, so none was written."
            }
        }
    }
}

/// Progress lines carry private-use icon glyphs; they are never part of the message.
fn is_progress_line(line: &str) -> bool {
    line.chars().any(|c| ('\u{E000}'..='\u{F8FF}').contains(&c))
}

/// A subject with no summary after the type (`feat:`) or an unfilled `<...>` template slot.
fn is_placeholder(subject: &str) -> bool {
    let subject = subject.trim();
    if subject.is_empty() || (subject.starts_with('<') && subject.ends_with('>')) {
        return true;
    }
    match subject.split_once(':') {
        Some((_, summary)) => summary.trim().is_empty(),
        None => false,
    }
}

/// `omp` flagged its own message on stderr; the stdout text is then not safe to use.
pub fn stderr_flags_invalid_message(stderr: &str) -> bool {
    stderr.contains(MANUAL_CORRECTION)
}

pub fn parse_commit_message(stdout: &str) -> Result<CommitMessage, CommitMessageFailure> {
    if stdout.contains(SPLIT_PLAN) {
        return Err(CommitMessageFailure::SplitPlan);
    }
    if stdout.lines().any(|line| line.trim_end() == WARNINGS) {
        return Err(CommitMessageFailure::Fallback);
    }
    let at = stdout.rfind(MARKER).ok_or(CommitMessageFailure::NoMarker)?;
    let message: Vec<&str> = stdout[at + MARKER.len()..]
        .lines()
        .filter(|line| !is_progress_line(line))
        .map(str::trim_end)
        .collect();
    let first = message.iter().position(|line| !line.trim().is_empty());
    let Some(first) = first else {
        return Err(CommitMessageFailure::Placeholder);
    };
    let subject = message[first].trim().to_string();
    if is_placeholder(&subject) {
        return Err(CommitMessageFailure::Placeholder);
    }
    let body = message[first + 1..].join("\n").trim().to_string();
    Ok(CommitMessage { subject, body })
}

#[cfg(test)]
#[path = "commit_message_parse_tests.rs"]
mod tests;

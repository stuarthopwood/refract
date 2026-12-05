// `/director` typed in the composer (#2672): bare turns Director mode on, `off` returns to Interactive,
// anything else turns it on and is sent as the next prompt. Never forwarded to omp.

use crate::session::working_mode::{enter_director, is_director, set_mode, Entered};
use crate::session::SessionAgent;

use super::IpcError;

#[derive(Debug, PartialEq, Eq)]
pub(super) enum Command<'a> {
    On,
    Off,
    OnThenSend(&'a str),
}

/// Only a lone `off` leaves; `off` followed by more text is a prompt that happens to start with it.
pub(super) fn parse(rest: &str) -> Command<'_> {
    let rest = rest.trim();
    if rest.is_empty() {
        Command::On
    } else if rest.eq_ignore_ascii_case("off") {
        Command::Off
    } else {
        Command::OnThenSend(rest)
    }
}

/// Applies the command. `Some(prompt)` is the text the caller sends once Director is on.
pub(super) async fn apply(agent: &SessionAgent, rest: &str) -> Result<Option<String>, IpcError> {
    let to_ipc = |err: crate::session::AgentError| IpcError::new(err.code, err.message);
    match parse(rest) {
        Command::Off => {
            // Another mode is not Director's to switch off.
            if is_director(agent).await {
                set_mode(agent, "interactive").await.map_err(to_ipc)?;
            }
            Ok(None)
        }
        Command::On => {
            enter_director(agent).await.map_err(to_ipc)?;
            Ok(None)
        }
        Command::OnThenSend(prompt) => match enter_director(agent).await.map_err(to_ipc)? {
            Entered::Ready => Ok(Some(prompt.to_string())),
            // Sent now, the text would run on the unrestricted process; the mode itself is already recorded.
            Entered::AfterTurn => Err(IpcError::new(
                "director-after-turn",
                "The Session is working, so Director mode starts when the turn ends. Send your message again then.",
            )),
        },
    }
}

#[cfg(test)]
#[path = "director_command.test.rs"]
mod tests;

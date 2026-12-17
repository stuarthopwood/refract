//! Cloud-synthesised speech: one `playAudio` chunk handed to the speech queue. A child of
//! `session` so it can reach the session's speech output and error path.

use std::io::{self, Write};

use super::Session;
use crate::capture::Capture;
use crate::protocol::{decode_pcm16, Command, ErrorCode};

impl<C: Capture, O: Write, L: Write> Session<C, O, L> {
    /// Queues the chunk; a malformed one, or one with no speech engine, is answered with an error.
    pub(super) fn play_audio(&mut self, id: u64, chunk: Command) -> io::Result<()> {
        let Command::PlayAudio {
            reply_id,
            index,
            sample_rate,
            seq,
            last,
            pcm,
            ..
        } = chunk
        else {
            return Ok(());
        };
        let played = match (decode_pcm16(&pcm), self.speech.as_mut()) {
            (Err(message), _) => Err(message),
            (Ok(_), None) => Err("spoken replies are not available".to_owned()),
            (Ok(samples), Some(speech)) => {
                speech.play_audio(id, reply_id, index, sample_rate, seq, last, samples)
            }
        };
        match played {
            Ok(()) => Ok(()),
            Err(message) => self.error(Some(id), ErrorCode::Internal, message),
        }
    }
}

//! What the session loop waits on: command lines from stdin, and the events and log lines of the
//! worker threads, all funnelled into one channel so the loop stays the only writer of stdout.

use std::io::{BufRead, Read};
use std::sync::mpsc::Sender;

use crate::protocol::Event;
use crate::worker::Reply;

/// The longest command line, newline included, that is parsed. Real commands are a few hundred
/// bytes; the cap keeps a runaway writer from growing the line buffer without bound.
pub(crate) const MAX_LINE_BYTES: usize = 64 * 1024;

pub(crate) enum Msg {
    Line(Vec<u8>),
    /// A line past `MAX_LINE_BYTES`; the bytes were dropped unread.
    OverlongLine,
    InputClosed,
    Worker(Reply),
    Speech(Event),
    Note(String),
}

pub(crate) fn read_commands(mut input: impl BufRead, messages: Sender<Msg>) {
    let mut line = Vec::new();
    // True while the rest of an over-long line, already reported, is still being thrown away.
    let mut skipping = false;
    loop {
        // One byte past the cap tells a line that fits exactly from one that overflows.
        match (&mut input)
            .take(MAX_LINE_BYTES as u64 + 1)
            .read_until(b'\n', &mut line)
        {
            Ok(0) | Err(_) => break,
            Ok(_) => {
                let ended = line.last() == Some(&b'\n');
                let msg = if skipping {
                    skipping = !ended;
                    None
                } else if line.len() > MAX_LINE_BYTES {
                    skipping = !ended;
                    Some(Msg::OverlongLine)
                } else {
                    Some(Msg::Line(std::mem::take(&mut line)))
                };
                line.clear();
                if let Some(msg) = msg {
                    if messages.send(msg).is_err() {
                        return;
                    }
                }
            }
        }
    }
    let _ = messages.send(Msg::InputClosed);
}

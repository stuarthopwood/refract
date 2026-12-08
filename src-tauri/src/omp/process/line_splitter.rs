// Splits the child's stdout bytes into lines, refusing any line of `max` bytes or more.

/// Capacity kept after an oversized line is dropped, so one huge line does not pin its memory.
const RETAINED_CAPACITY: usize = 64 * 1024;

/// Buffers stdout reads and hands each complete, non-empty line to a callback.
pub(super) struct LineSplitter {
    buf: Vec<u8>,
    // Bytes before this index are known newline-free, so a long line is not rescanned per read.
    scanned: usize,
    // Set once an unterminated line passes `max`; its rest is skipped up to the next newline.
    discarding: bool,
    max: u64,
}

impl LineSplitter {
    pub(super) fn new(max: u64) -> Self {
        LineSplitter {
            buf: Vec::new(),
            scanned: 0,
            discarding: false,
            max,
        }
    }

    /// Feeds `bytes`; calls `on_line` with each trimmed non-empty line that is under the ceiling.
    pub(super) fn push(&mut self, bytes: &[u8], mut on_line: impl FnMut(&str)) {
        self.buf.extend_from_slice(bytes);
        while let Some(rel) = self.buf[self.scanned..].iter().position(|&b| b == b'\n') {
            let pos = self.scanned + rel;
            if self.discarding {
                self.discarding = false;
            } else if pos as u64 >= self.max {
                log::error!(
                    "OmpProcess: dropping a stdout line of {pos} bytes (ceiling {})",
                    self.max
                );
            } else {
                let line = String::from_utf8_lossy(&self.buf[..pos]);
                let trimmed = line.trim();
                if !trimmed.is_empty() {
                    on_line(trimmed);
                }
            }
            // Positions shift after this drain, so the next search restarts from the front.
            self.buf.drain(..=pos);
            self.scanned = 0;
        }
        if self.discarding || self.buf.len() as u64 >= self.max {
            if !self.discarding {
                log::error!(
                    "OmpProcess: stdout buffered {} bytes with no newline (ceiling {}); dropping",
                    self.buf.len(),
                    self.max
                );
                self.discarding = true;
            }
            self.buf.clear();
            self.buf.shrink_to(RETAINED_CAPACITY);
        }
        self.scanned = self.buf.len();
    }
}

#[cfg(test)]
#[path = "line_splitter.test.rs"]
mod tests;

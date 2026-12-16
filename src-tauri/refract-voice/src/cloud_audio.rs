//! Reassembles the `playAudio` chunks of one cloud-synthesized sentence into a single clip, so the
//! speech queue plays it as one job and reports one `speakDone`.

/// Longest sentence the sidecar will buffer, in seconds; a bigger one is a host fault, not speech.
pub const MAX_SENTENCE_SECONDS: u64 = 60;

/// A whole sentence ready to play.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AudioSentence {
    pub reply_id: String,
    pub index: u32,
    pub sample_rate: u32,
    pub pcm: Vec<i16>,
}

/// One chunk of a sentence, as `playAudio` carries it.
#[derive(Debug)]
pub struct Chunk {
    pub reply_id: String,
    pub index: u32,
    pub sample_rate: u32,
    pub seq: u32,
    pub last: bool,
    pub pcm: Vec<i16>,
}

/// Collects chunks until the one marked `last`. A refusal drops the half-built sentence.
#[derive(Debug, Default)]
pub struct Assembler {
    partial: Option<AudioSentence>,
    next_seq: u32,
}

impl Assembler {
    /// Takes the next chunk. `Ok(Some(_))` is a finished sentence, `Ok(None)` means more follow.
    pub fn push(&mut self, chunk: Chunk) -> Result<Option<AudioSentence>, String> {
        let result = self.accept(chunk);
        if result.is_err() {
            self.reset();
        }
        result
    }

    /// Drops the half-built sentence.
    pub fn reset(&mut self) {
        self.partial = None;
        self.next_seq = 0;
    }

    /// The sentence being built, so a stop can name it in its `speakDone`.
    pub fn pending(&self) -> Option<(&str, u32)> {
        self.partial
            .as_ref()
            .map(|sentence| (sentence.reply_id.as_str(), sentence.index))
    }

    fn accept(&mut self, chunk: Chunk) -> Result<Option<AudioSentence>, String> {
        if chunk.sample_rate == 0 {
            return Err("the audio sample rate is zero".to_owned());
        }
        let mut sentence = match self.partial.take() {
            Some(sentence) => {
                if sentence.reply_id != chunk.reply_id || sentence.index != chunk.index {
                    return Err("an audio chunk arrived for another sentence".to_owned());
                }
                if sentence.sample_rate != chunk.sample_rate {
                    return Err("the audio sample rate changed mid-sentence".to_owned());
                }
                sentence
            }
            None => AudioSentence {
                reply_id: chunk.reply_id.clone(),
                index: chunk.index,
                sample_rate: chunk.sample_rate,
                pcm: Vec::new(),
            },
        };
        if chunk.seq != self.next_seq {
            return Err(format!(
                "audio chunk {} arrived where chunk {} was expected",
                chunk.seq, self.next_seq
            ));
        }
        let limit = u64::from(sentence.sample_rate) * MAX_SENTENCE_SECONDS;
        if (sentence.pcm.len() + chunk.pcm.len()) as u64 > limit {
            return Err(format!(
                "the sentence is longer than {MAX_SENTENCE_SECONDS} seconds"
            ));
        }
        sentence.pcm.extend_from_slice(&chunk.pcm);
        if !chunk.last {
            self.next_seq += 1;
            self.partial = Some(sentence);
            return Ok(None);
        }
        self.next_seq = 0;
        if sentence.pcm.is_empty() {
            return Err("the sentence has no audio".to_owned());
        }
        Ok(Some(sentence))
    }
}

#[cfg(test)]
#[path = "cloud_audio.test.rs"]
mod tests;

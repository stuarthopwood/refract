// Decodes Gemini speech audio (WAV or headerless L16) to mono 16-bit PCM and builds WAV uploads.
use super::GeminiError;

/// A synthesised sentence longer than this is refused.
pub const MAX_SECONDS: usize = 60;
/// Cap on decoded audio bytes, so a hostile or broken answer cannot exhaust memory.
pub const MAX_DECODED_BYTES: usize = 16 * 1024 * 1024;
/// Gemini TTS answers at 24 kHz when an L16 MIME type carries no rate.
const DEFAULT_L16_RATE: u32 = 24_000;
/// Rates a clip may claim; anything else is a corrupt header, not audio the player can use.
pub const SAMPLE_RATES: std::ops::RangeInclusive<u32> = 8_000..=96_000;

/// Mono 16-bit little-endian PCM at `sample_rate`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AudioClip {
    pub sample_rate: u32,
    pub pcm: Vec<u8>,
}

impl AudioClip {
    /// A clip of 1 to 60 seconds at 8 to 96 kHz; an odd byte count, other rate or empty audio is unreadable.
    pub fn new(sample_rate: u32, pcm: Vec<u8>) -> Result<Self, GeminiError> {
        if pcm.len() > MAX_DECODED_BYTES {
            return Err(GeminiError::AudioTooLarge);
        }
        if !SAMPLE_RATES.contains(&sample_rate) || pcm.is_empty() || !pcm.len().is_multiple_of(2) {
            return Err(GeminiError::UnreadableAudio);
        }
        if pcm.len() / 2 > sample_rate as usize * MAX_SECONDS {
            return Err(GeminiError::AudioTooLarge);
        }
        Ok(Self { sample_rate, pcm })
    }

    /// Length of the clip in seconds.
    pub fn seconds(&self) -> f64 {
        (self.pcm.len() / 2) as f64 / f64::from(self.sample_rate)
    }
}

/// A complete mono 16-bit WAV file around `pcm`.
pub fn encode_wav(sample_rate: u32, pcm: &[u8]) -> Vec<u8> {
    let data_len = pcm.len() as u32;
    let mut wav = Vec::with_capacity(44 + pcm.len());
    wav.extend_from_slice(b"RIFF");
    wav.extend_from_slice(&(36 + data_len).to_le_bytes());
    wav.extend_from_slice(b"WAVEfmt ");
    wav.extend_from_slice(&16u32.to_le_bytes());
    wav.extend_from_slice(&1u16.to_le_bytes());
    wav.extend_from_slice(&1u16.to_le_bytes());
    wav.extend_from_slice(&sample_rate.to_le_bytes());
    // Saturates for a rate no reader accepts, so building the header never overflows.
    wav.extend_from_slice(&sample_rate.saturating_mul(2).to_le_bytes());
    wav.extend_from_slice(&2u16.to_le_bytes());
    wav.extend_from_slice(&16u16.to_le_bytes());
    wav.extend_from_slice(b"data");
    wav.extend_from_slice(&data_len.to_le_bytes());
    wav.extend_from_slice(pcm);
    wav
}

/// Decodes `bytes` by MIME type: `audio/wav` or `audio/L16` (rate from `rate=`, else 24 kHz).
pub fn decode_audio(mime: &str, bytes: &[u8]) -> Result<AudioClip, GeminiError> {
    if bytes.len() > MAX_DECODED_BYTES {
        return Err(GeminiError::AudioTooLarge);
    }
    let mime = mime.to_ascii_lowercase();
    let mut parts = mime.split(';');
    match parts.next().unwrap_or("").trim() {
        "audio/wav" | "audio/x-wav" | "audio/wave" => decode_wav(bytes),
        "audio/l16" => {
            let rate = l16_rate(parts)?;
            AudioClip::new(rate, bytes.to_vec())
        }
        _ => Err(GeminiError::UnreadableAudio),
    }
}

fn l16_rate<'a>(params: impl Iterator<Item = &'a str>) -> Result<u32, GeminiError> {
    for param in params {
        if let Some(value) = param.trim().strip_prefix("rate=") {
            return value.parse().map_err(|_| GeminiError::UnreadableAudio);
        }
    }
    Ok(DEFAULT_L16_RATE)
}

fn le_u16(b: &[u8]) -> u16 {
    u16::from_le_bytes([b[0], b[1]])
}

fn le_u32(b: &[u8]) -> u32 {
    u32::from_le_bytes([b[0], b[1], b[2], b[3]])
}

fn decode_wav(bytes: &[u8]) -> Result<AudioClip, GeminiError> {
    let bad = GeminiError::UnreadableAudio;
    if bytes.len() < 12 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err(bad);
    }
    let mut pos = 12;
    let mut format: Option<(u16, u16, u32, u16)> = None;
    while pos + 8 <= bytes.len() {
        let id = &bytes[pos..pos + 4];
        let size = le_u32(&bytes[pos + 4..pos + 8]) as usize;
        let body = pos + 8;
        if id == b"fmt " {
            let chunk = bytes
                .get(body..body + 16)
                .ok_or(GeminiError::UnreadableAudio)?;
            format = Some((
                le_u16(&chunk[0..2]),
                le_u16(&chunk[2..4]),
                le_u32(&chunk[4..8]),
                le_u16(&chunk[14..16]),
            ));
        } else if id == b"data" {
            let (tag, channels, rate, bits) = format.ok_or(GeminiError::UnreadableAudio)?;
            if tag != 1 || channels != 1 || bits != 16 {
                return Err(bad);
            }
            // A data chunk that claims more than the file holds is a cut-off download.
            let end = body
                .checked_add(size)
                .filter(|end| *end <= bytes.len())
                .ok_or(GeminiError::UnreadableAudio)?;
            return AudioClip::new(rate, bytes[body..end].to_vec());
        }
        pos = body + size + (size & 1);
    }
    Err(bad)
}

#[cfg(test)]
#[path = "audio.test.rs"]
mod tests;

//! Reads the reference clip for voice cloning: a RIFF/WAVE file of integer or float PCM, mixed
//! down to mono `f32`. Only what a user's recording is likely to hold is supported.

/// A decoded clip: mono samples in `[-1, 1]` and the rate they were recorded at.
#[derive(Debug, Clone, PartialEq)]
pub struct Clip {
    pub samples: Vec<f32>,
    pub sample_rate: u32,
}

const FORMAT_PCM: u16 = 1;
const FORMAT_FLOAT: u16 = 3;
const FORMAT_EXTENSIBLE: u16 = 0xFFFE;

struct Format {
    tag: u16,
    channels: usize,
    sample_rate: u32,
    bits: u16,
}

fn le16(b: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_le_bytes(b.get(at..at + 2)?.try_into().ok()?))
}

fn le32(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(b.get(at..at + 4)?.try_into().ok()?))
}

fn parse_format(chunk: &[u8]) -> Result<Format, &'static str> {
    let truncated = "the fmt chunk is truncated";
    let mut tag = le16(chunk, 0).ok_or(truncated)?;
    if tag == FORMAT_EXTENSIBLE {
        // The real format is the first two bytes of the sub-format GUID.
        tag = le16(chunk, 24).ok_or(truncated)?;
    }
    Ok(Format {
        tag,
        channels: usize::from(le16(chunk, 2).ok_or(truncated)?),
        sample_rate: le32(chunk, 4).ok_or(truncated)?,
        bits: le16(chunk, 14).ok_or(truncated)?,
    })
}

fn decode_sample(format: &Format, bytes: &[u8]) -> Option<f32> {
    Some(match (format.tag, format.bits) {
        (FORMAT_PCM, 16) => f32::from(i16::from_le_bytes(bytes.try_into().ok()?)) / 32_768.0,
        (FORMAT_PCM, 24) => {
            let value = i32::from_le_bytes([0, bytes[0], bytes[1], bytes[2]]) >> 8;
            value as f32 / 8_388_608.0
        }
        (FORMAT_PCM, 32) => i32::from_le_bytes(bytes.try_into().ok()?) as f32 / 2_147_483_648.0,
        (FORMAT_FLOAT, 32) => f32::from_le_bytes(bytes.try_into().ok()?),
        _ => return None,
    })
}

/// Decodes `bytes` as a WAV file. The error is a short reason for the log, never file content.
pub fn parse(bytes: &[u8]) -> Result<Clip, &'static str> {
    if bytes.len() < 12 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("not a RIFF/WAVE file");
    }
    let mut format = None;
    let mut data = None;
    let mut at = 12;
    while at + 8 <= bytes.len() {
        let id = &bytes[at..at + 4];
        let declared = le32(bytes, at + 4).ok_or("truncated chunk header")? as usize;
        let start = at + 8;
        // A recorder that streams to disk leaves the data size at zero or too large.
        let end = start.saturating_add(declared).min(bytes.len());
        match id {
            b"fmt " => format = Some(parse_format(&bytes[start..end])?),
            b"data" => data = Some(&bytes[start..end]),
            _ => {}
        }
        // Chunks are padded to an even length.
        at = end + (declared & 1);
    }
    let format = format.ok_or("no fmt chunk")?;
    let data = data.ok_or("no data chunk")?;
    if format.channels == 0 || format.sample_rate == 0 {
        return Err("the fmt chunk reports zero channels or a zero rate");
    }
    let width = usize::from(format.bits / 8);
    if width == 0 || decode_sample(&format, &vec![0; width]).is_none() {
        return Err("unsupported sample format");
    }
    let frame = width * format.channels;
    let samples = data
        .chunks_exact(frame)
        .map(|frame_bytes| {
            let sum: f32 = frame_bytes
                .chunks_exact(width)
                .filter_map(|b| decode_sample(&format, b))
                .sum();
            sum / format.channels as f32
        })
        .collect();
    Ok(Clip {
        samples,
        sample_rate: format.sample_rate,
    })
}

#[cfg(test)]
#[path = "wav.test.rs"]
mod tests;

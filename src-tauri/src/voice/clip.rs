//! The reply-voice clip (#2502): checks that a picked file is a usable WAV recording of the
//! speaker, and keeps one copy of it under the app data folder. Only the header is read here;
//! the sidecar decodes the audio itself.

use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use serde::Serialize;

use super::error::VoiceError;
use super::{reference_clip_path, reference_dir};

/// A clip shorter than this is too little speech to copy a voice from.
pub const MIN_CLIP_MS: u64 = 1_000;
/// Larger files are refused before they are read.
pub const MAX_CLIP_BYTES: u64 = 20 * 1024 * 1024;

const FORMAT_PCM: u16 = 1;
const FORMAT_FLOAT: u16 = 3;
const FORMAT_EXTENSIBLE: u16 = 0xFFFE;

/// Why a clip was refused; each is a distinct message for the settings row.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ClipReason {
    NotWav,
    Truncated,
    UnsupportedFormat,
    Empty,
    TooShort,
    TooLarge,
    Unreadable,
}

impl ClipReason {
    fn message(self) -> &'static str {
        match self {
            Self::NotWav => "That file is not a WAV recording.",
            Self::Truncated => "That WAV file is cut short and cannot be read.",
            Self::UnsupportedFormat => {
                "That WAV file uses a format that is not supported. Use 16, 24 or 32-bit PCM, or float."
            }
            Self::Empty => "That WAV file holds no audio.",
            Self::TooShort => "That recording is under one second long. Pick a longer one.",
            Self::TooLarge => "That file is over 20 MB. Pick a shorter recording.",
            Self::Unreadable => "That file could not be read.",
        }
    }
}

impl From<ClipReason> for VoiceError {
    fn from(reason: ClipReason) -> Self {
        VoiceError::ClipInvalid(reason.message().to_owned())
    }
}

/// The clip as the renderer sees it: the name it was picked under and its stored size.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ClipInfo {
    pub name: String,
    pub bytes: u64,
}

fn le_u16(bytes: &[u8]) -> u16 {
    u16::from_le_bytes([bytes[0], bytes[1]])
}

fn le_u32(bytes: &[u8]) -> u32 {
    u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]])
}

fn read_exact_or(reader: &mut impl Read, buf: &mut [u8]) -> Result<(), ClipReason> {
    reader.read_exact(buf).map_err(|err| match err.kind() {
        io::ErrorKind::UnexpectedEof => ClipReason::Truncated,
        _ => ClipReason::Unreadable,
    })
}

#[derive(Debug, Clone, Copy)]
struct Format {
    tag: u16,
    channels: u16,
    sample_rate: u32,
    block_align: u16,
    bits: u16,
}

impl Format {
    fn parse(chunk: &[u8]) -> Result<Self, ClipReason> {
        if chunk.len() < 16 {
            return Err(ClipReason::Truncated);
        }
        let mut tag = le_u16(chunk);
        if tag == FORMAT_EXTENSIBLE {
            // The real format is the first two bytes of the sub-format GUID.
            if chunk.len() < 26 {
                return Err(ClipReason::Truncated);
            }
            tag = le_u16(&chunk[24..]);
        }
        Ok(Self {
            tag,
            channels: le_u16(&chunk[2..]),
            sample_rate: le_u32(&chunk[4..]),
            block_align: le_u16(&chunk[12..]),
            bits: le_u16(&chunk[14..]),
        })
    }

    fn supported(&self) -> bool {
        let sample_ok = match self.tag {
            FORMAT_PCM => matches!(self.bits, 16 | 24 | 32),
            FORMAT_FLOAT => matches!(self.bits, 32 | 64),
            _ => false,
        };
        sample_ok
            && self.channels > 0
            && self.sample_rate > 0
            && u32::from(self.block_align) >= u32::from(self.channels) * u32::from(self.bits / 8)
    }
}

/// Reads the RIFF header and chunk list and returns the clip's length in milliseconds. A data
/// chunk that claims more than the file holds counts for the bytes actually there.
pub fn wav_duration_ms<R: Read + Seek>(reader: &mut R, file_len: u64) -> Result<u64, ClipReason> {
    let mut head = [0u8; 12];
    read_exact_or(reader, &mut head)?;
    if &head[..4] != b"RIFF" || &head[8..] != b"WAVE" {
        return Err(ClipReason::NotWav);
    }
    let mut format = None;
    let mut position = 12u64;
    loop {
        let mut chunk_head = [0u8; 8];
        read_exact_or(reader, &mut chunk_head)?;
        position += 8;
        let size = u64::from(le_u32(&chunk_head[4..]));
        match &chunk_head[..4] {
            b"fmt " => {
                if size > 64 {
                    return Err(ClipReason::Unreadable);
                }
                let mut chunk = vec![0u8; size as usize];
                read_exact_or(reader, &mut chunk)?;
                format = Some(Format::parse(&chunk)?);
            }
            b"data" => {
                let format = format.ok_or(ClipReason::Truncated)?;
                if !format.supported() {
                    return Err(ClipReason::UnsupportedFormat);
                }
                let available = file_len.saturating_sub(position);
                let data = size.min(available);
                if data == 0 {
                    return Err(ClipReason::Empty);
                }
                let frames = data / u64::from(format.block_align);
                return Ok(frames * 1_000 / u64::from(format.sample_rate));
            }
            _ => {
                reader
                    .seek(SeekFrom::Current(size as i64))
                    .map_err(|_| ClipReason::Unreadable)?;
            }
        }
        // Chunks are padded to an even length.
        let skip = size % 2;
        position += size + skip;
        if skip == 1 {
            reader
                .seek(SeekFrom::Current(1))
                .map_err(|_| ClipReason::Unreadable)?;
        }
        if position >= file_len {
            return Err(ClipReason::Truncated);
        }
    }
}

/// Checks the file at `path` without copying it. Returns its length in milliseconds.
pub fn validate(path: &Path) -> Result<u64, ClipReason> {
    let mut file = File::open(path).map_err(|_| ClipReason::Unreadable)?;
    let len = file.metadata().map_err(|_| ClipReason::Unreadable)?.len();
    if len > MAX_CLIP_BYTES {
        return Err(ClipReason::TooLarge);
    }
    let millis = wav_duration_ms(&mut file, len)?;
    if millis < MIN_CLIP_MS {
        return Err(ClipReason::TooShort);
    }
    Ok(millis)
}

/// Validates `source` and stores it as `voice/reference/voice.wav`. The copy goes to a temp file
/// first and is renamed over the old clip, so a failed pick keeps the previous voice. Returns the
/// original file name, the only part of the source path that is kept.
pub fn install(source: &Path, data_dir: &Path) -> Result<String, VoiceError> {
    validate(source)?;
    let name = source
        .file_name()
        .and_then(|name| name.to_str())
        .filter(|name| crate::store::settings::voice::is_valid_clip_name(name))
        .ok_or_else(|| VoiceError::ClipInvalid("That file name cannot be stored.".to_owned()))?
        .to_owned();
    let dir = reference_dir(data_dir);
    let target = reference_clip_path(data_dir);
    let staging = staging_path(&target);
    // The file was checked by name, so it can grow (or be swapped) before it is read again; the
    // copy itself enforces the cap.
    let copied = fs::create_dir_all(&dir)
        .and_then(|()| File::open(source))
        .and_then(|file| copy_capped(file, &staging, MAX_CLIP_BYTES));
    let refused = match copied {
        Ok(true) => match fs::rename(&staging, &target) {
            Ok(()) => return Ok(name),
            Err(err) => internal(err),
        },
        Ok(false) => ClipReason::TooLarge.into(),
        Err(err) => internal(err),
    };
    let _ = fs::remove_file(&staging);
    Err(refused)
}

fn internal(err: io::Error) -> VoiceError {
    VoiceError::Internal(format!("could not store the reply voice: {err}"))
}

/// Copies at most `limit` bytes of `source` to `staging`; `false` when `source` holds more.
fn copy_capped(source: impl Read, staging: &Path, limit: u64) -> io::Result<bool> {
    let mut out = File::create(staging)?;
    let copied = io::copy(&mut source.take(limit + 1), &mut out)?;
    Ok(copied <= limit)
}

fn staging_path(target: &Path) -> PathBuf {
    target.with_extension("wav.tmp")
}

/// Deletes the stored clip and nothing else in the folder; a clip that is not there is fine.
pub fn remove(data_dir: &Path) -> io::Result<()> {
    match fs::remove_file(reference_clip_path(data_dir)) {
        Err(err) if err.kind() != io::ErrorKind::NotFound => Err(err),
        _ => Ok(()),
    }
}

/// The clip the settings name, if its copy is still on disk.
pub fn info(data_dir: &Path, name: Option<&str>) -> Option<ClipInfo> {
    let name = name?;
    let meta = fs::metadata(reference_clip_path(data_dir)).ok()?;
    meta.is_file().then(|| ClipInfo {
        name: name.to_owned(),
        bytes: meta.len(),
    })
}

/// Asks the user for a WAV file through the native dialog. `None` when the dialog is cancelled.
pub async fn pick(app: tauri::AppHandle) -> Result<Option<PathBuf>, VoiceError> {
    use tauri_plugin_dialog::DialogExt;
    let picked = tokio::task::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter("WAV audio", &["wav"])
            .blocking_pick_file()
    })
    .await
    .map_err(|err| VoiceError::Internal(err.to_string()))?;
    Ok(picked.and_then(|file| file.into_path().ok()))
}

#[cfg(test)]
#[path = "clip.test.rs"]
mod tests;

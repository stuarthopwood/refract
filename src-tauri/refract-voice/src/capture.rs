//! Microphone capture behind the `Capture` trait, so the session loop is tested against a fake.
//! `CpalCapture` records the default (or a chosen) input device through `cpal`, which on Windows
//! uses WASAPI shared mode, and hands the session 16 kHz mono samples.

use std::sync::{Arc, Mutex, PoisonError};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{ErrorKind, FromSample, Sample, SampleFormat, SizedSample, Stream, StreamConfig};
use thiserror::Error;

use crate::protocol::{DeviceInfo, ErrorCode};
use crate::resample::Resampler;

/// A capture failure, already classified for the `error` event.
#[derive(Debug, Error, PartialEq, Eq)]
#[error("{message}")]
pub struct CaptureError {
    pub code: ErrorCode,
    pub message: String,
}

impl CaptureError {
    fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    fn unavailable(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::MicUnavailable, message)
    }
}

/// A source of microphone audio. Samples are 16 kHz mono `f32`.
pub trait Capture {
    /// Opens the device (`None` is the system default) and begins recording.
    fn start(&mut self, device_id: Option<&str>) -> Result<(), CaptureError>;
    /// Samples recorded since the previous call. Fails with `mic_disconnected` once the device
    /// has gone away; the recording is then over.
    fn drain(&mut self) -> Result<Vec<f32>, CaptureError>;
    /// Ends the recording and returns what `drain` has not yet delivered. Safe to call when idle.
    fn stop(&mut self) -> Vec<f32>;
    fn devices(&mut self) -> Result<Vec<DeviceInfo>, CaptureError>;
}

#[derive(Default)]
struct State {
    samples: Vec<f32>,
    disconnected: bool,
}

/// Audio handed over from the device's callback thread to the session thread.
#[derive(Default)]
struct Shared {
    state: Mutex<State>,
}

impl Shared {
    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        // A poisoned lock only means a callback panicked mid-push; the samples are still plain data.
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn push(&self, samples: &[f32]) {
        self.lock().samples.extend_from_slice(samples);
    }

    fn disconnect(&self) {
        self.lock().disconnected = true;
    }

    fn drain(&self) -> Result<Vec<f32>, CaptureError> {
        let mut state = self.lock();
        if state.disconnected {
            state.samples.clear();
            return Err(CaptureError::new(
                ErrorCode::MicDisconnected,
                "the microphone was disconnected",
            ));
        }
        Ok(std::mem::take(&mut state.samples))
    }

    fn finish(&self) -> Vec<f32> {
        std::mem::take(&mut self.lock().samples)
    }
}

/// `DeviceChanged` and the glitch kinds leave a working stream; only these end the recording.
pub(crate) fn ends_recording(kind: ErrorKind) -> bool {
    matches!(
        kind,
        ErrorKind::DeviceNotAvailable | ErrorKind::StreamInvalidated | ErrorKind::HostUnavailable
    )
}

fn open_error(context: &str, error: &cpal::Error) -> CaptureError {
    CaptureError::unavailable(format!("{context}: {error}"))
}

fn build_stream<T>(
    device: &cpal::Device,
    config: StreamConfig,
    mut resampler: Resampler,
    shared: &Arc<Shared>,
) -> Result<Stream, cpal::Error>
where
    T: SizedSample,
    f32: FromSample<T>,
{
    let sink = Arc::clone(shared);
    let on_error = Arc::clone(shared);
    let mut converted = Vec::new();
    let mut mono = Vec::new();
    device.build_input_stream(
        config,
        move |data: &[T], _| {
            converted.clear();
            converted.extend(data.iter().map(|&s| f32::from_sample(s)));
            mono.clear();
            resampler.process(&converted, &mut mono);
            sink.push(&mono);
        },
        move |error| {
            if ends_recording(error.kind()) {
                on_error.disconnect();
            }
        },
        None,
    )
}

struct Active {
    // Dropping the stream stops the device.
    _stream: Stream,
    shared: Arc<Shared>,
}

/// Records from a real input device through `cpal`.
#[derive(Default)]
pub struct CpalCapture {
    active: Option<Active>,
}

impl CpalCapture {
    pub fn new() -> Self {
        Self::default()
    }
}

fn parse_device_id(text: &str) -> Result<cpal::DeviceId, CaptureError> {
    text.parse::<cpal::DeviceId>()
        .map_err(|e| CaptureError::unavailable(format!("bad device id: {e}")))
}

fn pick_device(host: &cpal::Host, device_id: Option<&str>) -> Result<cpal::Device, CaptureError> {
    match device_id {
        Some(text) => {
            let id = parse_device_id(text)?;
            host.device_by_id(&id)
                .ok_or_else(|| CaptureError::unavailable("that microphone is not available"))
        }
        None => host
            .default_input_device()
            .ok_or_else(|| CaptureError::unavailable("no microphone found")),
    }
}

impl Capture for CpalCapture {
    fn start(&mut self, device_id: Option<&str>) -> Result<(), CaptureError> {
        self.active = None;
        let host = cpal::default_host();
        let device = pick_device(&host, device_id)?;
        let supported = device
            .default_input_config()
            .map_err(|e| open_error("cannot read the microphone format", &e))?;
        let config = supported.config();
        let resampler = Resampler::new(config.sample_rate, config.channels).ok_or_else(|| {
            CaptureError::unavailable("the microphone reports an unusable format")
        })?;
        let shared = Arc::new(Shared::default());
        let stream = match supported.sample_format() {
            SampleFormat::F32 => build_stream::<f32>(&device, config, resampler, &shared),
            SampleFormat::I16 => build_stream::<i16>(&device, config, resampler, &shared),
            SampleFormat::I32 => build_stream::<i32>(&device, config, resampler, &shared),
            SampleFormat::U16 => build_stream::<u16>(&device, config, resampler, &shared),
            SampleFormat::I8 => build_stream::<i8>(&device, config, resampler, &shared),
            other => {
                return Err(CaptureError::unavailable(format!(
                    "unsupported microphone sample format {other}"
                )))
            }
        }
        .map_err(|e| open_error("cannot open the microphone", &e))?;
        stream
            .play()
            .map_err(|e| open_error("cannot start the microphone", &e))?;
        self.active = Some(Active {
            _stream: stream,
            shared,
        });
        Ok(())
    }

    fn drain(&mut self) -> Result<Vec<f32>, CaptureError> {
        match &self.active {
            Some(active) => active.shared.drain(),
            None => Ok(Vec::new()),
        }
    }

    fn stop(&mut self) -> Vec<f32> {
        match self.active.take() {
            Some(active) => {
                let shared = Arc::clone(&active.shared);
                // Dropping the stream first guarantees no callback pushes after the final read.
                drop(active);
                shared.finish()
            }
            None => Vec::new(),
        }
    }

    fn devices(&mut self) -> Result<Vec<DeviceInfo>, CaptureError> {
        let host = cpal::default_host();
        let default_id = host
            .default_input_device()
            .and_then(|device| device.id().ok());
        let devices = host
            .input_devices()
            .map_err(|e| open_error("cannot list microphones", &e))?;
        Ok(devices
            .filter_map(|device| {
                let id = device.id().ok()?;
                Some(DeviceInfo {
                    is_default: default_id.as_ref() == Some(&id),
                    name: device.to_string(),
                    id: id.to_string(),
                })
            })
            .collect())
    }
}

#[cfg(test)]
#[path = "capture.test.rs"]
mod tests;

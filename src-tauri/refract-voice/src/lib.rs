//! Refract's speech-to-text sidecar: the wire protocol the app shares with it, and the engine
//! that runs behind it.

// The engine and capture pull in native-library code, so the app, which only needs the protocol,
// leaves the `sidecar` feature off.
#[cfg(feature = "sidecar")]
pub mod capture;
#[cfg(feature = "sidecar")]
pub mod engine;
#[cfg(feature = "sidecar")]
pub mod engine_tts;
#[cfg(feature = "sidecar")]
mod input;
#[cfg(feature = "sidecar")]
pub mod playback;
pub mod protocol;
#[cfg(feature = "sidecar")]
pub mod resample;
#[cfg(feature = "sidecar")]
pub mod resample_out;
#[cfg(feature = "sidecar")]
pub mod segment;
#[cfg(feature = "sidecar")]
pub mod session;
#[cfg(feature = "sidecar")]
pub mod silence;
#[cfg(feature = "sidecar")]
pub mod speak;
#[cfg(feature = "sidecar")]
pub mod wav;
#[cfg(feature = "sidecar")]
mod worker;

/// Newest version carried in a message's `v` field; bumped when the wire contract changes. Version
/// 3 is reserved for another spec, so live audio streaming is version 4.
pub const PROTOCOL_VERSION: u32 = 4;

/// Oldest version still accepted: a version 1 peer keeps working, and is answered in version 1.
pub const MIN_PROTOCOL_VERSION: u32 = 1;

#[cfg(test)]
#[path = "lib.test.rs"]
mod tests;

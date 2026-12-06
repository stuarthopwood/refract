//! Refract's speech-to-text sidecar: the wire protocol the app shares with it, and the engine
//! that runs behind it.

// The engine pulls in native-library code, so the app, which only needs the protocol, leaves the
// `sidecar` feature off.
#[cfg(feature = "sidecar")]
pub mod engine;
pub mod protocol;

/// Version carried in every message's `v` field. Bumped when the wire contract changes.
pub const PROTOCOL_VERSION: u32 = 1;

#[cfg(test)]
#[path = "lib.test.rs"]
mod tests;

// Voice event names (`src/shared/ipc-voice.ts`); re-exported by `events`, so callers use `crate::events::VOICE_*`.

/// Voice push-to-talk events, sent by `voice::service` through the app emitter.
pub const VOICE_STATE: &str = "voice:state";
pub const VOICE_DOWNLOAD_PROGRESS: &str = "voice:downloadProgress";
pub const VOICE_TRANSCRIPT: &str = "voice:transcript";
pub const VOICE_OUTCOME: &str = "voice:outcome";
pub const VOICE_ERROR: &str = "voice:error";
/// Spoken replies, sent by `voice::speak` through the same emitter.
pub const VOICE_SPEAK_STATE: &str = "voice:speakState";
pub const VOICE_SPEAK_ERROR: &str = "voice:speakError";
/// Gemini Live conversation events, sent by `ipc::voice_live_gemini`.
pub const VOICE_LIVE_STATE: &str = "voice:liveState";
pub const VOICE_LIVE_ERROR: &str = "voice:liveError";
pub const VOICE_LIVE_NOTICE: &str = "voice:liveNotice";
pub const VOICE_TURN_ADDED: &str = "voice:turnAdded";
pub const VOICE_DELEGATE_SENT: &str = "voice:delegateSent";

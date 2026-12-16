// The Gemini Live voice event names (`src/shared/ipc-voice.ts`); re-exported by `events` to hold its line cap.
/// Gemini Live conversation events, sent by `ipc::voice_live_gemini`.
pub const VOICE_LIVE_STATE: &str = "voice:liveState";
pub const VOICE_LIVE_ERROR: &str = "voice:liveError";
pub const VOICE_LIVE_NOTICE: &str = "voice:liveNotice";
pub const VOICE_TURN_ADDED: &str = "voice:turnAdded";
pub const VOICE_DELEGATE_SENT: &str = "voice:delegateSent";

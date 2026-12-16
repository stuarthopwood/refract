// Wire types for the Gemini Live `BidiGenerateContent` protocol (https://ai.google.dev/api/live),
// camelCase on the wire. Only the messages Refract sends or reads are modelled.
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::usage::voice_metadata::parse_usage_metadata;
use crate::usage::voice_recorder::VoiceCounts;

/// MIME type of microphone audio sent to Gemini.
pub const INPUT_AUDIO_MIME: &str = "audio/pcm;rate=16000";

/// First client frame.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SetupMessage {
    pub setup: Setup,
}

/// Session configuration.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Setup {
    pub model: String,
    pub generation_config: GenerationConfig,
    pub system_instruction: Content,
    pub tools: Vec<Tool>,
    pub session_resumption: SessionResumption,
    pub context_window_compression: ContextWindowCompression,
    pub input_audio_transcription: Empty,
    pub output_audio_transcription: Empty,
}

/// An object with no fields (`{}`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Empty {}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerationConfig {
    pub response_modalities: Vec<String>,
    pub speech_config: SpeechConfig,
    pub thinking_config: ThinkingConfig,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeechConfig {
    pub voice_config: VoiceConfig,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceConfig {
    pub prebuilt_voice_config: PrebuiltVoiceConfig,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrebuiltVoiceConfig {
    pub voice_name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThinkingConfig {
    pub thinking_level: String,
}

/// Text content (`systemInstruction`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Content {
    pub parts: Vec<TextPart>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TextPart {
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tool {
    pub function_declarations: Vec<FunctionDeclaration>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FunctionDeclaration {
    pub name: String,
    pub description: String,
    pub parameters: Value,
    /// `NON_BLOCKING` lets the model keep talking while the call is pending.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub behavior: Option<String>,
}

/// `handle` is the stored resume handle on a reconnect.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionResumption {
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub handle: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextWindowCompression {
    pub trigger_tokens: String,
    pub sliding_window: SlidingWindow,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SlidingWindow {
    pub target_tokens: String,
}

/// Microphone audio frame.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RealtimeInputMessage {
    pub realtime_input: RealtimeInput,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RealtimeInput {
    pub audio: Blob,
}

/// Base64 payload plus its MIME type.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Blob {
    pub data: String,
    pub mime_type: String,
}

/// The answer to a `toolCall`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolResponseMessage {
    pub tool_response: ToolResponse,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolResponse {
    pub function_responses: Vec<FunctionResponse>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FunctionResponse {
    pub id: String,
    pub name: String,
    pub response: Value,
    /// `WHEN_IDLE` speaks the answer after the model's current sentence.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub scheduling: Option<String>,
}

/// One server frame; Gemini sets exactly one field in practice, but all are optional.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerMessage {
    pub setup_complete: Option<Empty>,
    pub server_content: Option<ServerContent>,
    pub tool_call: Option<ToolCall>,
    pub tool_call_cancellation: Option<ToolCallCancellation>,
    pub go_away: Option<GoAway>,
    pub session_resumption_update: Option<SessionResumptionUpdate>,
    pub usage_metadata: Option<UsageMetadata>,
}

impl ServerMessage {
    /// Reads one JSON text frame.
    pub fn parse(text: &str) -> Result<Self, serde_json::Error> {
        serde_json::from_str(text)
    }
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerContent {
    pub model_turn: Option<ModelTurn>,
    pub input_transcription: Option<Transcription>,
    pub output_transcription: Option<Transcription>,
    #[serde(default)]
    pub turn_complete: bool,
    #[serde(default)]
    pub interrupted: bool,
}

/// One event may carry several parts (audio chunks, text).
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
pub struct ModelTurn {
    #[serde(default)]
    pub parts: Vec<ModelPart>,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelPart {
    pub inline_data: Option<Blob>,
    pub text: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
pub struct Transcription {
    #[serde(default)]
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct ToolCall {
    #[serde(default, rename = "functionCalls")]
    pub function_calls: Vec<FunctionCall>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct FunctionCall {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub args: Value,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct ToolCallCancellation {
    #[serde(default)]
    pub ids: Vec<String>,
}

/// `timeLeft` is a protobuf duration such as `"50s"`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GoAway {
    pub time_left: String,
}

impl GoAway {
    /// The lead time; `None` when the text is not a protobuf duration.
    pub fn time_left(&self) -> Option<Duration> {
        let seconds: f64 = self.time_left.strip_suffix('s')?.parse().ok()?;
        (seconds.is_finite() && seconds >= 0.0).then(|| Duration::from_secs_f64(seconds))
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionResumptionUpdate {
    pub new_handle: Option<String>,
    #[serde(default)]
    pub resumable: bool,
}

/// Token totals plus the per-modality counts the usage table prices.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(from = "RawUsageMetadata")]
pub struct UsageMetadata {
    pub prompt_token_count: u64,
    pub response_token_count: u64,
    pub total_token_count: u64,
    pub counts: VoiceCounts,
}

/// The frame as sent; the `*TokensDetails` arrays stay in `details` and are read once by
/// `parse_usage_metadata`, the same parser the other Gemini voice paths use.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawUsageMetadata {
    #[serde(default)]
    prompt_token_count: u64,
    #[serde(default)]
    response_token_count: u64,
    #[serde(default)]
    total_token_count: u64,
    #[serde(flatten)]
    details: serde_json::Map<String, Value>,
}

impl From<RawUsageMetadata> for UsageMetadata {
    fn from(raw: RawUsageMetadata) -> Self {
        Self {
            prompt_token_count: raw.prompt_token_count,
            response_token_count: raw.response_token_count,
            total_token_count: raw.total_token_count,
            counts: parse_usage_metadata(&Value::Object(raw.details)),
        }
    }
}

#[cfg(test)]
#[path = "wire.test.rs"]
mod tests;

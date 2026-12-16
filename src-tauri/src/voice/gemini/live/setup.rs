// Builds the first frame of a Live session. Pure, so a recorded fixture pins the wire shape.
use serde_json::json;

use super::super::ThinkingLevel;
use super::wire::{
    Content, ContextWindowCompression, Empty, FunctionDeclaration, GenerationConfig,
    PrebuiltVoiceConfig, SessionResumption, Setup, SetupMessage, SlidingWindow, SpeechConfig,
    TextPart, ThinkingConfig, Tool, VoiceConfig,
};

/// The one function Gemini may call.
pub const TOOL_NAME: &str = "ask_personal_agent";

/// Sent when the persona setting is empty.
pub const DEFAULT_PERSONA: &str = "You are a warm, helpful, gender-neutral AI assistant. Speak naturally and keep each answer short enough to say aloud.";

/// Follows the persona in the system instruction and is the tool's description.
pub const TOOL_DESCRIPTION: &str = "Ask the user's Personal Agent, a coding assistant with access to their projects and tools, to do something or look something up. Pass the whole request in plain language as `request`. Use it for anything beyond conversation, then tell the user what it found.";

/// Compression starts at this many tokens and trims down to the target.
const TRIGGER_TOKENS: &str = "104857";
const TARGET_TOKENS: &str = "52428";

/// What varies between sessions.
pub struct SetupParams<'a> {
    /// The Live model setting, with or without the `models/` prefix.
    pub model: &'a str,
    pub voice: &'a str,
    pub thinking: ThinkingLevel,
    /// The persona setting; empty or blank selects the default.
    pub persona: &'a str,
    /// The stored resume handle on a reconnect.
    pub resume_handle: Option<&'a str>,
}

fn thinking_wire(level: ThinkingLevel) -> &'static str {
    match level {
        ThinkingLevel::Minimal => "MINIMAL",
        ThinkingLevel::Low => "LOW",
        ThinkingLevel::Medium => "MEDIUM",
        ThinkingLevel::High => "HIGH",
    }
}

/// The `scheduling` value for a `toolResponse`: only the minimal level allows it.
pub fn scheduling_for(level: ThinkingLevel) -> Option<&'static str> {
    (level == ThinkingLevel::Minimal).then_some("WHEN_IDLE")
}

/// The setup message: persona first, then the tool description.
pub fn build_setup(params: &SetupParams<'_>) -> SetupMessage {
    let persona = match params.persona.trim() {
        "" => DEFAULT_PERSONA,
        text => text,
    };
    let model = if params.model.starts_with("models/") {
        params.model.to_owned()
    } else {
        format!("models/{}", params.model)
    };
    SetupMessage {
        setup: Setup {
            model,
            generation_config: GenerationConfig {
                response_modalities: vec!["AUDIO".to_owned()],
                speech_config: SpeechConfig {
                    voice_config: VoiceConfig {
                        prebuilt_voice_config: PrebuiltVoiceConfig {
                            voice_name: params.voice.to_owned(),
                        },
                    },
                },
                thinking_config: ThinkingConfig {
                    thinking_level: thinking_wire(params.thinking).to_owned(),
                },
            },
            system_instruction: Content {
                parts: vec![
                    TextPart {
                        text: persona.to_owned(),
                    },
                    TextPart {
                        text: TOOL_DESCRIPTION.to_owned(),
                    },
                ],
            },
            tools: vec![Tool {
                function_declarations: vec![FunctionDeclaration {
                    name: TOOL_NAME.to_owned(),
                    description: TOOL_DESCRIPTION.to_owned(),
                    parameters: json!({
                        "type": "OBJECT",
                        "properties": {
                            "request": {
                                "type": "STRING",
                                "description": "What the Personal Agent should do, in plain language."
                            }
                        },
                        "required": ["request"]
                    }),
                    behavior: Some("NON_BLOCKING".to_owned()),
                }],
            }],
            session_resumption: SessionResumption {
                handle: params.resume_handle.map(str::to_owned),
            },
            context_window_compression: ContextWindowCompression {
                trigger_tokens: TRIGGER_TOKENS.to_owned(),
                sliding_window: SlidingWindow {
                    target_tokens: TARGET_TOKENS.to_owned(),
                },
            },
            input_audio_transcription: Empty {},
            output_audio_transcription: Empty {},
        },
    }
}

#[cfg(test)]
#[path = "setup.test.rs"]
mod tests;
